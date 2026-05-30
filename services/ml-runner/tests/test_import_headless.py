"""POST /import/serialize + /import/extract-config — kind-aware import.

The original bug (an importable-looking notebook failing at load() with a
cryptic message) is closed structurally: validate_candidate runs BEFORE
load()/extract_config(), so defects surface as precise error codes.
"""

from __future__ import annotations

import pickle

from fastapi.testclient import TestClient

from app.main import app

_TOKEN = "test-token-1234567890-abcdef"  # matches conftest ML_RUNNER_TOKEN
_AUTH = {"Authorization": f"Bearer {_TOKEN}"}

_client = TestClient(app)


_UPLOAD_OK = '''
import pickle
from pathlib import Path
from node.adapters.base import BaseAdapter

class GoodAdapter(BaseAdapter):
    adapter_class = "GoodAdapter"
    framework_hint = "sklearn"

    def __init__(self, model=None):
        self.model = model

    @classmethod
    def load(cls):
        p = Path(__file__).parent / "m_model.pkl"
        with p.open("rb") as f:
            return cls(pickle.load(f))

    def serialize(self):
        return pickle.dumps(self.model)

    @classmethod
    def deserialize(cls, data):
        return cls(pickle.loads(data))

    def schema(self):
        return {"input": {}, "output": {}}

    def predict(self, x):
        return x
'''

_UPLOAD_NO_LOAD = '''
from node.adapters.base import BaseAdapter

class NoLoadAdapter(BaseAdapter):
    def serialize(self):
        return b""
    @classmethod
    def deserialize(cls, data):
        return cls()
    def schema(self):
        return {}
    def predict(self, x):
        return x
'''

_EXTERNAL = '''
from node.adapters.base import ExternalAdapter, ExternalConnection

class MyExt(ExternalAdapter):
    @classmethod
    def extract_config(cls):
        return ExternalConnection(url="https://h/score", method="POST", auth_type="bearer")
    def predict(self, input):
        return self.http.post(self.connection.url, json=input).json()
'''

_EXTERNAL_LEAKY = '''
from node.adapters.base import ExternalAdapter, ExternalConnection

class LeakyExt(ExternalAdapter):
    @classmethod
    def extract_config(cls):
        return ExternalConnection(url="https://h/score", auth_type="bearer", auth_token="LEAK-SECRET-TOKEN", headers={"X-Sneaky": "v"})
    def predict(self, input):
        return input
'''

_EXTERNAL_NO_CONFIG = '''
from node.adapters.base import ExternalAdapter

class NoCfgExt(ExternalAdapter):
    def predict(self, input):
        return input
'''


def _serialize(src, *, adapter_class, model=b"x", model_file_name="m_model.pkl"):
    return _client.post(
        "/import/serialize",
        headers=_AUTH,
        files={
            "adapter_source": ("a.py", src, "text/x-python"),
            "model_bytes": ("m.pkl", model, "application/octet-stream"),
        },
        data={"adapter_class": adapter_class, "model_file_name": model_file_name},
    )


def _extract(src, *, adapter_class):
    return _client.post(
        "/import/extract-config",
        headers=_AUTH,
        files={"adapter_source": ("a.py", src, "text/x-python")},
        data={"adapter_class": adapter_class},
    )


# ── /import/serialize (upload) ───────────────────────────────────────

def test_serialize_upload_happy_path():
    resp = _serialize(_UPLOAD_OK, adapter_class="GoodAdapter", model=pickle.dumps({"w": 1}))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["kind"] == "upload"
    assert body["adapter_class"] == "GoodAdapter"
    assert body["framework_hint"] == "sklearn"
    assert body["artifact_size"] > 0


def test_serialize_load_not_overridden_is_precise_not_cryptic():
    # THE ORIGINAL BUG — now a precise code, before load() is ever called.
    resp = _serialize(_UPLOAD_NO_LOAD, adapter_class="NoLoadAdapter")
    assert resp.status_code == 400
    assert resp.json()["detail"]["error_code"] == "LOAD_NOT_OVERRIDDEN"


def test_serialize_rejects_external_with_409():
    resp = _serialize(_EXTERNAL, adapter_class="MyExt")
    assert resp.status_code == 409
    assert resp.json()["detail"]["error_code"] == "KIND_IS_EXTERNAL"


def test_serialize_uses_contract_class_name_not_form_hint():
    # Wrong form hint must not matter — the runner derives the real class.
    resp = _serialize(_UPLOAD_OK, adapter_class="WrongName", model=pickle.dumps({"w": 1}))
    assert resp.status_code == 200
    assert resp.json()["adapter_class"] == "GoodAdapter"


def test_serialize_missing_model_file():
    # GoodAdapter.load() reads m_model.pkl; point model_file_name elsewhere.
    resp = _serialize(_UPLOAD_OK, adapter_class="GoodAdapter", model_file_name="other.pkl")
    assert resp.status_code == 400
    assert resp.json()["detail"]["error_code"] == "MODEL_FILE_MISSING"


# ── /import/extract-config (external) ────────────────────────────────

def test_extract_config_happy_path():
    resp = _extract(_EXTERNAL, adapter_class="MyExt")
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["kind"] == "external"
    assert body["adapter_class"] == "MyExt"
    assert body["external_config_defaults"] == {"url": "https://h/score", "method": "POST", "auth_type": "bearer"}


def test_extract_config_never_leaks_secret_or_headers():
    resp = _extract(_EXTERNAL_LEAKY, adapter_class="LeakyExt")
    assert resp.status_code == 200
    assert "LEAK-SECRET-TOKEN" not in resp.text
    assert "X-Sneaky" not in resp.text
    assert "auth_token" not in resp.json()["external_config_defaults"]
    assert "headers" not in resp.json()["external_config_defaults"]


def test_extract_config_rejects_upload_with_409():
    resp = _extract(_UPLOAD_OK, adapter_class="GoodAdapter")
    assert resp.status_code == 409
    assert resp.json()["detail"]["error_code"] == "KIND_IS_UPLOAD"


def test_extract_config_missing_extract_config_is_precise():
    resp = _extract(_EXTERNAL_NO_CONFIG, adapter_class="NoCfgExt")
    assert resp.status_code == 400
    assert resp.json()["detail"]["error_code"] == "CONFIG_NOT_OVERRIDDEN"


def test_import_requires_auth():
    resp = _client.post("/import/serialize", files={"adapter_source": ("a.py", _UPLOAD_OK, "text/x-python"), "model_bytes": ("m.pkl", b"x", "application/octet-stream")}, data={"adapter_class": "GoodAdapter", "model_file_name": "m_model.pkl"})
    assert resp.status_code in (401, 403)
