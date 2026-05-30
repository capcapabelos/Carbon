"""External adapter loading: exec + structural validation, version_id
class cache, kind enforcement, and per-request instantiation."""

from __future__ import annotations

import pytest

from app.serving.external_adapter import (
    ExternalAdapterLoadError,
    evict_external_adapter_class,
    get_external_adapter_class,
    instantiate_external_adapter,
    load_external_adapter_class,
)

_EXT_SRC = '''
from node.adapters.base import ExternalAdapter, ExternalConnection

class MyExt(ExternalAdapter):
    @classmethod
    def extract_config(cls):
        return ExternalConnection(url="https://h/score")

    def predict(self, input):
        return self.http.post(self.connection.url, json=input).json()
'''

_UPLOAD_SRC = '''
from node.adapters.base import BaseAdapter

class MyUp(BaseAdapter):
    def serialize(self): return b""
    @classmethod
    def deserialize(cls, data): return cls()
    def schema(self): return {}
    def predict(self, x): return x
'''


def _write(tmp_path, name, src):
    p = tmp_path / name
    p.write_text(src, encoding="utf-8")
    return p


def test_load_valid_external_class(tmp_path):
    p = _write(tmp_path, "ext_adapter.py", _EXT_SRC)
    cls = load_external_adapter_class(p, "MyExt")
    assert cls.__name__ == "MyExt"


def test_cache_by_version_id(tmp_path):
    p = _write(tmp_path, "ext_adapter.py", _EXT_SRC)
    a = get_external_adapter_class("vX", p, "MyExt")
    b = get_external_adapter_class("vX", p, "MyExt")
    assert a is b
    evict_external_adapter_class("vX")
    c = get_external_adapter_class("vX", p, "MyExt")
    assert c is not a


def test_rejects_upload_adapter(tmp_path):
    p = _write(tmp_path, "up_adapter.py", _UPLOAD_SRC)
    with pytest.raises(ExternalAdapterLoadError):
        load_external_adapter_class(p, "MyUp")


def test_rejects_syntax_error(tmp_path):
    p = _write(tmp_path, "bad_adapter.py", "def (:\n")
    with pytest.raises(ExternalAdapterLoadError):
        load_external_adapter_class(p, "Whatever")


def test_instantiate_and_predict(tmp_path):
    p = _write(tmp_path, "ext_adapter.py", _EXT_SRC)
    cls = load_external_adapter_class(p, "MyExt")

    class FakeResp:
        def json(self):
            return {"predictions": [0.5]}

    class FakeHttp:
        def post(self, url, *, json=None, headers=None, timeout=None):
            return FakeResp()

    inst = instantiate_external_adapter(cls, {"url": "https://h/score"}, FakeHttp())
    assert inst.predict({"x": 1}) == {"predictions": [0.5]}
    assert inst.connection.url == "https://h/score"
    assert not hasattr(inst.connection, "auth_token")
