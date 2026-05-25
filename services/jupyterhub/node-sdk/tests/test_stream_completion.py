"""Tests for GenericCompletionLanguageModel.stream_completion.

Covers:
  - Happy path: start → tokens → usage; iterator yields tokens + final usage
  - Error path: server emits 'error' event mid-stream → iterator yields error chunk
  - Rate-limit (429): server returns 429 with error SSE body
  - HTTP error (non-2xx, no SSE): returns UPSTREAM_ERROR chunk
  - SDK env var preflight (NODE_RUNNER_BASE missing)
  - Request serialisation (prompt, messages, system, temperature)

httpx is mocked at the Client / stream layer so no network or auth
state is required.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from unittest.mock import MagicMock, patch

import pytest

from node.completions import (
    ChatMessage,
    CompletionChunk,
    GenericCompletionRequest,
)
from node.models import GenericCompletionLanguageModel


# ──────────────────────────────────────────────────────────────────
# Fake httpx
# ──────────────────────────────────────────────────────────────────


class _FakeStreamResponse:
    """Mimics the surface of httpx.Response in a stream context."""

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

    def iter_lines(self) -> Iterator[str]:
        yield from self._lines

    def read(self) -> bytes:
        return self._body


class _FakeStreamCM:
    """Context-manager for client.stream()."""

    def __init__(self, response: _FakeStreamResponse) -> None:
        self._response = response

    def __enter__(self) -> _FakeStreamResponse:
        return self._response

    def __exit__(self, *exc: Any) -> None:
        pass


class _FakeHttpxClient:
    """Mimics httpx.Client('s stream() entry point.

    The SDK uses ``with httpx.Client(...) as client: client.stream(...)``.
    This fake captures every call so tests can assert on URL, headers,
    body, etc.
    """

    def __init__(self, response: _FakeStreamResponse) -> None:
        self.response = response
        self.calls: list[tuple[str, str, dict[str, Any]]] = []

    def __enter__(self) -> "_FakeHttpxClient":
        return self

    def __exit__(self, *exc: Any) -> None:
        pass

    def stream(self, method: str, url: str, **kwargs: Any) -> _FakeStreamCM:
        self.calls.append((method, url, kwargs))
        return _FakeStreamCM(self.response)


@contextmanager
def _mock_httpx(response: _FakeStreamResponse):
    """Patch httpx.Client + httpx.Timeout inside the SDK module."""
    fake_client = _FakeHttpxClient(response)
    with patch("httpx.Client", return_value=fake_client):
        with patch("httpx.Timeout", MagicMock()):
            yield fake_client


# ──────────────────────────────────────────────────────────────────
# Env preflight
# ──────────────────────────────────────────────────────────────────


def _set_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("NODE_RUNNER_BASE", "https://runner.example.com")
    monkeypatch.setenv("NODE_API_TOKEN", "kernel-jwt-test")


class TestEnvPreflight:
    def test_missing_runner_base_raises(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.delenv("NODE_RUNNER_BASE", raising=False)
        monkeypatch.setenv("NODE_API_TOKEN", "x")
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with pytest.raises(Exception) as exc_info:
            list(m.stream_completion(GenericCompletionRequest(prompt="hi")))
        assert "NODE_RUNNER_BASE" in str(exc_info.value)

    def test_missing_api_token_raises(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setenv("NODE_RUNNER_BASE", "https://runner.example.com")
        monkeypatch.delenv("NODE_API_TOKEN", raising=False)
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with pytest.raises(Exception) as exc_info:
            list(m.stream_completion(GenericCompletionRequest(prompt="hi")))
        assert "NODE_API_TOKEN" in str(exc_info.value)


# ──────────────────────────────────────────────────────────────────
# Happy path
# ──────────────────────────────────────────────────────────────────


def _sse_lines_for(events: list[tuple[str, dict[str, Any]]]) -> list[str]:
    """Build the line-by-line SSE wire format httpx's iter_lines emits.

    Real httpx strips the trailing \\n on each line and emits an empty
    string for the blank-line terminator between events.
    """
    import json
    out: list[str] = []
    for event_name, data in events:
        out.append(f"event: {event_name}")
        out.append(f"data: {json.dumps(data)}")
        out.append("")  # blank line — terminator
    return out


class TestStreamHappyPath:
    def test_yields_tokens_and_final_usage(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _set_env(monkeypatch)
        sse = _sse_lines_for([
            ("start", {"prompt_tokens": 12, "upstream_message_id": "msg_x"}),
            ("token", {"text": "Because "}),
            ("token", {"text": "of "}),
            ("token", {"text": "Rayleigh"}),
            ("usage", {
                "model": "AnthropicClaude_Opus_4_7",
                "prompt_tokens": 12, "completion_tokens": 3,
                "cache_read_tokens": 0, "cache_write_tokens": 0,
                "cost_usd": 0.0015,
                "finish_reason": "end_turn",
            }),
        ])
        response = _FakeStreamResponse(status_code=200, sse_lines=sse)

        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with _mock_httpx(response):
            chunks = list(m.stream_completion(
                GenericCompletionRequest(prompt="why is the sky blue?"),
            ))

        # 3 token chunks + 1 usage chunk. The 'start' event is dropped.
        text_chunks = [c for c in chunks if c.text_delta is not None]
        usage_chunks = [c for c in chunks if c.usage is not None]
        assert len(text_chunks) == 3
        assert "".join(c.text_delta for c in text_chunks) == "Because of Rayleigh"
        assert len(usage_chunks) == 1
        final = usage_chunks[0]
        assert final.finish_reason == "end_turn"
        assert final.model == "AnthropicClaude_Opus_4_7"
        assert final.usage is not None
        assert final.usage.prompt_tokens == 12
        assert final.usage.completion_tokens == 3
        assert final.usage.cost_usd == pytest.approx(0.0015)

    def test_request_shape_serialised_correctly(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _set_env(monkeypatch)
        sse = _sse_lines_for([
            ("usage", {
                "prompt_tokens": 1, "completion_tokens": 1,
                "cost_usd": 0.0, "finish_reason": "end_turn",
            }),
        ])
        response = _FakeStreamResponse(status_code=200, sse_lines=sse)

        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with _mock_httpx(response) as client:
            list(m.stream_completion(GenericCompletionRequest(
                messages=[
                    ChatMessage("user", "what is 2+2?"),
                    ChatMessage("assistant", "4"),
                    ChatMessage("user", "and 3+3?"),
                ],
                system="be terse",
                temperature=0.3,
            )))

        method, url, kwargs = client.calls[0]
        assert method == "POST"
        assert url == "https://runner.example.com/llm/completions/stream"
        body = kwargs["json"]
        assert body["model"] == "AnthropicClaude_Opus_4_7"
        assert body["system"] == "be terse"
        assert body["temperature"] == 0.3
        assert body["messages"] == [
            {"role": "user", "content": "what is 2+2?"},
            {"role": "assistant", "content": "4"},
            {"role": "user", "content": "and 3+3?"},
        ]
        # Authorization carried the kernel JWT
        assert kwargs["headers"]["Authorization"] == "Bearer kernel-jwt-test"
        assert kwargs["headers"]["Accept"] == "text/event-stream"


# ──────────────────────────────────────────────────────────────────
# Error paths
# ──────────────────────────────────────────────────────────────────


class TestStreamErrors:
    def test_upstream_error_event_surfaces_as_error_chunk(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _set_env(monkeypatch)
        sse = _sse_lines_for([
            ("start", {"prompt_tokens": 5}),
            ("token", {"text": "Part"}),
            ("error", {"code": "OVERLOAD", "message": "upstream is busy"}),
        ])
        response = _FakeStreamResponse(status_code=200, sse_lines=sse)

        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with _mock_httpx(response):
            chunks = list(m.stream_completion(GenericCompletionRequest(prompt="hi")))

        error_chunks = [c for c in chunks if c.error_code]
        assert len(error_chunks) == 1
        assert error_chunks[0].error_code == "OVERLOAD"
        assert error_chunks[0].error_message == "upstream is busy"
        # We got 1 token before the error — should still be yielded
        text = [c for c in chunks if c.text_delta]
        assert len(text) == 1
        assert text[0].text_delta == "Part"

    def test_rate_limit_429_response_surfaces_as_error_chunk(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _set_env(monkeypatch)
        # 429 response body still uses SSE format (per the router impl)
        sse = _sse_lines_for([
            ("error", {
                "code": "RATE_LIMITED",
                "message": "per-user daily token limit reached",
                "details": {"reason": "USER_LIMIT", "retry_after_seconds": 3600},
            }),
        ])
        response = _FakeStreamResponse(status_code=429, sse_lines=sse)

        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with _mock_httpx(response):
            chunks = list(m.stream_completion(GenericCompletionRequest(prompt="hi")))

        error_chunks = [c for c in chunks if c.error_code]
        assert len(error_chunks) == 1
        assert error_chunks[0].error_code == "RATE_LIMITED"
        assert "limit reached" in error_chunks[0].error_message

    def test_non_2xx_non_sse_returns_upstream_error_chunk(
        self, monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _set_env(monkeypatch)
        # 502 with plain text body — the response.read() path
        response = _FakeStreamResponse(
            status_code=502, body_bytes=b"bad gateway",
        )
        m = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
        with _mock_httpx(response):
            chunks = list(m.stream_completion(GenericCompletionRequest(prompt="hi")))

        assert len(chunks) == 1
        assert chunks[0].error_code == "UPSTREAM_ERROR"
        assert "HTTP 502" in chunks[0].error_message
        assert "bad gateway" in chunks[0].error_message
