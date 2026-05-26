"""POST /import/serialize — headless adapter execution for Studio's
"Import from a notebook" flow.

What it does
────────────
Studio's Import button lets the user pick a notebook from Training
Studio and have its model registered as a new version WITHOUT
opening the Jupyter tab or running any cell. Node's backend reads
the user's `<alias>_adapter.py` + `<alias>_model.pkl` files from the
Hub Contents API and POSTs both here. This endpoint:

  1. Lays them out side-by-side in a tempdir (so the adapter's
     `Path(__file__).parent / "<alias>_model.pkl"` convention works).
  2. Imports the adapter module dynamically.
  3. Calls `AdapterClass.load()` to materialise the instance.
  4. Calls `.serialize()` to get the canonical bytes that go to
     the registry, and `.schema()` for the version row.
  5. Returns the bytes (base64) + metadata so Node can finish the
     upload + DB write.

Security note: the user's `.py` is executed in this process's
namespace. Same trust model as predict-time `load_user_adapter`
(which also exec's user code), so this isn't a new attack surface.
A future hardening pass could move execution into a subprocess
sandbox; for now we accept the risk symmetric with the existing
serving path.
"""

from __future__ import annotations

import base64
import importlib.util
import logging
import sys
import tempfile
import types
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from ..auth import require_token

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/import", tags=["import"])


def _ensure_node_sdk_shim() -> None:
    """Register a minimal `node.adapters.base.BaseAdapter` in sys.modules
    so user adapters that do `from node.adapters.base import BaseAdapter`
    can be imported here without the real node-sdk package installed.

    The Railway build context for ml-runner is services/ml-runner only,
    so we can't pip-install the SDK that lives under
    services/jupyterhub/node-sdk. The user's load() + serialize() don't
    actually need any SDK runtime — they just need BaseAdapter to exist
    as a subclassable marker. This shim makes that work end-to-end.
    """
    if "node.adapters.base" in sys.modules:
        return

    class BaseAdapter(ABC):
        adapter_class: str = ""
        framework_hint: str = "custom"

        @abstractmethod
        def serialize(self) -> bytes: ...

        @abstractmethod
        def schema(self) -> dict[str, Any]: ...

        @abstractmethod
        def predict(self, input: Any) -> Any: ...

        @classmethod
        @abstractmethod
        def deserialize(cls, data: bytes) -> "BaseAdapter": ...

        @classmethod
        def load(cls) -> "BaseAdapter":
            raise NotImplementedError(
                f"{cls.__name__}.load() is not implemented."
            )

    node_pkg = types.ModuleType("node")
    node_pkg.__path__ = []  # mark as package
    adapters_pkg = types.ModuleType("node.adapters")
    adapters_pkg.__path__ = []
    base_mod = types.ModuleType("node.adapters.base")
    base_mod.BaseAdapter = BaseAdapter
    adapters_pkg.base = base_mod
    node_pkg.adapters = adapters_pkg

    sys.modules["node"] = node_pkg
    sys.modules["node.adapters"] = adapters_pkg
    sys.modules["node.adapters.base"] = base_mod

# Cap the inbound payload size so a runaway upload can't OOM the
# runner. 200 MB covers any reasonable single-model artifact + its
# pickle envelope; bigger models should already be using artifact
# staging anyway.
_MAX_BYTES = 200 * 1024 * 1024


