"""User-supplied adapter loader (Approach A — Phase 2).

When the SDK's ``publish()`` ships a user-defined
:class:`node.adapters.base.BaseAdapter` subclass alongside the model
bytes, the registry stores the .py path in
``ml_model_versions.adapter_source_path`` and the class name in
``adapter_class_name``. The predict path branches on
:attr:`ResolvedAlias.has_user_adapter` and routes through here:

  1. Download adapter.py (small text file, no checksum dance).
  2. ``compile()`` + ``exec()`` it in a fresh module namespace.
  3. Resolve the named class.
  4. Read the model bytes from disk.
  5. Call ``<Class>.deserialize(bytes)`` to instantiate.
  6. Return the instance — the caller invokes ``instance.predict(input)``
     directly.

Security model
--------------
``exec()`` runs arbitrary Python in this process. Threat boundary:

* Adapter code is **workspace-trusted**. Only members of the workspace
  can publish; storage RLS scopes the bucket prefix; the bucket is
  private; the multipart upload path goes through SDK auth which is
  RLS-bound to the same workspace.
* We do not run code from outside the tenancy perimeter.
* Best-effort hardening: a fresh ``types.ModuleType`` per load means
  the adapter code can't read or mutate other modules' globals
  accidentally. Determined attackers can still escape — the risk is
  bounded to the workspace's own RID, which is the same blast radius
  as the workspace's stored data and credentials.
* No ``import`` restrictions: the adapter is free to ``import numpy``,
  ``import torch``, etc., as long as those libs are present in the
  runner's image. Missing deps surface as a clean
  :class:`UserAdapterLoadError` at load time, not at predict time.

Caching
-------
This module is stateless; caching is the caller's responsibility (see
:mod:`app.routers.predict` — it keeps a module-level dict keyed by
``(workspace_id, model_id, version_number)``). Loading a user adapter
costs an exec() + a ``deserialize()`` so caching is non-optional under
load.
"""

from __future__ import annotations

import logging
import types
from pathlib import Path
from typing import Any

from .node_shim import ensure_node_sdk_shim

logger = logging.getLogger(__name__)


class UserAdapterLoadError(Exception):
    """Raised when an adapter .py can't be exec'd, the class can't be
    resolved, or ``deserialize()`` fails. Tagged so the predict router
    can map it to a stable HTTP code."""


def load_user_adapter(
    *,
    source_path: Path,
    model_path: Path,
    class_name: str,
) -> Any:
    """Exec the adapter source and return an instance loaded from bytes.

    Parameters
    ----------
    source_path
        Local path to the adapter .py (already downloaded by the caller).
    model_path
        Local path to the serialised model bytes (already downloaded by
        the caller).
    class_name
        Name of the :class:`BaseAdapter` subclass within ``source_path``
        to resolve. Matches the ``adapter_class_name`` column.

    Returns
    -------
    Any
        An instance of ``class_name`` returned by its ``deserialize()``
        classmethod. The caller invokes ``.predict(input)`` on it.

    Raises
    ------
    UserAdapterLoadError
        For any failure in the chain (read / compile / exec / resolve
        class / deserialize / sanity check). Message includes enough
        context to surface in the predict response body.
    """
    # 0. Register the vendored node.adapters shim so the exec'd source can
    # `from node.adapters.base import ...` even in a serving-only process
    # that never handled an import request.
    ensure_node_sdk_shim()

    # 1. Read source.
    try:
        source = source_path.read_text(encoding="utf-8")
    except OSError as err:
        raise UserAdapterLoadError(
            f"failed to read adapter source at {source_path}: {err}",
        ) from err

    # 2. Compile + exec in a fresh module namespace. The synthetic
    # module name shows up in tracebacks so debug logs are readable.
    module_name = f"_node_user_adapter_{source_path.stem}"
    module = types.ModuleType(module_name)
    module.__file__ = str(source_path)
    try:
        code = compile(source, str(source_path), "exec")
        exec(code, module.__dict__)  # noqa: S102 — workspace-trusted
    except Exception as err:
        raise UserAdapterLoadError(
            f"failed to exec adapter source: {type(err).__name__}: {err}",
        ) from err

    # 3. Resolve the named class.
    cls = getattr(module, class_name, None)
    if cls is None:
        raise UserAdapterLoadError(
            f"class {class_name!r} not found in adapter source",
        )
    if not callable(cls):
        raise UserAdapterLoadError(
            f"{class_name!r} is not callable (got {type(cls).__name__})",
        )

    # 4. Read artifact bytes.
    try:
        artifact_bytes = model_path.read_bytes()
    except OSError as err:
        raise UserAdapterLoadError(
            f"failed to read model bytes at {model_path}: {err}",
        ) from err

    # 5. Instantiate via .deserialize() — the BaseAdapter contract.
    deserialize = getattr(cls, "deserialize", None)
    if deserialize is None:
        raise UserAdapterLoadError(
            f"{class_name!r} has no deserialize() classmethod",
        )

    try:
        instance = deserialize(artifact_bytes)
    except Exception as err:
        raise UserAdapterLoadError(
            f"{class_name}.deserialize() raised: {type(err).__name__}: {err}",
        ) from err

    # 6. Sanity check that we got something we can predict() with.
    if not hasattr(instance, "predict"):
        raise UserAdapterLoadError(
            f"{class_name}.deserialize() returned object without .predict()",
        )

    logger.info(
        "user adapter loaded",
        extra={
            "class_name": class_name,
            "source": str(source_path),
            "size_bytes": len(artifact_bytes),
        },
    )
    return instance


__all__ = ["load_user_adapter", "UserAdapterLoadError"]
