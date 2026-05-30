"""Dispatch glue for executable-external versions — _predict_external_adapter:
download adapter.py, exec, build egress client, run predict() off the loop,
surface the egress aggregate + map EgressError to status codes."""

from __future__ import annotations

import json
import types

import pytest

import app.routers.predict as predict_mod
from app.schemas import PredictByAliasRequest
from app.serving.alias_resolver import ResolvedAlias

_ADAPTER_SRC = '''
from node.adapters.base import ExternalAdapter, ExternalConnection

class MyExt(ExternalAdapter):
    @classmethod
    def extract_config(cls):
        return ExternalConnection(url="https://h/score")

    def predict(self, input):
        r = self.http.post(self.connection.url, json={"instances": input})
        r.raise_for_status()
        return r.json()["predictions"]
'''


def _settings(tmp_path):
    return types.SimpleNamespace(
        node_egress_base_url="http://node",
        supabase_url="http://sb",
        supabase_service_role_key="key",
        ml_models_bucket="ml-models",
        signed_url_ttl_seconds=300,
        model_cache_dir=str(tmp_path),
        ml_runner_token="rt",
        egress_max_calls_per_predict=64,
        egress_max_total_bytes_per_predict=64 * 1024 * 1024,
    )


def _resolved(version_id="v-ext-1"):
    return ResolvedAlias(
        model_id="11111111-1111-1111-1111-111111111111",
        version_id=version_id,
        version_number=3,
        algorithm="",
        task="custom",
        artifact_uri="",
        artifact_hash=None,
        adapter_source_path="ws/m/v3/adapter.py",
        adapter_class_name="MyExt",
        external_mode="runner",
        external_projection={"url": "https://h/score", "method": "POST", "auth_type": "none"},
    )


def _body(**over):
    base = dict(
        workspace_id="22222222-2222-2222-2222-222222222222",
        model_name="m",
        alias="production",
        instances=[{"x": 1}],
        egress_context={"workspaceId": "ws", "versionId": "v-ext-1"},
        egress_sig="sig",
        egress_deadline_unix_ms=10**13,
    )
    base.update(over)
    return PredictByAliasRequest(**base)


class _FakeHttpxResp:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.content = json.dumps(payload).encode()

    def json(self):
        return self._payload


class _FakeHttpxClient:
    def __init__(self, payload, status_code=200):
        self._payload = payload
        self._status = status_code

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def post(self, url, *, headers=None, json=None, timeout=None):
        return _FakeHttpxResp(self._status, self._payload)


def _wire(monkeypatch, node_payload, node_status=200):
    async def fake_mint(**kw):
        return "http://signed"

    async def fake_download(url, path, expected_sha256=None):
        path.write_text(_ADAPTER_SRC, encoding="utf-8")

    monkeypatch.setattr(predict_mod, "mint_signed_download_url", fake_mint)
    monkeypatch.setattr("app.storage.download_file_from_signed_url", fake_download)
    monkeypatch.setattr(predict_mod.httpx, "Client", lambda *a, **k: _FakeHttpxClient(node_payload, node_status))


@pytest.mark.asyncio
async def test_happy_path_runs_predict_and_reports_aggregate(monkeypatch, tmp_path):
    _wire(monkeypatch, {"ok": True, "upstream": {"status": 200, "body": {"predictions": [0.7]}}, "breaker_action": "success"})

    resp = await predict_mod._predict_external_adapter(
        body=_body(), resolved=_resolved("v-happy"), settings=_settings(tmp_path), start_time=0.0, alias_label="production",
    )
    assert resp.status_code == 200
    payload = json.loads(resp.body)
    assert payload["predictions"] == [0.7]
    assert payload["task"] == "custom"
    assert payload["egress"] == {"calls": 1, "outcome": "success"}


@pytest.mark.asyncio
async def test_circuit_open_maps_to_503_with_retry_after(monkeypatch, tmp_path):
    _wire(monkeypatch, {"ok": False, "error": {"code": "CIRCUIT_OPEN", "retry_after_ms": 30000}}, node_status=503)

    resp = await predict_mod._predict_external_adapter(
        body=_body(), resolved=_resolved("v-co"), settings=_settings(tmp_path), start_time=0.0, alias_label="production",
    )
    assert resp.status_code == 503
    payload = json.loads(resp.body)
    assert payload["code"] == "CIRCUIT_OPEN"
    assert payload["retry_after_ms"] == 30000
    assert resp.headers["Retry-After"] == "30"


@pytest.mark.asyncio
async def test_upstream_5xx_maps_to_502(monkeypatch, tmp_path):
    _wire(monkeypatch, {"ok": True, "upstream": {"status": 503, "body": {"e": "down"}}, "breaker_action": "failure"})

    resp = await predict_mod._predict_external_adapter(
        body=_body(), resolved=_resolved("v-5xx"), settings=_settings(tmp_path), start_time=0.0, alias_label="production",
    )
    # adapter calls raise_for_status() → EgressError UPSTREAM_HTTP_503 → 502
    assert resp.status_code == 502
    assert json.loads(resp.body)["code"] == "UPSTREAM_HTTP_503"


@pytest.mark.asyncio
async def test_missing_egress_context_is_rejected(tmp_path):
    resp = await predict_mod._predict_external_adapter(
        body=_body(egress_context=None), resolved=_resolved(), settings=_settings(tmp_path), start_time=0.0, alias_label="production",
    )
    assert resp.status_code >= 400
    assert "egress context" in json.loads(resp.body)["message"]
