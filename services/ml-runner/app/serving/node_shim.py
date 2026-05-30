# app/serving/node_shim.py
#
# Single registration point for the vendored node.adapters contract.
#
# The runner cannot pip-install node-sdk (the Railway build context is
# services/ml-runner only), so node/adapters/base.py + contract.py are
# vendored byte-for-byte under app/_vendor/node_adapters and a parity test
# enforces the copy. BOTH the import flow (import_headless) and the serving
# flow (user_adapter) call ensure_node_sdk_shim() before exec'ing user
# adapter source, so `from node.adapters.base import BaseAdapter` (and
# ExternalAdapter / the contract validator) resolve to the exact objects
# this process validates against — one source of truth, no identity drift.

from __future__ import annotations

import sys
import types

from app._vendor.node_adapters import base as _base
from app._vendor.node_adapters import contract as _contract


def ensure_node_sdk_shim() -> None:
    """Register the vendored contract under the `node.adapters.*` names.

    Idempotent on CONTENT: a process that already registered this (or a
    newer) contract version is left untouched; a stale/older registration
    is replaced so a warm worker picks up the current contract.
    """
    existing = sys.modules.get("node.adapters.base")
    if existing is not None and getattr(existing, "CONTRACT_VERSION", 0) >= _base.CONTRACT_VERSION:
        return

    node_pkg = types.ModuleType("node")
    node_pkg.__path__ = []  # mark as package
    adapters_pkg = types.ModuleType("node.adapters")
    adapters_pkg.__path__ = []
    adapters_pkg.base = _base
    adapters_pkg.contract = _contract
    node_pkg.adapters = adapters_pkg

    sys.modules["node"] = node_pkg
    sys.modules["node.adapters"] = adapters_pkg
    sys.modules["node.adapters.base"] = _base
    sys.modules["node.adapters.contract"] = _contract
