"""Vendoring parity + shim end-to-end.

The runner cannot pip-install node-sdk, so node/adapters/{base,contract}.py
are vendored byte-for-byte under app/_vendor/node_adapters. These tests
prove (a) the copy has not drifted from the SDK source, and (b) the shim
registers them so exec'd user adapter source resolves the same objects the
runner validates against.
"""

from __future__ import annotations

import sys
import types
from pathlib import Path

import pytest

_RUNNER_ROOT = Path(__file__).resolve().parents[1]  # services/ml-runner
_VENDOR = _RUNNER_ROOT / "app" / "_vendor" / "node_adapters"
_SDK = _RUNNER_ROOT.parent / "jupyterhub" / "node-sdk" / "node" / "adapters"


@pytest.mark.parametrize("name", ["base.py", "contract.py"])
def test_vendored_contract_matches_sdk(name: str) -> None:
    sdk_file = _SDK / name
    if not sdk_file.exists():
        pytest.skip(f"SDK source not present at {sdk_file} (runner-only checkout)")
    vendored = (_VENDOR / name).read_bytes()
    assert vendored == sdk_file.read_bytes(), (
        f"app/_vendor/node_adapters/{name} drifted from the node-sdk source; "
        "re-copy it verbatim."
    )


def test_shim_registers_and_user_source_resolves() -> None:
    from app.serving.node_shim import ensure_node_sdk_shim

    ensure_node_sdk_shim()
    base_mod = sys.modules["node.adapters.base"]
    assert hasattr(base_mod, "BaseAdapter") and hasattr(base_mod, "ExternalAdapter")
    assert "node.adapters.contract" in sys.modules

    from node.adapters.contract import validate_candidate

    src = (
        "from node.adapters.base import BaseAdapter\n"
        "class MyAdapter(BaseAdapter):\n"
        "    def serialize(self): return b''\n"
        "    @classmethod\n"
        "    def deserialize(cls, data): return cls()\n"
        "    def schema(self): return {}\n"
        "    def predict(self, x): return x\n"
    )
    mod = types.ModuleType("_u")
    exec(compile(src, "_u", "exec"), mod.__dict__)  # noqa: S102

    result = validate_candidate(mod)
    assert result.ok and result.kind == "upload"


def test_shim_resolves_external_adapter_too() -> None:
    from app.serving.node_shim import ensure_node_sdk_shim

    ensure_node_sdk_shim()
    from node.adapters.contract import validate_candidate

    src = (
        "from node.adapters.base import ExternalAdapter, ExternalConnection\n"
        "class MyExt(ExternalAdapter):\n"
        "    @classmethod\n"
        "    def extract_config(cls):\n"
        "        return ExternalConnection(url='https://h/score')\n"
        "    def predict(self, x):\n"
        "        return self.http.post(self.connection.url, json=x).json()\n"
    )
    mod = types.ModuleType("_e")
    exec(compile(src, "_e", "exec"), mod.__dict__)  # noqa: S102

    result = validate_candidate(mod, require_entrypoint=True)
    assert result.ok and result.kind == "external"


def test_shim_idempotent_on_contract_version() -> None:
    from app._vendor.node_adapters import base as vendored_base
    from app.serving.node_shim import ensure_node_sdk_shim

    ensure_node_sdk_shim()
    first = sys.modules["node.adapters.base"]
    ensure_node_sdk_shim()
    assert sys.modules["node.adapters.base"] is first
    assert first.CONTRACT_VERSION == vendored_base.CONTRACT_VERSION
