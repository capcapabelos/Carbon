"""Headless adapter import for Studio's "Import from a notebook" flow.

Two endpoints, one per adapter kind — both exec the user's `.py` and
let the vendored contract (validate_candidate) be the SOLE authority on
kind, so a notebook can never "appear importable" yet fail later with a
cryptic message:

  POST /import/serialize     — UPLOAD adapters. Lays adapter.py + the
    saved model file side-by-side, validate_candidate(require_entrypoint)
    BEFORE load(), then load() → serialize() → schema(). Returns the
    bytes (base64) + metadata so Node can finish the upload + DB write.

  POST /import/extract-config — EXTERNAL adapters. Execs adapter.py only
    (no model bytes), validate_candidate(require_entrypoint), then
    extract_config() for the non-secret connection DEFAULTS + schema().
    Returns a deliberately-projected body that never carries a secret.

Both report failures uniformly as HTTP 400/409 with a structured
`detail = {error_code, detail, kind, adapter_class}` so Node can map the
contract code to an actionable import-modal message.

Security: the user's `.py` runs in this process (same trust model as
predict-time load_user_adapter). A future pass could sandbox it; for now
the risk is symmetric with the serving path.
"""

from __future__ import annotations

import base64
import importlib.util
import logging
import sys
import tempfile
from pathlib import Path
from types import ModuleType
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from .._vendor.node_adapters.contract import validate_candidate
from ..auth import require_token
from ..serving.node_shim import ensure_node_sdk_shim

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/import", tags=["import"])

# Cap the inbound payload so a runaway upload can't OOM the runner.
_MAX_BYTES = 200 * 1024 * 1024


# ──────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────


def _decode_source(raw: bytes) -> str:
    if len(raw) > _MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"payload exceeds {_MAX_BYTES // (1024 * 1024)} MB",
        )
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="adapter_source must be valid UTF-8 text",
        )


def _adapter_file_name(adapter_class: str) -> str:
    name = f"{adapter_class.removesuffix('Adapter').lower()}_adapter.py"
    if not name.endswith("_adapter.py"):
        name = f"{name.removesuffix('.py')}_adapter.py"
    return name


def _validate_detail(result: Any) -> dict[str, Any]:
    return {
        "error_code": result.code,
        "detail": result.detail,
        "kind": result.kind,
        "adapter_class": result.class_name,
    }


def _exec_adapter(adapter_path: Path) -> tuple[ModuleType, str]:
    """spec + exec the adapter .py. Returns (module, module_name); the
    caller pops module_name from sys.modules in a finally. Raises a
    structured HTTPException on import failure (incl. a precise MIXED_KIND
    for the __init_subclass__ dual-inheritance guard) and self-cleans
    sys.modules on its own failure path."""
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
        spec.loader.exec_module(module)
    except Exception as exc:
        sys.modules.pop(module_name, None)
        if isinstance(exc, TypeError) and "mixes adapter kinds" in str(exc):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"error_code": "MIXED_KIND", "detail": str(exc), "kind": None, "adapter_class": None},
            ) from exc
        logger.exception("adapter source failed to import")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"adapter import failed: {exc.__class__.__name__}: {exc}",
        ) from exc
    return module, module_name


