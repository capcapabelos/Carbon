"""NodeEgressClient — request relay, caps, deadline, sticky breaker, and
the per-predict aggregate the dispatch reports back to Node."""

from __future__ import annotations

import httpx
import pytest

from app._vendor.node_adapters.base import EgressError
from app.serving.egress_client import EgressContext, NodeEgressClient


def _ctx(deadline: int = 10**13) -> EgressContext:
    return EgressContext(blob={"workspaceId": "ws1", "versionId": "v1"}, sig="sig-abc", deadline_unix_ms=deadline)


class _FakeResp:
    def __init__(self, status_code: int, payload: dict, content: bytes = b"{}") -> None:
        self.status_code = status_code
        self._payload = payload
        self.content = content

    def json(self) -> dict:
        return self._payload


class _FakeClient:
    def __init__(self, *responses) -> None:
        self._q = list(responses)
        self.calls: list[dict] = []

    def post(self, url, *, headers=None, json=None, timeout=None):
        self.calls.append({"url": url, "headers": headers, "json": json, "timeout": timeout})
        r = self._q.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def _make(client, **kw) -> NodeEgressClient:
    deadline = kw.pop("deadline", 10**13)
    return NodeEgressClient(
        node_egress_url="http://node/api/ml/egress",
        runner_token="rt",
        context=_ctx(deadline),
        client=client,
        **kw,
    )


def test_success_returns_resp_and_relays_envelope():
    c = _FakeClient(_FakeResp(200, {"ok": True, "upstream": {"status": 200, "body": {"predictions": [1]}}, "breaker_action": "success"}))
    cl = _make(c)
    r = cl.post("https://up/score", json={"instances": [1]})
    assert r.status_code == 200
    assert r.json() == {"predictions": [1]}
    assert cl.aggregate_outcome() == "success"
    sent = c.calls[0]["json"]
    assert sent["context"] == {"workspaceId": "ws1", "versionId": "v1"}
    assert sent["sig"] == "sig-abc"
    assert sent["request"]["url"] == "https://up/score"
    assert sent["request"]["body"] == {"instances": [1]}
    assert c.calls[0]["headers"]["Authorization"] == "Bearer rt"


def test_upstream_5xx_aggregates_failure_and_raise_for_status():
    c = _FakeClient(_FakeResp(200, {"ok": True, "upstream": {"status": 503, "body": {"e": "x"}}, "breaker_action": "failure"}))
    cl = _make(c)
    r = cl.post("https://up", json={})
    assert r.status_code == 503
    with pytest.raises(EgressError) as ei:
        r.raise_for_status()
    assert ei.value.code == "UPSTREAM_HTTP_503"
    assert cl.aggregate_outcome() == "failure"


def test_non_json_upstream():
    c = _FakeClient(_FakeResp(200, {"ok": True, "upstream": {"status": 200, "body": None, "text": "plain"}, "breaker_action": "success"}))
    cl = _make(c)
    r = cl.post("https://up", json={})
    assert r.text == "plain"
    with pytest.raises(EgressError) as ei:
        r.json()
    assert ei.value.code == "UPSTREAM_NON_JSON"


def test_circuit_open_is_sticky():
    c = _FakeClient(_FakeResp(503, {"ok": False, "error": {"code": "CIRCUIT_OPEN", "retry_after_ms": 30000}}))
    cl = _make(c)
    with pytest.raises(EgressError) as ei:
        cl.post("https://up", json={})
    assert ei.value.code == "CIRCUIT_OPEN" and ei.value.retry_after_ms == 30000
    with pytest.raises(EgressError) as ei2:
        cl.post("https://up", json={})
    assert ei2.value.code == "CIRCUIT_OPEN"
    assert len(c.calls) == 1  # second call fails fast, no Node round-trip
    assert cl.aggregate_outcome() == "breaker_open"


def test_timeout_guard_reject_aggregates_failure():
    c = _FakeClient(_FakeResp(504, {"ok": False, "error": {"code": "EXTERNAL_TIMEOUT"}}))
    cl = _make(c)
    with pytest.raises(EgressError) as ei:
        cl.post("https://up", json={})
    assert ei.value.code == "EXTERNAL_TIMEOUT"
    assert cl.aggregate_outcome() == "failure"


def test_call_budget():
    c = _FakeClient(_FakeResp(200, {"ok": True, "upstream": {"status": 200, "body": {}}, "breaker_action": "success"}))
    cl = _make(c, max_calls=1)
    cl.post("https://up", json={})
    with pytest.raises(EgressError) as ei:
        cl.post("https://up", json={})
    assert ei.value.code == "EGRESS_CALL_BUDGET_EXCEEDED"


def test_deadline_exceeded_before_call():
    c = _FakeClient()
    cl = NodeEgressClient(
        node_egress_url="http://node", runner_token="rt",
        context=_ctx(deadline=1000), client=c, now_ms=lambda: 2000,
    )
    with pytest.raises(EgressError) as ei:
        cl.post("https://up", json={})
    assert ei.value.code == "EXTERNAL_TIMEOUT"
    assert len(c.calls) == 0


def test_relay_failure():
    c = _FakeClient(httpx.ConnectError("boom"))
    cl = _make(c)
    with pytest.raises(EgressError) as ei:
        cl.post("https://up", json={})
    assert ei.value.code == "EGRESS_RELAY_FAILED"
