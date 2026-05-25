"""Tests for app/llm/openai_compatible.py — SSE streaming over the
OpenAI Chat Completions wire format (also covers xAI).

Mocks httpx.AsyncClient.stream() with fake SSE bytes. Verifies:
  - happy path: deltas → finish_reason → usage → [DONE] terminator
  - cached_tokens from prompt_tokens_details → cache_read on stop event
  - non-2xx returns terminal error event (no raise)
  - request shape: system inline in messages, stream_options on body
  - xAI provider switches the base URL only
"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator
from unittest.mock import patch

import httpx
import pytest

from app.llm.anthropic import AnthropicMessage, StreamEvent
from app.llm.openai_compatible import (
    StreamCallInput,
    stream_openai_compatible,
)


# ──────────────────────────────────────────────────────────────────
# Fake httpx scaffolding (same shape as the anthropic stream tests)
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


def _openai_sse(chunks: list[dict[str, Any]]) -> list[str]:
    """OpenAI's SSE wire format: only `data:` lines, no `event:`,
    terminator is `data: [DONE]`."""
    out: list[str] = []
    for chunk in chunks:
        out.append(f"data: {json.dumps(chunk)}")
    out.append("data: [DONE]")
    return out


def _input(provider: str = "openai", **kw: Any) -> StreamCallInput:
    return StreamCallInput(
        provider=provider,  # type: ignore[arg-type]
        model=kw.get("model", "gpt-4o"),
        messages=kw.get("messages", [AnthropicMessage("user", "hi")]),
        system=kw.get("system"),
        max_tokens=kw.get("max_tokens", 256),
        temperature=kw.get("temperature"),
        api_key=kw.get("api_key", "sk-test"),
    )


# ──────────────────────────────────────────────────────────────────
# Tests
# ──────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_happy_path_emits_start_tokens_stop() -> None:
    chunks = [
        # First chunk: id + assistant role announcement (no content)
        {"id": "chatcmpl-x", "choices": [{"index": 0, "delta": {"role": "assistant"}}]},
        # Content deltas
        {"choices": [{"delta": {"content": "Because "}}]},
        {"choices": [{"delta": {"content": "of "}}]},
        {"choices": [{"delta": {"content": "Rayleigh"}}]},
        # Finish + usage (separate chunk per OpenAI stream_options)
        {"choices": [{"finish_reason": "stop", "delta": {}}]},
        {"choices": [], "usage": {
            "prompt_tokens": 12, "completion_tokens": 3,
            "prompt_tokens_details": {"cached_tokens": 0},
        }},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_openai_sse(chunks))
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_openai_compatible(_input())]

    types = [e.type for e in events]
    # start, 3× text_delta, stop. Role-only delta + finish-only delta are silent.
    assert types == ["start", "text_delta", "text_delta", "text_delta", "stop"]
    text_concat = "".join(e.text_delta or "" for e in events if e.type == "text_delta")
    assert text_concat == "Because of Rayleigh"
    final = events[-1]
    assert final.finish_reason == "stop"
    assert final.prompt_tokens == 12
    assert final.completion_tokens == 3
    assert final.cache_read_tokens == 0
    assert final.cache_write_tokens == 0
    assert final.upstream_message_id == "chatcmpl-x"


@pytest.mark.asyncio
async def test_cached_tokens_surface_on_stop_event() -> None:
    chunks = [
        {"id": "x", "choices": [{"delta": {"role": "assistant"}}]},
        {"choices": [{"delta": {"content": "ok"}}]},
        {"choices": [{"finish_reason": "stop", "delta": {}}]},
        {"choices": [], "usage": {
            "prompt_tokens": 5_000,
            "completion_tokens": 50,
            "prompt_tokens_details": {"cached_tokens": 4_000},
        }},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_openai_sse(chunks))
    client = _FakeAsyncClient(response)
    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_openai_compatible(_input())]
    final = events[-1]
    assert final.type == "stop"
    assert final.cache_read_tokens == 4_000
    assert final.cache_write_tokens == 0  # OpenAI never reports write


@pytest.mark.asyncio
async def test_non_2xx_yields_error_event_no_raise() -> None:
    body = json.dumps({
        "error": {"type": "rate_limit_exceeded", "message": "slow down"},
    }).encode()
    response = _FakeResponse(status_code=429, body_bytes=body)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_openai_compatible(_input())]

    assert len(events) == 1
    assert events[0].type == "error"
    assert events[0].error_kind == "RATE_LIMITED"
    assert events[0].error_message == "slow down"


@pytest.mark.asyncio
async def test_request_body_inlines_system_into_messages() -> None:
    """OpenAI puts system in messages[] as role=system. Verify the
    adapter does this transformation (and NOT a top-level field)."""
    chunks = [
        {"id": "x", "choices": [{"delta": {"role": "assistant"}}]},
        {"choices": [{"delta": {"content": "ok"}}]},
        {"choices": [{"finish_reason": "stop", "delta": {}}]},
        {"choices": [], "usage": {"prompt_tokens": 1, "completion_tokens": 1}},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_openai_sse(chunks))
    client = _FakeAsyncClient(response)

    inp = _input(system="be terse")
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_openai_compatible(inp)]

    body = client.calls[0][2]["json"]
    assert "system" not in body  # NOT top-level
    assert body["messages"] == [
        {"role": "system", "content": "be terse"},
        {"role": "user",   "content": "hi"},
    ]
    # stream_options is REQUIRED for usage tracking — if absent, OpenAI
    # streams the deltas but never emits the usage chunk.
    assert body["stream_options"] == {"include_usage": True}
    assert body["stream"] is True


@pytest.mark.asyncio
async def test_xai_provider_switches_base_url() -> None:
    chunks = [
        {"id": "g", "choices": [{"delta": {"content": "ok"}, "finish_reason": "stop"}]},
        {"choices": [], "usage": {"prompt_tokens": 1, "completion_tokens": 1}},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_openai_sse(chunks))
    client = _FakeAsyncClient(response)

    inp = _input(provider="xai", model="grok-3", api_key="xai-key")
    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_openai_compatible(inp)]

    method, url, kwargs = client.calls[0]
    assert url == "https://api.x.ai/v1/chat/completions"
    assert kwargs["headers"]["Authorization"] == "Bearer xai-key"


@pytest.mark.asyncio
async def test_done_terminator_stops_streaming() -> None:
    """`data: [DONE]` is the OpenAI sentinel for end-of-stream. We
    should stop iterating before processing anything that comes after
    (which would never happen in real life but verifies our parser
    handles the marker correctly)."""
    sse = [
        "data: " + json.dumps({"id": "x", "choices": [{"delta": {"content": "hi"}}]}),
        "data: [DONE]",
        "data: " + json.dumps({"choices": [{"delta": {"content": "ignored"}}]}),
    ]
    response = _FakeResponse(status_code=200, sse_lines=sse)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_openai_compatible(_input())]

    text_events = [e for e in events if e.type == "text_delta"]
    assert len(text_events) == 1
    assert text_events[0].text_delta == "hi"
    # Final stop event is synthesised by our adapter (no message_stop in OAI).
    assert events[-1].type == "stop"
