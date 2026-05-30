"""Contract tests for the two-kind model-adapter foundation.

Pure stdlib — no sklearn/torch/xgboost needed. Built-ins are checked
structurally (kind/method-set) without instantiating their underlying
frameworks, and validate_candidate is exercised against in-memory
adapter modules.
"""

from __future__ import annotations

import types

import pytest

from node.adapters import (
    AdapterKind,
    BaseAdapter,
    CustomAdapter,
    ExternalAdapter,
    ExternalConnection,
    ModelAdapter,
    PyTorchAdapter,
    SklearnAdapter,
    UnsupportedModelError,
    XGBoostAdapter,
    wrap_model,
)
from node.adapters.contract import validate_candidate


# ── Backward compatibility: built-ins are UPLOAD, unchanged ──────────

@pytest.mark.parametrize("cls", [SklearnAdapter, XGBoostAdapter, PyTorchAdapter, CustomAdapter])
def test_builtins_are_upload_kind(cls):
    assert cls.kind == AdapterKind.UPLOAD
    assert issubclass(cls, BaseAdapter)
    assert issubclass(cls, ModelAdapter)
    assert cls.__abstractmethods__ == frozenset()


def test_kind_is_str_enum_value_comparable():
    # Survives the runner-shim identity trap: kind compares by value.
    assert SklearnAdapter.kind == "upload"


# ── Sealed-kind enforcement ──────────────────────────────────────────

def test_mixing_kinds_raises_at_class_definition():
    with pytest.raises(TypeError):
        class _Bad(BaseAdapter, ExternalAdapter):
            def serialize(self):
                return b""

            @classmethod
            def deserialize(cls, data):
                return cls()

            def predict(self, input):
                return input


# ── Fixtures ─────────────────────────────────────────────────────────

class _UploadOk(BaseAdapter):
    adapter_class = "_UploadOk"

    def __init__(self, model=None):
        self.model = model

    def serialize(self):
        return b"x"

    @classmethod
    def deserialize(cls, data):
        return cls()

    def schema(self):
        return {"input": {}, "output": {}}

    def predict(self, input):
        return input


class _UploadWithLoad(_UploadOk):
    adapter_class = "_UploadWithLoad"

    @classmethod
    def load(cls):
        return cls()


class _ExternalOk(ExternalAdapter):
    adapter_class = "_ExternalOk"

    @classmethod
    def extract_config(cls):
        return ExternalConnection(url="https://api.example.com/predict")

    def predict(self, input):
        return {"echo": input}


def _mod(*objs):
    m = types.ModuleType("fake_adapter_mod")
    for o in objs:
        setattr(m, o.__name__, o)
    return m


# ── validate_candidate ───────────────────────────────────────────────

def test_upload_ok_without_load():
    r = validate_candidate(_mod(_UploadOk))
    assert r.ok and r.kind == "upload" and r.code == "READY"


def test_load_required_only_at_import():
    r = validate_candidate(_mod(_UploadOk), require_entrypoint=True)
    assert not r.ok and r.code == "LOAD_NOT_OVERRIDDEN"
    assert validate_candidate(_mod(_UploadWithLoad), require_entrypoint=True).ok


def test_external_ok_and_requires_extract_config_at_import():
    assert validate_candidate(_mod(_ExternalOk)).ok
    assert validate_candidate(_mod(_ExternalOk), require_entrypoint=True).ok


def test_external_missing_extract_config_at_import():
    class _ExtNoCfg(ExternalAdapter):
        def predict(self, input):
            return input

    assert validate_candidate(_mod(_ExtNoCfg), require_entrypoint=True).code == "CONFIG_NOT_OVERRIDDEN"


def test_no_adapter():
    assert validate_candidate(_mod()).code == "NO_ADAPTER"


def test_ambiguous():
    assert validate_candidate(_mod(_UploadOk, _ExternalOk)).code == "AMBIGUOUS"


def test_abstract_missing_method():
    class _Missing(BaseAdapter):
        def predict(self, input):
            return input

        def schema(self):
            return {}

    assert validate_candidate(_mod(_Missing)).code == "ABSTRACT"


def test_external_forbidden_method():
    class _BadExt(ExternalAdapter):
        @classmethod
        def extract_config(cls):
            return ExternalConnection(url="https://x")

        def predict(self, input):
            return input

        def serialize(self):
            return b""

    assert validate_candidate(_mod(_BadExt)).code == "FORBIDDEN_METHOD"


def test_deserialize_must_be_classmethod():
    class _BadDeser(BaseAdapter):
        def serialize(self):
            return b""

        def deserialize(self, data):  # missing @classmethod
            return self

        def schema(self):
            return {}

        def predict(self, input):
            return input

    assert validate_candidate(_mod(_BadDeser)).code == "DESERIALIZE_WRONG_TYPE"


def test_load_must_be_classmethod_at_import():
    class _BadLoad(_UploadOk):
        def load(self):  # override as instance method
            return self

    assert validate_candidate(_mod(_BadLoad)).ok  # fine for candidacy
    assert validate_candidate(_mod(_BadLoad), require_entrypoint=True).code == "LOAD_WRONG_TYPE"


def test_extract_config_must_be_classmethod_at_import():
    class _BadCfg(ExternalAdapter):
        def extract_config(self):  # missing @classmethod
            return ExternalConnection(url="https://x")

        def predict(self, input):
            return input

    assert validate_candidate(_mod(_BadCfg), require_entrypoint=True).code == "CONFIG_WRONG_TYPE"


def test_predict_arity_rejected():
    class _ZeroArg(BaseAdapter):
        def serialize(self):
            return b""

        @classmethod
        def deserialize(cls, data):
            return cls()

        def schema(self):
            return {}

        def predict(self):
            return None

    assert validate_candidate(_mod(_ZeroArg)).code == "PREDICT_ARITY"


def test_predict_is_never_invoked():
    class _Explodes(BaseAdapter):
        def serialize(self):
            return b""

        @classmethod
        def deserialize(cls, data):
            return cls()

        def schema(self):
            return {}

        def predict(self, input):
            raise AssertionError("predict must not be invoked during validation")

    assert validate_candidate(_mod(_Explodes)).ok


# ── ExternalConnection ───────────────────────────────────────────────

def test_external_connection_tolerates_extra_keys():
    conn = ExternalConnection.from_config(
        {"url": "https://x", "method": "GET", "timeout_ms": 5000, "authToken": "t"}
    )
    assert conn.url == "https://x" and conn.method == "GET" and conn.auth_token == "t"


# ── wrap_model ───────────────────────────────────────────────────────

def test_wrap_model_returns_adapters_unchanged():
    up, ext = _UploadOk(), _ExternalOk()
    assert wrap_model(up) is up
    assert wrap_model(ext) is ext


def test_wrap_model_rejects_unknown():
    with pytest.raises(UnsupportedModelError):
        wrap_model(object())