@router.post(
    "/serialize",
    dependencies=[Depends(require_token)],
    summary="Headless adapter import — exec .py, call load() + serialize()",
)
async def serialize_from_notebook(
    adapter_source: UploadFile = File(
        ...,
        description="The user's <alias>_adapter.py source as a text upload.",
    ),
    model_bytes: UploadFile = File(
        ...,
        description="The saved model file the adapter's load() expects.",
    ),
    adapter_class: str = Form(
        ...,
        description="Name of the class in the adapter source that extends BaseAdapter.",
    ),
    model_file_name: str = Form(
        ...,
        description="Filename the adapter expects (must match the adapter's load() target).",
    ),
) -> dict[str, Any]:
    # ── Read both files into memory + size-check ─────────────────
    source_bytes = await adapter_source.read()
    model_data = await model_bytes.read()
    if len(source_bytes) > _MAX_BYTES or len(model_data) > _MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"payload exceeds {_MAX_BYTES // (1024 * 1024)} MB",
        )

    try:
        source_text = source_bytes.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="adapter_source must be valid UTF-8 text",
        )

    # ── Layout: tempdir with .py + .pkl side-by-side ─────────────
    # The user's load() typically does:
    #     model_path = Path(__file__).parent / "<alias>_model.pkl"
    # so we lay them out matching that convention. We derive the
    # adapter filename from the class name (ChurnAdapter → churn_adapter.py).
    adapter_file_name = (
        f"{adapter_class.removesuffix('Adapter').lower()}_adapter.py"
    )
    if not adapter_file_name.endswith("_adapter.py"):
        adapter_file_name = f"{adapter_file_name.removesuffix('.py')}_adapter.py"

    _ensure_node_sdk_shim()

    with tempfile.TemporaryDirectory(prefix="_node_import_") as tmp:
        tmp_path = Path(tmp)
        adapter_path = tmp_path / adapter_file_name
        model_path = tmp_path / model_file_name

        adapter_path.write_text(source_text, encoding="utf-8")
        model_path.write_bytes(model_data)

        # ── Dynamic import ──────────────────────────────────────
        # spec_from_file_location gives us a module object whose
        # `__file__` is the on-disk path — so Path(__file__).parent
        # inside the user's load() resolves to tmp_path and finds
        # the .pkl sibling.
        module_name = f"_node_import_{adapter_path.stem}"
        spec = importlib.util.spec_from_file_location(module_name, adapter_path)
        if spec is None or spec.loader is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="could not load adapter module from supplied source",
            )
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module

        try:
            try:
                spec.loader.exec_module(module)
            except Exception as exc:
                logger.exception("adapter source failed to import")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"adapter import failed: {exc.__class__.__name__}: {exc}",
                )

            adapter_cls = getattr(module, adapter_class, None)
            if adapter_cls is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"adapter_class '{adapter_class}' not defined in the "
                        "supplied source"
                    ),
                )

            # ── load() → instance ─────────────────────────────
            try:
                instance = adapter_cls.load()
            except NotImplementedError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"{adapter_class}.load() is not implemented. "
                        "Override the classmethod so Studio can import the "
                        "model without needing kernel state."
                    ),
                ) from exc
            except FileNotFoundError as exc:
                # User saved the wrong file or didn't save at all.
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"{adapter_class}.load() couldn't find the model file: "
                        f"{exc}. Make sure your training cell saved the model "
                        f"to '{model_file_name}'."
                    ),
                ) from exc
            except Exception as exc:
                logger.exception("adapter.load() failed")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"adapter.load() raised: {exc.__class__.__name__}: {exc}",
                ) from exc

            # ── serialize + schema ─────────────────────────────
            try:
                artifact_bytes: bytes = instance.serialize()
            except Exception as exc:
                logger.exception("adapter.serialize() failed")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"adapter.serialize() raised: {exc.__class__.__name__}: {exc}",
                ) from exc
            if not isinstance(artifact_bytes, (bytes, bytearray)):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="adapter.serialize() must return bytes",
                )

            try:
                schema = instance.schema()
            except Exception:
                logger.exception("adapter.schema() failed — defaulting to empty")
                schema = {"input": {}, "output": {}}

            framework_hint = str(getattr(instance, "framework_hint", "custom"))

            return {
                "artifact_b64": base64.b64encode(bytes(artifact_bytes)).decode("ascii"),
                "artifact_size": len(artifact_bytes),
                "schema": schema,
                "framework_hint": framework_hint,
                "adapter_class": adapter_class,
            }
        finally:
            sys.modules.pop(module_name, None)
