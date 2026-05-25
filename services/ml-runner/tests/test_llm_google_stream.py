"""Tests for app/llm/google.py — Gemini streamGenerateContent SSE.

Mocks httpx.AsyncClient.stream() with fake SSE bytes. Verifies:
  - role 'assistant' translates to 'model' in request body
  - system goes to top-level systemInstruction
  - max_tokens lands in generationConfig.maxOutputTokens
  - happy path: deltas → final stop with finishReason + usageMetadata
  - cachedContentTokenCount surfaces as cache_read on stop event
  - non-2xx returns terminal error event (no raise)
  - 400 with SAFETY keyword → BLOCKED kind
  - no [DONE] terminator handling (Gemini just closes connection)
"""

from __future__ import annotations

import json
from typing import Any, AsyncIterator
from unittest.mock import patch

import pytest

from app.llm.anthropic import AnthropicMessage
from app.llm.google import (
    StreamCallInput,
    _build_request_body,
    stream_google,
)


# ──────────────────────────────────────────────────────────────────
# Fake httpx scaffolding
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


def _sse_lines(chunks: list[dict[str, Any]]) -> list[str]:
    """Gemini SSE: only `data:` lines, no event names, no [DONE] terminator —
    the server closes the connection at end-of-stream."""
    return [f"data: {json.dumps(chunk)}" for chunk in chunks]


def _input(**kw: Any) -> StreamCallInput:
    return StreamCallInput(
        model=kw.get("model", "gemini-2.0-flash"),
        messages=kw.get("messages", [AnthropicMessage("user", "hi")]),
        system=kw.get("system"),
        max_tokens=kw.get("max_tokens", 100),
        temperature=kw.get("temperature"),
        api_key=kw.get("api_key", "gak-test"),
    )


# ──────────────────────────────────────────────────────────────────
# Request body translation
# ──────────────────────────────────────────────────────────────────


def test_build_body_translates_assistant_to_model() -> None:
    body = _build_request_body(StreamCallInput(
        model="gemini-2.0-flash",
        messages=[
            AnthropicMessage("user", "q1"),
            AnthropicMessage("assistant", "a1"),
            AnthropicMessage("user", "q2"),
        ],
        system=None, max_tokens=100, temperature=None, api_key="k",
    ))
    contents = body["contents"]
    assert contents == [
        {"role": "user",  "parts": [{"text": "q1"}]},
        {"role": "model", "parts": [{"text": "a1"}]},   # renamed
        {"role": "user",  "parts": [{"text": "q2"}]},
    ]


def test_build_body_system_at_top_level() -> None:
    body = _build_request_body(StreamCallInput(
        model="gemini-2.0-flash",
        messages=[AnthropicMessage("user", "hi")],
        system="be terse", max_tokens=100, temperature=None, api_key="k",
    ))
    assert body["systemInstruction"] == {"parts": [{"text": "be terse"}]}
    # NOT inside contents[]
    assert all(c["role"] != "system" for c in body["contents"])


def test_build_body_generation_config() -> None:
    body = _build_request_body(StreamCallInput(
        model="gemini-2.0-flash",
        messages=[AnthropicMessage("user", "hi")],
        system=None, max_tokens=512, temperature=0.5, api_key="k",
    ))
    assert body["generationConfig"] == {
        "maxOutputTokens": 512,
        "temperature": 0.5,
    }


