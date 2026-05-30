"""Load + instantiate executable ExternalAdapters (mode A′).

Unlike upload adapters (user_adapter.py), an external adapter ships NO
model bytes: there is nothing to download or deserialize. We exec the
.py once, validate it is a valid `external` kind via the vendored
contract, cache the CLASS by version_id (cheap, immutable per version —
external_config is version-immutable by decision), and build a fresh,
throwaway instance per request via configure(RedactedConnection, http).
The connection carries NO credential (the platform attaches auth at the
egress chokepoint); http is the request-scoped NodeEgressClient.
"""

from __future__ import annotations

import types
from pathlib import Path
from typing import Any

from app._vendor.node_adapters.base import RedactedConnection
from app._vendor.node_adapters.contract import validate_candidate

from .node_shim import ensure_node_sdk_shim


class ExternalAdapterLoadError(Exception):
    """Raised when an external adapter .py can't be exec'd, isn't a valid
    external adapter, or the named class can't be resolved."""


_external_class_cache: dict[str, type] = {}


def load_external_adapter_class(source_path: Path, class_name: str) -> type:
    """Exec the adapter source and return the named ExternalAdapter class.

    Validates structurally (single concrete external adapter, correct
    kind) before returning. Never instantiates, never calls predict().
    """
    ensure_node_sdk_shim()

    try:
        source = source_path.read_text(encoding="utf-8")
    except OSError as err:
        raise ExternalAdapterLoadError(f"failed to read adapter source at {source_path}: {err}") from err

    module = types.ModuleType(f"_node_external_{source_path.stem}")
    module.__file__ = str(source_path)
    try:
        exec(compile(source, str(source_path), "exec"), module.__dict__)  # noqa: S102 — workspace-trusted
    except Exception as err:
        raise ExternalAdapterLoadError(f"failed to exec adapter source: {type(err).__name__}: {err}") from err

    result = validate_candidate(module)
    if not result.ok or result.kind != "external":
        raise ExternalAdapterLoadError(
            f"not a valid external adapter: {result.code} ({result.detail})"
        )

    cls = getattr(module, class_name, None)
    if cls is None:
        raise ExternalAdapterLoadError(f"class {class_name!r} not found in adapter source")
    return cls


def get_external_adapter_class(version_id: str, source_path: Path, class_name: str) -> type:
    """Cached `load_external_adapter_class`, keyed on version_id (external
    config + adapter source are version-immutable). The class holds no
    request state, so reuse across requests is safe."""
    cls = _external_class_cache.get(version_id)
    if cls is None:
        cls = load_external_adapter_class(source_path, class_name)
        _external_class_cache[version_id] = cls
    return cls


def evict_external_adapter_class(version_id: str) -> None:
    _external_class_cache.pop(version_id, None)


def instantiate_external_adapter(cls: type, projection: dict[str, Any], http: Any) -> Any:
    """Build a per-request instance: non-secret connection + the
    request-scoped guarded egress client. configure() is O(1)."""
    conn = RedactedConnection.from_projection(projection)
    return cls.configure(conn, http)
