"""Tests for app/llm/anthropic.py — SSE stream parsing.

Mocks httpx.AsyncClient.stream() with fake SSE bytes. Verifies:
  - happy path event flow → emits start, text_deltas, final stop
  - cache tokens propagate from message_start
  - upstream error event → emits 'error' StreamEvent
  - non-2xx response → emits 'error' StreamEvent without raising
"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator
from unittest.mock import MagicMock, patch

import httpx
import pytest

from app.llm.anthropic import (
    AnthropicMessage,
    StreamCallInput,
    StreamEvent,
    stream_anthropic,
)


# ──────────────────────────────────────────────────────────────────
# Fake httpx
# ──────────────────────────────────────────────────────────────────


class _FakeResponse:
    def __init__(
        self,
        *,
        status_code: int = 200,
        sse_lines: list[str] | None = None,
        body_bytes: bytes = b"",
    ) -> None:
        self.status_code = status_code
        self._lines = sse_lines or []
        self._body = body_bytes

    async def aiter_lines(self) -> AsyncIterator[str]:
        for line in self._lines:
            yield line

    async def aread(self) -> bytes:
        return self._body


class _FakeStreamCM:
    def __init__(self, response: _FakeResponse) -> None:
        self._response = response

    async def __aenter__(self) -> _FakeResponse:
        return self._response

    async def __aexit__(self, *exc: Any) -> None:
        pass


class _FakeAsyncClient:
    def __init__(self, response: _FakeResponse) -> None:
        self.response = response
        self.calls: list[tuple[str, str, dict[str, Any]]] = []

    async def __aenter__(self) -> "_FakeAsyncClient":
        return self

    async def __aexit__(self, *exc: Any) -> None:
        pass

    def stream(self, method: str, url: str, **kwargs: Any) -> _FakeStreamCM:
        self.calls.append((method, url, kwargs))
        return _FakeStreamCM(self.response)


def _sse_lines(events: list[tuple[str, dict[str, Any]]]) -> list[str]:
    """Anthropic SSE wire shape: event/data lines + blank terminator."""
    out: list[str] = []
    for name, data in events:
        out.append(f"event: {name}")
        out.append(f"data: {json.dumps(data)}")
        out.append("")
    return out


def _input(*, max_tokens: int = 256) -> StreamCallInput:
    return StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system=None,
        max_tokens=max_tokens,
        temperature=None,
        api_key="sk-test",
    )


# ──────────────────────────────────────────────────────────────────
# Tests
# ──────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_happy_path_emits_start_tokens_stop() -> None:
    sse = _sse_lines([
        ("message_start", {
            "message": {
                "id": "msg_x",
                "usage": {
                    "input_tokens": 10,
                    "cache_read_input_tokens": 0,
                    "cache_creation_input_tokens": 0,
                },
            },
        }),
        ("content_block_start", {"index": 0, "content_block": {"type": "text", "text": ""}}),
        ("content_block_delta", {"delta": {"type": "text_delta", "text": "Part one "}}),
        ("content_block_delta", {"delta": {"type": "text_delta", "text": "Part two"}}),
        ("content_block_stop", {"index": 0}),
        ("message_delta", {
            "delta": {"stop_reason": "end_turn"},
            "usage": {"output_tokens": 5},
        }),
        ("message_stop", {}),
    ])
    response = _FakeResponse(status_code=200, sse_lines=sse)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events: list[StreamEvent] = []
        async for ev in stream_anthropic(_input()):
            events.append(ev)

    types = [e.type for e in events]
    assert types == ["start", "text_delta", "text_delta", "stop"]
    assert events[0].prompt_tokens == 10
    assert events[0].upstream_message_id == "msg_x"
    assert events[1].text_delta == "Part one "
    assert events[2].text_delta == "Part two"
    assert events[3].finish_reason == "end_turn"
    assert events[3].completion_tokens == 5
    assert events[3].prompt_tokens == 10


@pytest.mark.asyncio
async def test_cache_tokens_propagate() -> None:
    sse = _sse_lines([
        ("message_start", {
            "message": {
                "id": "msg_y",
                "usage": {
                    "input_tokens": 100,
                    "cache_read_input_tokens": 8000,
                    "cache_creation_input_tokens": 1000,
                },
            },
        }),
        ("message_delta", {"delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 50}}),
        ("message_stop", {}),
    ])
    response = _FakeResponse(status_code=200, sse_lines=sse)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_anthropic(_input())]

    final = events[-1]
    assert final.type == "stop"
    assert final.cache_read_tokens == 8000
    assert final.cache_write_tokens == 1000


@pytest.mark.asyncio
async def test_upstream_error_event_propagates() -> None:
    sse = _sse_lines([
        ("message_start", {
            "message": {"id": "m", "usage": {"input_tokens": 5}},
        }),
        ("error", {"error": {"type": "overloaded_error", "message": "system busy"}}),
    ])
    response = _FakeResponse(status_code=200, sse_lines=sse)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_anthropic(_input())]

    err = next(e for e in events if e.type == "error")
    assert err.error_kind == "overloaded_error"
    assert err.error_message == "system busy"


@pytest.mark.asyncio
async def test_non_2xx_response_yields_error_event_no_raise() -> None:
    body = json.dumps({
        "type": "error",
        "error": {"type": "rate_limit_error", "message": "slow down"},
    }).encode()
    response = _FakeResponse(status_code=429, body_bytes=body)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_anthropic(_input())]

    assert len(events) == 1
    assert events[0].type == "error"
    assert events[0].error_kind == "RATE_LIMITED"
    assert events[0].error_message == "slow down"


@pytest.mark.asyncio
async def test_request_body_shape() -> None:
    """Verify we pass model + stream=True + messages correctly."""
    sse = _sse_lines([
        ("message_start", {"message": {"id": "m", "usage": {"input_tokens": 1}}}),
        ("message_delta", {"delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 1}}),
        ("message_stop", {}),
    ])
    response = _FakeResponse(status_code=200, sse_lines=sse)
    client = _FakeAsyncClient(response)

    inp = StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system="be terse",
        max_tokens=512,
        temperature=0.5,
        api_key="sk-real",
    )

    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_anthropic(inp)]

    method, url, kwargs = client.calls[0]
    assert method == "POST"
    assert url == "https://api.anthropic.com/v1/messages"
    assert kwargs["headers"]["x-api-key"] == "sk-real"
    body = kwargs["json"]
    assert body["model"] == "claude-opus-4-7"
    assert body["stream"] is True
    # Short system stays as a plain string (caching no-op below min size)
    assert body["system"] == "be terse"
    assert body["max_tokens"] == 512
    assert body["temperature"] == 0.5


# ──────────────────────────────────────────────────────────────────
# PR2.2 — Prompt caching
# ──────────────────────────────────────────────────────────────────


_LONG_SYSTEM = "You are an expert. " * 500   # ~9.5K chars
_LONG_CONTEXT = "doc chunk. " * 900           # ~10K chars


def _sse_ok() -> _FakeResponse:
    sse = _sse_lines([
        ("message_start", {"message": {"id": "m", "usage": {"input_tokens": 1}}}),
        ("message_delta", {"delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 1}}),
        ("message_stop", {}),
    ])
    return _FakeResponse(status_code=200, sse_lines=sse)


@pytest.mark.asyncio
async def test_caching_wraps_large_system_in_cache_control_block() -> None:
    client = _FakeAsyncClient(_sse_ok())
    inp = StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system=_LONG_SYSTEM,
        max_tokens=100,
        temperature=None,
        api_key="sk",
        cache_system=True,
    )
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_anthropic(inp)]

    body = client.calls[0][2]["json"]
    assert isinstance(body["system"], list)
    assert len(body["system"]) == 1
    assert body["system"][0]["type"] == "text"
    assert body["system"][0]["text"] == _LONG_SYSTEM
    assert body["system"][0]["cache_control"] == {"type": "ephemeral"}


@pytest.mark.asyncio
async def test_caching_skips_when_system_below_min_size() -> None:
    client = _FakeAsyncClient(_sse_ok())
    inp = StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system="Be terse.",  # 9 chars — far below threshold
        max_tokens=100,
        temperature=None,
        api_key="sk",
        cache_system=True,
    )
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_anthropic(inp)]
    body = client.calls[0][2]["json"]
    assert body["system"] == "Be terse."   # plain string, unchanged shape


@pytest.mark.asyncio
async def test_caching_explicit_opt_out_keeps_string() -> None:
    client = _FakeAsyncClient(_sse_ok())
    inp = StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system=_LONG_SYSTEM,
        max_tokens=100,
        temperature=None,
        api_key="sk",
        cache_system=False,                  # explicit opt-out
    )
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_anthropic(inp)]
    body = client.calls[0][2]["json"]
    assert isinstance(body["system"], str)   # opted out → no block wrapping


@pytest.mark.asyncio
async def test_caching_second_breakpoint_for_cache_context() -> None:
    client = _FakeAsyncClient(_sse_ok())
    inp = StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system=_LONG_SYSTEM,
        max_tokens=100,
        temperature=None,
        api_key="sk",
        cache_system=True,
        cache_context=_LONG_CONTEXT,
    )
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_anthropic(inp)]

    body = client.calls[0][2]["json"]
    assert isinstance(body["system"], list)
    assert len(body["system"]) == 2
    assert body["system"][0]["text"] == _LONG_SYSTEM
    assert body["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert body["system"][1]["text"] == _LONG_CONTEXT
    assert body["system"][1]["cache_control"] == {"type": "ephemeral"}


@pytest.mark.asyncio
async def test_caching_omits_system_when_neither_set() -> None:
    client = _FakeAsyncClient(_sse_ok())
    inp = StreamCallInput(
        model="claude-opus-4-7",
        messages=[AnthropicMessage("user", "hi")],
        system=None,
        max_tokens=100,
        temperature=None,
        api_key="sk",
    )
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_anthropic(inp)]
    body = client.calls[0][2]["json"]
    assert "system" not in body