# ──────────────────────────────────────────────────────────────────
# Streaming
# ──────────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_happy_path_streams_deltas_and_final_stop() -> None:
    chunks = [
        # First chunk — text delta + responseId
        {"candidates": [{
            "content": {"role": "model", "parts": [{"text": "Because "}]},
        }], "responseId": "gem-x"},
        # More text
        {"candidates": [{"content": {"role": "model", "parts": [{"text": "of "}]}}]},
        {"candidates": [{"content": {"role": "model", "parts": [{"text": "Rayleigh"}]}}]},
        # Final chunk — finishReason + usageMetadata
        {"candidates": [{
            "content": {"role": "model", "parts": []},
            "finishReason": "STOP",
        }], "usageMetadata": {
            "promptTokenCount": 12,
            "candidatesTokenCount": 3,
            "cachedContentTokenCount": 0,
        }},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_sse_lines(chunks))
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_google(_input())]

    types = [e.type for e in events]
    assert types == ["start", "text_delta", "text_delta", "text_delta", "stop"]
    text_joined = "".join(e.text_delta or "" for e in events if e.type == "text_delta")
    assert text_joined == "Because of Rayleigh"
    final = events[-1]
    assert final.finish_reason == "STOP"
    assert final.prompt_tokens == 12
    assert final.completion_tokens == 3
    assert final.upstream_message_id == "gem-x"


@pytest.mark.asyncio
async def test_cached_content_token_count_propagates() -> None:
    chunks = [
        {"candidates": [{"content": {"role": "model", "parts": [{"text": "ok"}]}}]},
        {"candidates": [{"content": {"role": "model", "parts": []}, "finishReason": "STOP"}],
         "usageMetadata": {
             "promptTokenCount": 10_000,
             "candidatesTokenCount": 50,
             "cachedContentTokenCount": 8_000,
         }},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_sse_lines(chunks))
    client = _FakeAsyncClient(response)
    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_google(_input())]
    final = events[-1]
    assert final.cache_read_tokens == 8_000
    assert final.cache_write_tokens == 0


@pytest.mark.asyncio
async def test_non_2xx_yields_error_event() -> None:
    body = json.dumps({
        "error": {"code": 429, "message": "rate exceeded", "status": "RESOURCE_EXHAUSTED"},
    }).encode()
    response = _FakeResponse(status_code=429, body_bytes=body)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_google(_input())]

    assert len(events) == 1
    assert events[0].type == "error"
    assert events[0].error_kind == "RATE_LIMITED"
    assert events[0].error_message == "rate exceeded"


@pytest.mark.asyncio
async def test_safety_block_maps_to_blocked_kind() -> None:
    body = json.dumps({
        "error": {
            "code": 400,
            "message": "Prompt blocked due to SAFETY violation",
            "status": "INVALID_ARGUMENT",
        },
    }).encode()
    response = _FakeResponse(status_code=400, body_bytes=body)
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_google(_input())]

    assert events[0].error_kind == "BLOCKED"


@pytest.mark.asyncio
async def test_request_shape_url_and_headers() -> None:
    chunks = [
        {"candidates": [{
            "content": {"role": "model", "parts": [{"text": "ok"}]},
            "finishReason": "STOP",
        }], "usageMetadata": {"promptTokenCount": 1, "candidatesTokenCount": 1}},
    ]
    response = _FakeResponse(status_code=200, sse_lines=_sse_lines(chunks))
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        [ev async for ev in stream_google(_input(model="gemini-2.0-pro", api_key="real-key"))]

    method, url, kwargs = client.calls[0]
    assert method == "POST"
    # streamGenerateContent suffix + alt=sse query
    assert url == (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        "gemini-2.0-pro:streamGenerateContent?alt=sse"
    )
    assert kwargs["headers"]["x-goog-api-key"] == "real-key"


@pytest.mark.asyncio
async def test_no_done_terminator_required() -> None:
    """Unlike OpenAI, Gemini does NOT emit a [DONE] sentinel — the
    server closes the connection. Our adapter should emit the
    terminal stop event regardless."""
    chunks = [
        {"candidates": [{"content": {"role": "model", "parts": [{"text": "ok"}]}}]},
        # No finish chunk! Just connection close.
    ]
    response = _FakeResponse(status_code=200, sse_lines=_sse_lines(chunks))
    client = _FakeAsyncClient(response)

    with patch("httpx.AsyncClient", return_value=client):
        events = [ev async for ev in stream_google(_input())]

    # Last event must be a stop event even with no finishReason
    assert events[-1].type == "stop"
    # We synthesise 'ok' since the stream started — caller sees the
    # text but no formal finish_reason from upstream.
    assert events[-1].finish_reason == "ok"
