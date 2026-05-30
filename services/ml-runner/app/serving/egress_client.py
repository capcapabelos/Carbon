"""Request-scoped guarded egress client (mode A′).

An ExternalAdapter's predict() calls self.http.post(...); that does NOT
open a socket to the upstream — it relays the request as DATA to the Node
egress chokepoint (POST /api/ml/egress), which re-validates the URL,
gates the circuit breaker, attaches the credential server-side, and makes
the actual call. The runner never holds the upstream token and never
becomes an egress primitive on this surface.

Per predict the client enforces a call-count cap, a wall-clock deadline,
and a cumulative response-byte cap; it collects the per-call breaker
verdict so the dispatch can report one aggregate outcome (Node records
the breaker once per predict). EgressError raised here is the SAME class
the adapter imports from node.adapters (resolved through the vendored
shim), so adapter try/except works.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any, Callable, Mapping, Optional

import httpx

from app._vendor.node_adapters.base import EgressError

_FAILURE_CODES = frozenset(
    {"EXTERNAL_TIMEOUT", "EXTERNAL_NETWORK_ERROR", "EXTERNAL_SCHEMA_DRIFT"}
)


@dataclass(frozen=True)
class EgressContext:
    """The Node-minted egress capability, relayed verbatim. `blob` is the
    signed context dict Node produced; `sig` its HMAC; `deadline_unix_ms`
    the predict wall-clock budget the runner also enforces locally."""

    blob: dict[str, Any]
    sig: str
    deadline_unix_ms: int


class _Resp:
    """EgressResponse over a guarded upstream answer relayed by Node."""

    def __init__(self, upstream: dict[str, Any]) -> None:
        self._u = upstream
        self.status_code: int = int(upstream.get("status", 0))

    def json(self) -> Any:
        body = self._u.get("body")
        if body is None:
            raise EgressError("UPSTREAM_NON_JSON", "upstream returned no JSON body", self.status_code)
        return body

    @property
    def text(self) -> str:
        return self._u.get("text") or ""

    @property
    def headers(self) -> Mapping[str, str]:
        return self._u.get("headers") or {}

    def raise_for_status(self) -> "_Resp":
        if self.status_code >= 400:
            raise EgressError(f"UPSTREAM_HTTP_{self.status_code}", self.text, self.status_code)
        return self


class NodeEgressClient:
    def __init__(
        self,
        *,
        node_egress_url: str,
        runner_token: str,
        context: EgressContext,
        client: httpx.Client,
        now_ms: Optional[Callable[[], int]] = None,
        max_calls: int = 64,
        max_total_bytes: int = 64 * 1024 * 1024,
    ) -> None:
        self._url = node_egress_url
        self._token = runner_token
        self._ctx = context
        self._client = client
        self._now_ms = now_ms or (lambda: int(time.time() * 1000))
        self._max_calls = max_calls
        self._max_total_bytes = max_total_bytes
        self._calls = 0
        self._total_bytes = 0
        self._breaker_open = False
        self._any_failure = False

    # ── EgressClient protocol ──────────────────────────────────────
    def request(
        self,
        method: str,
        url: str,
        *,
        json: Any = None,
        params: Optional[Mapping[str, str]] = None,
        headers: Optional[Mapping[str, str]] = None,
        timeout: Optional[float] = None,
    ) -> _Resp:
        # Once the breaker opened mid-predict, fail fast — no more Node
        # round-trips for an adapter that swallows EgressError.
        if self._breaker_open:
            raise EgressError("CIRCUIT_OPEN", "circuit open for this predict")

        self._calls += 1
        if self._calls > self._max_calls:
            self._any_failure = True
            raise EgressError("EGRESS_CALL_BUDGET_EXCEEDED", f"exceeded {self._max_calls} egress calls per predict")
        if self._now_ms() > self._ctx.deadline_unix_ms:
            self._any_failure = True
            raise EgressError("EXTERNAL_TIMEOUT", "predict deadline exceeded before egress call")

        secs = timeout if timeout else 30.0
        envelope = {
            "context": self._ctx.blob,
            "sig": self._ctx.sig,
            "request": {
                "method": method.upper(),
                "url": url,
                "headers": dict(headers or {}),
                "query": dict(params) if params else None,
                "body": json,
                "timeoutMs": int(secs * 1000),
            },
        }

        try:
            resp = self._client.post(
                self._url,
                headers={"Authorization": f"Bearer {self._token}", "X-Node-Egress": "1"},
                json=envelope,
                timeout=secs + 5.0,
            )
        except httpx.HTTPError as err:
            self._any_failure = True
            raise EgressError("EGRESS_RELAY_FAILED", f"runner->node egress failed: {err}") from err

        try:
            data = resp.json()
        except ValueError as err:
            self._any_failure = True
            raise EgressError("EGRESS_RELAY_FAILED", f"node egress returned non-JSON (HTTP {resp.status_code})") from err

        if resp.status_code == 200 and data.get("ok"):
            self._total_bytes += len(resp.content or b"")
            if self._total_bytes > self._max_total_bytes:
                self._any_failure = True
                raise EgressError("EGRESS_BODY_TOO_LARGE", "cumulative egress response bytes exceeded")
            if data.get("breaker_action") == "failure":
                self._any_failure = True
            return _Resp(data.get("upstream") or {})

        # Guard reject.
        error = data.get("error") or {}
        code = error.get("code", "EGRESS_RELAY_FAILED")
        if code == "CIRCUIT_OPEN":
            self._breaker_open = True
        elif code in _FAILURE_CODES:
            self._any_failure = True
        raise EgressError(code, error.get("message", ""), None, error.get("retry_after_ms"))

    def post(self, url: str, *, json: Any = None, headers: Optional[Mapping[str, str]] = None, timeout: Optional[float] = None) -> _Resp:
        return self.request("POST", url, json=json, headers=headers, timeout=timeout)

    def get(self, url: str, *, params: Optional[Mapping[str, str]] = None, headers: Optional[Mapping[str, str]] = None, timeout: Optional[float] = None) -> _Resp:
        return self.request("GET", url, params=params, headers=headers, timeout=timeout)

    # ── Per-predict aggregate (Node records the breaker once) ───────
    def aggregate_outcome(self) -> str:
        if self._breaker_open:
            return "breaker_open"
        return "failure" if self._any_failure else "success"

    def call_count(self) -> int:
        return self._calls
