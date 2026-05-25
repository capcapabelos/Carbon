"""Streaming Anthropic Messages API client.

Counterpart to lib/ml/llm/anthropic.ts but built for streaming. Opens
an httpx async stream against /v1/messages with ``stream: true`` and
yields parsed event objects to the caller (the SSE router).

Anthropic's SSE event vocabulary (the parts we care about today):

  - ``message_start``           — preamble; carries the message id +
                                   input token count
  - ``content_block_start``     — a new content block opens (text,
                                   tool_use, ...). We only render text.
  - ``content_block_delta``     — delta.text carries the next token
                                   chunk. Concatenate to assemble the
                                   full response.
  - ``content_block_stop``      — end of the current block
  - ``message_delta``           — carries the stop_reason +
                                   incremental output_tokens
  - ``message_stop``            — terminal; final usage available on
                                   the message_delta that preceded it
  - ``ping`` / ``error``        — control events; error means abort

The adapter normalises these into a flat :class:`StreamEvent` so the
router doesn't need to parse Anthropic's specific shape — provider
switching becomes a matter of swapping this module.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any, Literal

import httpx

logger = logging.getLogger(__name__)


_ANTHROPIC_URL = "https://api.anthropic.com/v1/messages"
_ANTHROPIC_VERSION = "2023-06-01"

# Default per-stream budget. Long enough for a 32K-token Opus stream
# on a slow day, short enough that a hung upstream gives a clean error
# instead of holding the connection forever.
_DEFAULT_STREAM_TIMEOUT_S = 600.0

# Min cacheable block size — Anthropic Opus 4.7 enforces 2048 tokens.
# ~4 chars/token in English → 8192 chars as the safe lower bound.
# Below this we skip the cache_control marker silently (Anthropic
# errors otherwise; we'd rather skip caching than fail the request).
_MIN_CACHE_CHARS = 8192


# ──────────────────────────────────────────────────────────────────
# Wire types
# ──────────────────────────────────────────────────────────────────


@dataclass
class AnthropicMessage:
    role: Literal["user", "assistant"]
    content: str


@dataclass
class StreamCallInput:
    model: str
    messages: list[AnthropicMessage]
    system: str | None
    max_tokens: int
    temperature: float | None
    api_key: str
    # Cache controls — defaults match the TS endpoint:
    #   cache_system=True  → on by default (Node-managed eats the bill,
    #                         caching is a clear net win)
    #   cache_context=None → opt-in extra cacheable block
    # Silent no-op when content is below _MIN_CACHE_CHARS.
    cache_system: bool = True
    cache_context: str | None = None
    timeout_s: float = _DEFAULT_STREAM_TIMEOUT_S


# Provider-agnostic event surface. The SSE router emits these
# directly to the kernel (after JSON-serialising each one).
StreamEventType = Literal[
    "start",         # preamble — carries input_tokens estimate
    "text_delta",    # incremental text chunk
    "stop",          # terminal — carries final usage + finish_reason
    "error",         # upstream signalled an error
]


@dataclass
class StreamEvent:
    type: StreamEventType
    # For text_delta: the next chunk of text to append.
    text_delta: str | None = None
    # For stop: terminal accounting.
    finish_reason: str | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    # For error: human-readable detail.
    error_message: str | None = None
    error_kind: str | None = None
    upstream_message_id: str | None = None


# ──────────────────────────────────────────────────────────────────
# Public API
# ──────────────────────────────────────────────────────────────────


async def stream_anthropic(
    input: StreamCallInput,
) -> AsyncIterator[StreamEvent]:
    """Open an SSE stream against Anthropic and yield normalised events.

    Caller is responsible for re-emitting to its own SSE clients.
    Errors surface as a final ``StreamEvent(type='error', ...)`` —
    the iterator does NOT raise post-yield, so the route handler can
    always flush a clean terminal event to the kernel.
    """
    body: dict[str, Any] = {
        "model": input.model,
        "messages": [
            {"role": m.role, "content": m.content} for m in input.messages
        ],
        "max_tokens": input.max_tokens,
        "stream": True,
    }
    # Build the `system` value — string when no caching applies, list
    # of content blocks (with cache_control breakpoints) when it does.
    # Mirrors lib/ml/llm/anthropic.ts::buildSystemBlocks.
    system_value = _build_system(input)
    if system_value is not None:
        body["system"] = system_value
    if input.temperature is not None:
        body["temperature"] = input.temperature

    # Accumulators populated from message_start + message_delta events.
    # Anthropic reports input_tokens on the first event and the running
    # output_tokens on every message_delta; we keep both up to date so
    # the final 'stop' event has the correct counts even if Anthropic
    # never sent a definitive total.
    input_tokens = 0
    output_tokens = 0
    cache_read = 0
    cache_write = 0
    finish_reason: str | None = None
    upstream_message_id: str | None = None
    started = False

    headers = {
        "Content-Type": "application/json",
        "x-api-key": input.api_key,
        "anthropic-version": _ANTHROPIC_VERSION,
        "accept": "text/event-stream",
    }

    timeout = httpx.Timeout(
        connect=10.0,
        read=input.timeout_s,
        write=10.0,
        pool=10.0,
    )

    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            async with client.stream(
                "POST",
                _ANTHROPIC_URL,
                headers=headers,
                json=body,
            ) as response:
                if response.status_code != 200:
                    # Read the error body before yielding — Anthropic
                    # sends a non-stream JSON body on non-2xx.
                    err_bytes = await response.aread()
                    yield _error_event_from_non_2xx(response.status_code, err_bytes)
                    return

                async for event_name, event_data in _iter_sse(response):
                    if event_name == "message_start":
                        msg = event_data.get("message", {})
                        upstream_message_id = msg.get("id")
                        usage = msg.get("usage") or {}
                        input_tokens   = int(usage.get("input_tokens", 0) or 0)
                        cache_read     = int(usage.get("cache_read_input_tokens", 0) or 0)
                        cache_write    = int(usage.get("cache_creation_input_tokens", 0) or 0)
                        started = True
                        yield StreamEvent(
                            type="start",
                            prompt_tokens=input_tokens,
                            cache_read_tokens=cache_read,
                            cache_write_tokens=cache_write,
                            upstream_message_id=upstream_message_id,
                        )
                    elif event_name == "content_block_delta":
                        delta = event_data.get("delta") or {}
                        if delta.get("type") == "text_delta":
                            text = delta.get("text") or ""
                            if text:
                                yield StreamEvent(type="text_delta", text_delta=text)
                    elif event_name == "message_delta":
                        delta = event_data.get("delta") or {}
                        if "stop_reason" in delta and delta["stop_reason"]:
                            finish_reason = str(delta["stop_reason"])
                        usage = event_data.get("usage") or {}
                        if "output_tokens" in usage:
                            output_tokens = int(usage["output_tokens"] or 0)
                    elif event_name == "message_stop":
                        # Final accounting flushed below in the success path.
                        pass
                    elif event_name == "error":
                        err = event_data.get("error") or {}
                        yield StreamEvent(
                            type="error",
                            error_kind=str(err.get("type", "upstream_error")),
                            error_message=str(err.get("message", "unknown")),
                        )
                        return
                    # ping / unknown events: ignore silently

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

    # Successful end-of-stream — emit the terminal event with full
    # accounting. If we never saw a message_start, the response was
    # empty (unusual but possible on certain error paths) — emit a
    # 'stop' with zeros rather than nothing, so the caller can drain.
    yield StreamEvent(
        type="stop",
        finish_reason=finish_reason or ("ok" if started else "empty"),
        prompt_tokens=input_tokens,
        completion_tokens=output_tokens,
        cache_read_tokens=cache_read,
        cache_write_tokens=cache_write,
        upstream_message_id=upstream_message_id,
    )


# ──────────────────────────────────────────────────────────────────
# Cache-aware system block construction
# ──────────────────────────────────────────────────────────────────


def _build_system(
    input: StreamCallInput,
) -> str | list[dict[str, Any]] | None:
    """Return the `system` field for the Anthropic request body.

    Three shapes:
      None  — no system + no cache_context → omit the field entirely
      str   — system only, no caching (legacy shape)
      list  — content blocks with cache_control breakpoints

    Mirrors lib/ml/llm/anthropic.ts::buildSystemBlocks. Both sides
    must produce identical wire shape for the same input.
    """
    has_system = input.system is not None and len(input.system) > 0
    has_context = input.cache_context is not None and len(input.cache_context) > 0

    if not has_system and not has_context:
        return None

    # Decide whether caching actually applies. Anthropic errors when a
    # cache_control marker sits on a block below the min token size,
    # so gate by char count as a defensive proxy.
    cache_system_active = (
        input.cache_system
        and has_system
        and len(input.system) >= _MIN_CACHE_CHARS  # type: ignore[arg-type]
    )
    cache_context_active = (
        has_context
        and len(input.cache_context) >= _MIN_CACHE_CHARS  # type: ignore[arg-type]
    )

    # Fast path: system-only without caching → keep the string shape so
    # the wire payload doesn't churn for non-caching callers.
    if has_system and not has_context and not cache_system_active:
        return input.system

    blocks: list[dict[str, Any]] = []
    if has_system:
        block: dict[str, Any] = {"type": "text", "text": input.system}
        if cache_system_active:
            block["cache_control"] = {"type": "ephemeral"}
        blocks.append(block)
    if has_context:
        block = {"type": "text", "text": input.cache_context}
        if cache_context_active:
            block["cache_control"] = {"type": "ephemeral"}
        blocks.append(block)
    return blocks


# ──────────────────────────────────────────────────────────────────
# SSE parsing
# ──────────────────────────────────────────────────────────────────


async def _iter_sse(
    response: httpx.Response,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Parse Anthropic's SSE wire format.

    Each event is two lines:
        event: <event_name>\\n
        data: <json>\\n
        \\n  (blank line terminator)
    """
    event_name: str | None = None
    data_buf: list[str] = []
    async for line_bytes in response.aiter_lines():
        line = line_bytes  # httpx already decodes
        if not line:
            # End of an event — emit if we have both name + data.
            if event_name is not None and data_buf:
                raw = "".join(data_buf)
                try:
                    parsed = json.loads(raw)
                except json.JSONDecodeError:
                    logger.warning("malformed SSE data line: %r", raw[:200])
                    parsed = {}
                yield event_name, parsed
            event_name = None
            data_buf = []
            continue
        if line.startswith(":"):
            # SSE comment line — ignore.
            continue
        if line.startswith("event:"):
            event_name = line[len("event:"):].strip()
        elif line.startswith("data:"):
            data_buf.append(line[len("data:"):].lstrip())


def _error_event_from_non_2xx(status: int, body_bytes: bytes) -> StreamEvent:
    """Map a non-2xx response (no stream opened) to an error event."""
    body = body_bytes.decode("utf-8", errors="replace")
    message = body[:400]
    try:
        parsed = json.loads(body)
        if isinstance(parsed, dict) and isinstance(parsed.get("error"), dict):
            message = parsed["error"].get("message") or message
    except json.JSONDecodeError:
        pass
    kind_by_status = {
        400: "INVALID_REQUEST",
        401: "AUTH_FAILED",
        403: "FORBIDDEN",
        429: "RATE_LIMITED",
        529: "OVERLOAD",
    }
    kind = kind_by_status.get(status, "UPSTREAM_ERROR" if status >= 500 else "INVALID_REQUEST")
    return StreamEvent(type="error", error_kind=kind, error_message=message)