# ──────────────────────────────────────────────────────────────────
# POST /import/serialize — UPLOAD
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/serialize",
    dependencies=[Depends(require_token)],
    summary="Headless upload-adapter import — validate, load(), serialize()",
)
async def serialize_from_notebook(
    adapter_source: UploadFile = File(..., description="The user's <alias>_adapter.py source."),
    model_bytes: UploadFile = File(..., description="The saved model file the adapter's load() expects."),
    adapter_class: str = Form(..., description="Name hint of the adapter class (the runner re-derives it)."),
    model_file_name: str = Form(..., description="Filename the adapter's load() reads (the .pkl sibling)."),
) -> dict[str, Any]:
    source_text = _decode_source(await adapter_source.read())
    model_data = await model_bytes.read()
    if len(model_data) > _MAX_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"payload exceeds {_MAX_BYTES // (1024 * 1024)} MB",
        )

    ensure_node_sdk_shim()
    with tempfile.TemporaryDirectory(prefix="_node_import_") as tmp:
        tmp_path = Path(tmp)
        adapter_path = tmp_path / _adapter_file_name(adapter_class)
        (tmp_path / model_file_name).write_bytes(model_data)
        adapter_path.write_text(source_text, encoding="utf-8")

        module, module_name = _exec_adapter(adapter_path)
        try:
            # The contract is the sole authority on kind + validity, run
            # BEFORE load() so LOAD_NOT_OVERRIDDEN (and every other defect)
            # surfaces as a precise code, never a cryptic load() error.
            result = validate_candidate(module, require_entrypoint=True)
            if not result.ok:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_validate_detail(result))
            if result.kind == "external":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={"error_code": "KIND_IS_EXTERNAL", "detail": "this adapter is external; import via the external flow", "kind": "external", "adapter_class": result.class_name},
                )

            adapter_cls = getattr(module, result.class_name)

            try:
                instance = adapter_cls.load()
            except FileNotFoundError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail={
                        "error_code": "MODEL_FILE_MISSING",
                        "detail": f"{result.class_name}.load() couldn't find the model file: {exc}. Make sure your training cell saved the model to '{model_file_name}'.",
                        "kind": "upload",
                        "adapter_class": result.class_name,
                    },
                ) from exc
            except Exception as exc:
                logger.exception("adapter.load() failed")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail={"error_code": "LOAD_RAISED", "detail": f"adapter.load() raised: {exc.__class__.__name__}: {exc}", "kind": "upload", "adapter_class": result.class_name},
                ) from exc

            try:
                artifact_bytes: bytes = instance.serialize()
            except Exception as exc:
                logger.exception("adapter.serialize() failed")
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail={"error_code": "SERIALIZE_RAISED", "detail": f"adapter.serialize() raised: {exc.__class__.__name__}: {exc}", "kind": "upload", "adapter_class": result.class_name},
                ) from exc
            if not isinstance(artifact_bytes, (bytes, bytearray)):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail={"error_code": "SERIALIZE_NOT_BYTES", "detail": "adapter.serialize() must return bytes", "kind": "upload", "adapter_class": result.class_name},
                )

            try:
                schema = instance.schema()
            except Exception:
                logger.exception("adapter.schema() failed — defaulting to empty")
                schema = {"input": {}, "output": {}}

            return {
                "kind": "upload",
                "artifact_b64": base64.b64encode(bytes(artifact_bytes)).decode("ascii"),
                "artifact_size": len(artifact_bytes),
                "schema": schema,
                "framework_hint": str(getattr(instance, "framework_hint", "custom")),
                "adapter_class": result.class_name,
            }
        finally:
            sys.modules.pop(module_name, None)


# ──────────────────────────────────────────────────────────────────
# POST /import/extract-config — EXTERNAL
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/extract-config",
    dependencies=[Depends(require_token)],
    summary="Headless external-adapter import — validate, extract_config()",
)
async def extract_config_from_notebook(
    adapter_source: UploadFile = File(..., description="The user's <alias>_adapter.py source."),
    adapter_class: str = Form(..., description="Name hint of the adapter class (the runner re-derives it)."),
) -> dict[str, Any]:
    source_text = _decode_source(await adapter_source.read())

    ensure_node_sdk_shim()
    with tempfile.TemporaryDirectory(prefix="_node_import_") as tmp:
        adapter_path = Path(tmp) / _adapter_file_name(adapter_class)
        adapter_path.write_text(source_text, encoding="utf-8")

        module, module_name = _exec_adapter(adapter_path)
        try:
            result = validate_candidate(module, require_entrypoint=True)
            if not result.ok:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=_validate_detail(result))
            if result.kind != "external":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail={"error_code": "KIND_IS_UPLOAD", "detail": "this adapter is an upload adapter; import via serialize", "kind": result.kind, "adapter_class": result.class_name},
                )

            adapter_cls = getattr(module, result.class_name)
            conn = adapter_cls.extract_config()

            try:
                schema = adapter_cls().schema()
            except Exception:
                schema = {"input": {}, "output": {}}

            # EXPLICIT field-by-field projection — never spread/asdict. The
            # auth_token (secret) and headers (non-persisted suggestion) are
            # deliberately omitted so nothing the .py author wrote can leak
            # or become persisted config.
            return {
                "kind": "external",
                "adapter_class": result.class_name,
                "framework_hint": "external",
                "schema": schema,
                "external_config_defaults": {
                    "url": conn.url,
                    "method": conn.method,
                    "auth_type": conn.auth_type,
                },
            }
        finally:
            sys.modules.pop(module_name, None)
