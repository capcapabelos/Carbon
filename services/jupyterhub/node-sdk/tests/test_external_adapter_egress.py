"""Increment #1 — the guarded-egress contract surface on ExternalAdapter.

Verifies the author-facing ergonomics (self.http like requests/httpx,
fakeable in ~10 lines), the fail-closed http injection, the secret-free
RedactedConnection, and that the new surface does not perturb
validate_candidate.
"""

from __future__ import annotations

import types
from dataclasses import dataclass, field

import pytest

from node.adapters import (
    EgressError,
    ExternalAdapter,
    ExternalConnection,
    RedactedConnection,
)
from node.adapters.contract import validate_candidate


# ── A representative hosted-model adapter ────────────────────────────

class HostedScorer(ExternalAdapter):
    @classmethod
    def extract_config(cls) -> ExternalConnection:
        return ExternalConnection(
            url="https://my-aml.eastus.inference.ml.azure.com/score",
            method="POST",
            auth_type="bearer",
            headers={"azureml-model-deployment": "blue"},
        )

    def predict(self, input):
        rows = input if isinstance(input, list) else [input]
        r = self.http.post(self.connection.url, json={"instances": rows})
        r.raise_for_status()
        body = r.json()
        return body["predictions"] if isinstance(body, dict) else body


# ── A notebook-grade fake egress client ──────────────────────────────

@dataclass
class FakeResp:
    status_code: int = 200
    _body: object = None
    text: str = ""
    headers: dict = field(default_factory=dict)

    def json(self):
        if self._body is None:
            raise EgressError("UPSTREAM_NON_JSON", "no body")
        return self._body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise EgressError(f"UPSTREAM_HTTP_{self.status_code}", self.text, self.status_code)
        return self


class FakeHttp:
    def __init__(self, body):
        self._body = body
        self.calls = []

    def post(self, url, *, json=None, headers=None, timeout=None):
        self.calls.append((url, json))
        return FakeResp(_body=self._body)

    def get(self, url, *, params=None, headers=None, timeout=None):
        return FakeResp(_body=self._body)

    def request(self, method, url, **kw):
        return FakeResp(_body=self._body)


def _mod(*objs):
    m = types.ModuleType("fake_adapter_mod")
    for o in objs:
        setattr(m, o.__name__, o)
    return m


# ── Ergonomics: local code == prod code ──────────────────────────────

def test_predict_runs_against_injected_http():
    http = FakeHttp(body={"predictions": [0.91]})
    a = HostedScorer.configure(
        RedactedConnection(url="https://my-aml.eastus.inference.ml.azure.com/score"),
        http=http,
    )
    assert a.predict([{"x": 1}]) == [0.91]
    assert http.calls == [("https://my-aml.eastus.inference.ml.azure.com/score", {"instances": [{"x": 1}]})]


def test_raise_for_status_surfaces_egress_error():
    class Resp(FakeResp):
        pass

    class Http(FakeHttp):
        def post(self, url, *, json=None, headers=None, timeout=None):
            return FakeResp(status_code=503, text="upstream down")

    a = HostedScorer.configure(RedactedConnection(url="https://h/score"), http=Http(None))
    with pytest.raises(EgressError) as ei:
        a.predict([{"x": 1}])
    assert ei.value.code == "UPSTREAM_HTTP_503" and ei.value.status_code == 503


def test_non_json_upstream_raises_egress_error():
    a = HostedScorer.configure(RedactedConnection(url="https://h/score"), http=FakeHttp(body=None))
    with pytest.raises(EgressError) as ei:
        a.predict([{"x": 1}])
    assert ei.value.code == "UPSTREAM_NON_JSON"


# ── Fail-closed injection ────────────────────────────────────────────

def test_http_property_raises_when_not_injected():
    a = HostedScorer.configure(RedactedConnection(url="https://h/score"))  # no http
    with pytest.raises(NotImplementedError):
        _ = a.http


# ── Secret-free connection (structural) ──────────────────────────────

def test_redacted_connection_has_no_auth_token_field():
    conn = RedactedConnection(url="https://h/score", auth_type="bearer")
    assert not hasattr(conn, "auth_token")
    assert conn.auth_type == "bearer"  # the label, not a value


def test_redacted_from_projection_ignores_secret_keys():
    conn = RedactedConnection.from_projection(
        {"url": "https://h/score", "method": "GET", "authType": "bearer", "authToken": "leak"}
    )
    assert conn.url == "https://h/score" and conn.method == "GET" and conn.auth_type == "bearer"
    assert not hasattr(conn, "auth_token")


# ── The new surface does not perturb validation ──────────────────────

def test_external_with_http_still_validates():
    r = validate_candidate(_mod(HostedScorer), require_entrypoint=True)
    assert r.ok and r.kind == "external" and r.code == "READY"
