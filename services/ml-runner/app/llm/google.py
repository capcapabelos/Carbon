"""Streaming Google Gemini client.

Counterpart to anthropic.py / openai_compatible.py for Google's
generative-language API. Key wire-format quirks vs the others:

  - URL carries the streaming flag: ``:streamGenerateContent?alt=sse``
    (no ``stream: true`` in the body).
  - Auth as ``x-goog-api-key`` header (also accepts ``?key=`` query;
    header keeps logs cleaner).
  - Messages live in ``contents: [{role, parts: [{text}]}]``; system
    in top-level ``systemInstruction`` (NOT inside contents).
  - Role 'assistant' renames to 'model'.
  - No SSE event names — only ``data: {...}`` chunks. No ``[DONE]``
    terminator — the server closes the connection when finished.
  - Each chunk is a full ``GeminiResponseShape``: the latest chunk's
    ``usageMetadata`` is the running total; the final chunk has the
    complete count + finishReason.

The adapter normalises everything into the shared StreamEvent so the
SSE router doesn't care which provider answered.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote

import httpx

from .anthropic import AnthropicMessage, StreamEvent

logger = logging.getLogger(__name__)


_GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta"
_DEFAULT_STREAM_TIMEOUT_S = 600.0


# ──────────────────────────────────────────────────────────────────
# Wire types
# ──────────────────────────────────────────────────────────────────


@dataclass
class StreamCallInput:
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


async def stream_google(
    input: StreamCallInput,
) -> AsyncIterator[StreamEvent]:
    """Open an SSE stream against Gemini and yield normalised
    StreamEvents. Same error semantics as the other adapters —
    transport failures surface as terminal ``error`` events rather
    than raising."""
    body = _build_request_body(input)

    url = (
        f"{_GEMINI_BASE}/models/{quote(input.model, safe='')}"
        f":streamGenerateContent?alt=sse"
    )
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": input.api_key,
        "Accept": "text/event-stream",
    }

    timeout = httpx.Timeout(
        connect=10.0,
        read=input.timeout_s,
        write=10.0,
        pool=10.0,
    )

    prompt_tokens = 0
    completion_tokens = 0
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
                        continue
                    payload = line[len("data:"):].strip()
                    if not payload:
                        continue

                    try:
                        chunk = json.loads(payload)
                    except json.JSONDecodeError:
                        logger.warning("malformed Gemini SSE chunk: %r", payload[:200])
                        continue

                    # Emit `start` once we see the first chunk. Gemini
                    # doesn't carry an id field per chunk (only in
                    # request-level metadata sometimes), so the start
                    # event has no upstream id — that's fine, callers
                    # have the chunk-level data anyway.
                    if not started:
                        upstream_message_id = chunk.get("responseId") or upstream_message_id
                        started = True
                        yield StreamEvent(
                            type="start",
                            upstream_message_id=upstream_message_id,
                        )

                    # Each chunk carries candidates[].content.parts[].text.
                    # The streaming protocol sends incremental text per
                    # chunk; concatenated they form the full response.
                    candidates = chunk.get("candidates") or []
                    if candidates:
                        cand = candidates[0]
                        parts = (cand.get("content") or {}).get("parts") or []
                        for part in parts:
                            text = part.get("text")
                            if text:
                                yield StreamEvent(type="text_delta", text_delta=text)
                        # finishReason on the candidate signals the end.
                        # Gemini sometimes emits a chunk with both text
                        # AND finishReason — we extract finish in either
                        # order without breaking the text delta path.
                        if cand.get("finishReason"):
                            finish_reason = str(cand["finishReason"])

                    # usageMetadata is cumulative; the last chunk's
                    # values are the final counts.
                    usage = chunk.get("usageMetadata")
                    if isinstance(usage, dict):
                        prompt_tokens = int(usage.get("promptTokenCount", 0) or 0)
                        completion_tokens = int(usage.get("candidatesTokenCount", 0) or 0)
                        cached_tokens = int(usage.get("cachedContentTokenCount", 0) or 0)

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
        cache_write_tokens=0,
        upstream_message_id=upstream_message_id,
    )


# ──────────────────────────────────────────────────────────────────
# Request body builder + error mapper
# ──────────────────────────────────────────────────────────────────


def _build_request_body(input: StreamCallInput) -> dict[str, Any]:
    """Translate our generic shape to Gemini's contents/parts/role.
    Mirrors lib/ml/llm/google.ts::buildRequestBody."""
    contents: list[dict[str, Any]] = []
    for m in input.messages:
        if not m.content:
            continue
        role = "model" if m.role == "assistant" else "user"
        contents.append({
            "role": role,
            "parts": [{"text": m.content}],
        })

    generation_config: dict[str, Any] = {"maxOutputTokens": input.max_tokens}
    if input.temperature is not None:
        generation_config["temperature"] = input.temperature

    body: dict[str, Any] = {
        "contents": contents,
        "generationConfig": generation_config,
    }
    if input.system:
        body["systemInstruction"] = {"parts": [{"text": input.system}]}
    return body


def _error_event_from_non_2xx(status: int, body_bytes: bytes) -> StreamEvent:
    body = body_bytes.decode("utf-8", errors="replace")
    message = body[:400]
    upstream_status: str | None = None
    try:
        parsed = json.loads(body)
        if isinstance(parsed, dict):
            err = parsed.get("error")
            if isinstance(err, dict):
                if isinstance(err.get("message"), str):
                    message = err["message"]
                if isinstance(err.get("status"), str):
                    upstream_status = err["status"]
    except json.JSONDecodeError:
        pass

    if status == 400:
        # Safety/recitation rejections come through as 400 + a body
        # mentioning blocked content; distinguish from generic invalid
        # input so the SDK can surface a useful error.
        if upstream_status == "INVALID_ARGUMENT" and any(
            kw in message.lower() for kw in ("safety", "recit", "blocked")
        ):
            return StreamEvent(type="error", error_kind="BLOCKED", error_message=message)
        return StreamEvent(type="error", error_kind="INVALID_REQUEST", error_message=message)

    kind_by_status = {
        401: "AUTH_FAILED",
        403: "FORBIDDEN",
        429: "RATE_LIMITED",
    }
    kind = kind_by_status.get(status, "UPSTREAM_ERROR" if status >= 500 else "INVALID_REQUEST")
    return StreamEvent(type="error", error_kind=kind, error_message=message)
