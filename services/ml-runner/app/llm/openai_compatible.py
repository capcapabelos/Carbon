"""Streaming OpenAI-compatible client (OpenAI + xAI Grok).

Counterpart to anthropic.py for the OpenAI-shaped chat completions
API. xAI deliberately mirrors OpenAI's wire format so a single adapter
covers both with a baseURL parameter.

OpenAI's SSE stream is shaped quite differently from Anthropic's:

  Anthropic:
    event: message_start
    data: {"message": {"id": "...", "usage": {...}}}
    event: content_block_delta
    data: {"delta": {"type": "text_delta", "text": "..."}}
    event: message_stop
    data: {}

  OpenAI:
    data: {"id": "...", "choices": [{"delta": {"content": "..."}}], ...}
    data: {"id": "...", "choices": [{"delta": {"content": " more"}}], ...}
    data: {"choices": [{"finish_reason": "stop"}], "usage": {...}}
    data: [DONE]

Key differences:
  - No `event:` lines — only `data:`
  - Terminator is `data: [DONE]` (sentinel, not JSON)
  - Token deltas land at `choices[0].delta.content`
  - Usage requires `stream_options: {include_usage: true}` and arrives
    on the final chunk (after `finish_reason`, before `[DONE]`)
  - finish_reason uses 'stop' / 'length' / 'tool_calls' (preserved as-is)

The adapter normalises both shapes to the same StreamEvent type as
anthropic.py so the router doesn't care which provider answered.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Literal

import httpx

# Reuse the StreamEvent shape — provider-neutral, defined in anthropic.py
# (will move to a shared module when we hit 3+ providers).
from .anthropic import AnthropicMessage, StreamEvent

logger = logging.getLogger(__name__)


OpenAICompatibleProvider = Literal["openai", "xai"]


_BASE_URL_BY_PROVIDER: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "xai":    "https://api.x.ai/v1",
}


_DEFAULT_STREAM_TIMEOUT_S = 600.0


# ──────────────────────────────────────────────────────────────────
# Wire types
# ──────────────────────────────────────────────────────────────────


@dataclass
class StreamCallInput:
    provider: OpenAICompatibleProvider
    model: str
    messages: list[AnthropicMessage]
    system: str | None
    max_tokens: int
    temperature: float | None
    api_key: str
    timeout_s: float = _DEFAULT_STREAM_TIMEOUT_S


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


async def stream_openai_compatible(
    input: StreamCallInput,
) -> AsyncIterator[StreamEvent]:
    """Open an SSE stream against OpenAI's /v1/chat/completions (or any
    wire-compatible upstream) and yield normalised StreamEvents.

    Same error semantics as ``stream_anthropic`` — transport failures
    surface as terminal ``error`` events rather than raising, so the
    SSE router can always flush a clean final event to the kernel.
    """
    # Build OpenAI message list — system lives at index 0 with role=system
    # rather than on a top-level field.
    messages: list[dict[str, Any]] = []
    if input.system:
        messages.append({"role": "system", "content": input.system})
    for m in input.messages:
        messages.append({"role": m.role, "content": m.content})

    body: dict[str, Any] = {
        "model": input.model,
        "messages": messages,
        "max_tokens": input.max_tokens,
        "stream": True,
        # Without this, the final chunk has no usage block and we'd lose
        # token accounting — accept the slight extra latency to get usage.
        "stream_options": {"include_usage": True},
    }
    if input.temperature is not None:
        body["temperature"] = input.temperature

    url = f"{_BASE_URL_BY_PROVIDER[input.provider]}/chat/completions"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {input.api_key}",
        "Accept": "text/event-stream",
    }

    timeout = httpx.Timeout(
        connect=10.0,
        read=input.timeout_s,
        write=10.0,
        pool=10.0,
    )

    completion_tokens = 0
    prompt_tokens = 0
    cached_tokens = 0
    finish_reason: str | None = None
    upstream_message_id: str | None = None
    started = False

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream("POST", url, headers=headers, json=body) as response:
                if response.status_code != 200:
                    err_bytes = await response.aread()
                    yield _error_event_from_non_2xx(response.status_code, err_bytes)
                    return

                async for raw_line in response.aiter_lines():
                    line = raw_line.strip()
                    if not line:
                        continue
                    if not line.startswith("data:"):
                        # Ignore the rare `event:` line OpenAI emits in
                        # some streaming flavours.
                        continue
                    payload = line[len("data:"):].strip()
                    if payload == "[DONE]":
                        break

                    try:
                        chunk = json.loads(payload)
                    except json.JSONDecodeError:
                        logger.warning("malformed SSE chunk: %r", payload[:200])
                        continue

                    # First chunk carries id + first delta — emit `start`
                    # for parity with Anthropic's flow.
                    if not started:
                        upstream_message_id = chunk.get("id") or upstream_message_id
                        started = True
                        yield StreamEvent(
                            type="start",
                            upstream_message_id=upstream_message_id,
                        )

                    # Token delta. choices[0].delta.content is the next
                    # chunk; None or empty means a control event (role
                    # announcement on the first chunk, or finish-only on
                    # the second-to-last). Skip both silently.
                    choices = chunk.get("choices") or []
                    if choices:
                        delta = (choices[0].get("delta") or {})
                        text = delta.get("content")
                        if text:
                            yield StreamEvent(type="text_delta", text_delta=text)
                        if choices[0].get("finish_reason"):
                            finish_reason = str(choices[0]["finish_reason"])

                    # Usage block arrives on the penultimate chunk.
                    usage = chunk.get("usage")
                    if isinstance(usage, dict):
                        prompt_tokens = int(usage.get("prompt_tokens", 0) or 0)
                        completion_tokens = int(usage.get("completion_tokens", 0) or 0)
                        details = usage.get("prompt_tokens_details") or {}
                        cached_tokens = int(details.get("cached_tokens", 0) or 0)

    except httpx.TimeoutException as exc:
        yield StreamEvent(
            type="error",
            error_kind="TIMEOUT",
            error_message=f"upstream stream timed out: {exc}",
        )
        return
    except httpx.HTTPError as exc:
        yield StreamEvent(
            type="error",
            error_kind="NETWORK",
            error_message=f"upstream network error: {exc}",
        )
        return

    yield StreamEvent(
        type="stop",
        finish_reason=finish_reason or ("ok" if started else "empty"),
        prompt_tokens=prompt_tokens,
        completion_tokens=completion_tokens,
        cache_read_tokens=cached_tokens,
        cache_write_tokens=0,  # OpenAI doesn't report a write tier
        upstream_message_id=upstream_message_id,
    )


# ──────────────────────────────────────────────────────────────────
# Error helpers
# ──────────────────────────────────────────────────────────────────


def _error_event_from_non_2xx(status: int, body_bytes: bytes) -> StreamEvent:
    body = body_bytes.decode("utf-8", errors="replace")
    message = body[:400]
    try:
        parsed = json.loads(body)
        if isinstance(parsed, dict):
            err = parsed.get("error")
            if isinstance(err, dict) and isinstance(err.get("message"), str):
                message = err["message"]
    except json.JSONDecodeError:
        pass
    kind_by_status = {
        400: "INVALID_REQUEST",
        401: "AUTH_FAILED",
        403: "FORBIDDEN",
        429: "RATE_LIMITED",
    }
    kind = kind_by_status.get(status, "UPSTREAM_ERROR" if status >= 500 else "INVALID_REQUEST")
    return StreamEvent(type="error", error_kind=kind, error_message=message)
