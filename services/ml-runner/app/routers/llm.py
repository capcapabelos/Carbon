"""Foundation-models PR2.1 — streaming completions over SSE.

POST /llm/completions/stream
    Authorization: Bearer <kernel JWT minted by the Hub>
    Content-Type:  application/json
    body: { model, prompt | messages, system?, max_tokens?, temperature? }

Response is ``text/event-stream``. Event vocabulary the SDK consumes:

    event: start
    data: {"prompt_tokens": <n>, "upstream_message_id": "..."}

    event: token
    data: {"text": "<chunk>"}
    (repeated for every text delta)

    event: usage
    data: {"prompt_tokens": <n>, "completion_tokens": <n>,
           "cache_read_tokens": <n>, "cache_write_tokens": <n>,
           "cost_usd": <float>, "finish_reason": "<...>",
           "model": "<user-facing id>"}
    (single — terminal accounting; emitted just before the stream ends)

    event: error
    data: {"code": "<MLErrorCode-ish>", "message": "...",
           "details": {"upstream_kind": "..."}}
    (optional — only when something failed mid-stream)

The endpoint runs on Railway (NOT Vercel) so SSE survives long
completions. Auth, rate-limit, usage tracking all happen here — same
guarantees as the Vercel blocking endpoint.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import AsyncIterator
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse

from ..config import get_settings
from ..llm.anthropic import (
    AnthropicMessage,
    StreamCallInput as AnthropicStreamCallInput,
    StreamEvent,
    stream_anthropic,
)
from ..llm.openai_compatible import (
    StreamCallInput as OpenAIStreamCallInput,
    stream_openai_compatible,
)
from ..llm.google import (
    StreamCallInput as GoogleStreamCallInput,
    stream_google,
)
from ..llm.pricing import TokenUsage, compute_cost_usd
from ..llm.rate_limit import (
    RateLimitAllowed,
    RateLimitDenied,
    RateLimitInput,
    commit as rate_limit_commit,
    reserve as rate_limit_reserve,
)
from ..llm.registry import get_llm_model_entry
from ..llm.usage import UsageRow, insert_usage
from ..pg import AsyncPgClient
from ..sdk_auth import KernelClaims, require_kernel_jwt

logger = logging.getLogger(__name__)

router = APIRouter()


_DEFAULT_MAX_TOKENS = 4_096


# ──────────────────────────────────────────────────────────────────
# Request validation
# ──────────────────────────────────────────────────────────────────


def _bad_request(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail={"error": "INVALID_INPUT", "message": message})


def _parse_messages(raw: Any) -> list[AnthropicMessage]:
    """Same validator as the TS endpoint — non-empty array of
    {role: 'user'|'assistant', content: string}."""
    if not isinstance(raw, list) or not raw:
        raise _bad_request("messages must be a non-empty array")
    msgs: list[AnthropicMessage] = []
    for i, m in enumerate(raw):
        if not isinstance(m, dict):
            raise _bad_request(f"messages[{i}] must be an object")
        role = m.get("role")
        content = m.get("content")
        if role not in ("user", "assistant"):
            raise _bad_request(f'messages[{i}].role must be "user" or "assistant"')
        if not isinstance(content, str):
            raise _bad_request(f"messages[{i}].content must be a string")
        msgs.append(AnthropicMessage(role=role, content=content))
    return msgs


def _clamp_max_tokens(requested: int | None, ceiling: int) -> int:
    if requested is None:
        return min(_DEFAULT_MAX_TOKENS, ceiling)
    return min(max(1, int(requested)), ceiling)


# ──────────────────────────────────────────────────────────────────
# SSE event encoding
# ──────────────────────────────────────────────────────────────────


def _sse(event: str, data: dict[str, Any]) -> bytes:
    """Encode a single SSE event. Trailing blank line is the terminator
    per the spec; httpx (and the SDK's parser) won't emit the event
    without it."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n".encode("utf-8")


# ──────────────────────────────────────────────────────────────────
# Route
# ──────────────────────────────────────────────────────────────────


@router.post(
    "/llm/completions/stream",
    summary="Stream a completion from an LLM provider (SSE)",
)
async def post_stream(
    request: Request,
    claims: KernelClaims = Depends(require_kernel_jwt),
) -> StreamingResponse:
    """Validate, reserve, stream, commit, persist. The whole pipeline
    lives inside the SSE generator so a client disconnect mid-stream
    can roll back the reservation cleanly."""
    settings = get_settings()
    pg: AsyncPgClient | None = getattr(request.app.state, "pg", None)
    if pg is None:
        raise HTTPException(503, detail="postgres_pool_unavailable")
    redis = getattr(request.app.state, "llm_redis", None)
    if redis is None:
        raise HTTPException(503, detail="redis_unavailable")
    # Per-provider key check happens after we resolve the entry below.
    # (Pulling all keys upfront would force every deploy to set keys for
    # every provider even when only one is used.)

    body = await request.json()
    if not isinstance(body, dict):
        raise _bad_request("request body must be a JSON object")

    model_id = body.get("model")
    if not isinstance(model_id, str) or not model_id:
        raise _bad_request("model is required (string)")
    entry = get_llm_model_entry(model_id)
    if entry is None:
        raise HTTPException(404, detail={"error": "MODEL_NOT_FOUND", "message": f'unknown LLM model: "{model_id}"'})
    if entry.provider not in ("anthropic", "openai", "xai", "google"):
        # Future providers will land here when added. Failing explicit
        # beats a generic 500 from an unimplemented dispatch.
        raise _bad_request(f"provider {entry.provider} not yet implemented in streaming")

    # Resolve the provider-specific API key. None means the operator
    # didn't configure that provider on the server — bail before opening
    # the SSE response so the client sees a clean 503.
    provider_api_key = _api_key_for_provider(settings, entry.provider)
    if not provider_api_key:
        raise HTTPException(
            503,
            detail=f"{_env_var_for_provider(entry.provider)}_unset",
        )

    prompt = body.get("prompt")
    raw_messages = body.get("messages")
    system = body.get("system")
    if system is not None and not isinstance(system, str):
        raise _bad_request("system must be a string")
    max_tokens_req = body.get("max_tokens")
    if max_tokens_req is not None and not isinstance(max_tokens_req, (int, float)):
        raise _bad_request("max_tokens must be a number")
    temperature = body.get("temperature")
    if temperature is not None and (not isinstance(temperature, (int, float)) or not 0 <= temperature <= 2):
        raise _bad_request("temperature must be a number in [0, 2]")
    cache_system = body.get("cache_system", True)
    if not isinstance(cache_system, bool):
        raise _bad_request("cache_system must be a boolean")
    cache_context = body.get("cache_context")
    if cache_context is not None and not isinstance(cache_context, str):
        raise _bad_request("cache_context must be a string")

    if prompt is None and raw_messages is None:
        raise _bad_request("provide either `prompt` or `messages`")
    if prompt is not None and raw_messages is not None:
        raise _bad_request("specify prompt OR messages, not both")
    if prompt is not None and not isinstance(prompt, str):
        raise _bad_request("prompt must be a string")

    messages = (
        _parse_messages(raw_messages) if raw_messages is not None
        else [AnthropicMessage(role="user", content=prompt)]  # type: ignore[arg-type]
    )
    max_tokens = _clamp_max_tokens(
        int(max_tokens_req) if isinstance(max_tokens_req, (int, float)) else None,
        entry.max_output_tokens,
    )
    prompt_char_count = (
        sum(len(m.content) for m in messages)
        + (len(system) if system else 0)
        + (len(cache_context) if cache_context else 0)
    )

    # ── Reserve budget ────────────────────────────────────────
    reservation = await rate_limit_reserve(
        redis,
        RateLimitInput(
            user_id=claims.user_id,
            workspace_id=claims.workspace_id,
            max_output_tokens=max_tokens,
            prompt_char_count=prompt_char_count,
        ),
        per_user_daily=settings.ml_llm_per_user_daily_tokens,
        per_workspace_daily=settings.ml_llm_per_workspace_daily_tokens,
    )
    if isinstance(reservation, RateLimitDenied):
        await insert_usage(pg, UsageRow(
            workspace_id=claims.workspace_id,
            user_id=claims.user_id,
            model_id=entry.id,
            provider=entry.provider,
            prompt_tokens=0, completion_tokens=0,
            cache_read_tokens=0, cache_write_tokens=0,
            cost_usd=0.0,
            latency_ms=0,
            finish_reason=None,
            error_code=f"RATE_LIMITED_{reservation.reason}",
        ))
        return StreamingResponse(
            iter([_sse("error", {
                "code": "RATE_LIMITED",
                "message": (
                    "per-user daily token limit reached"
                    if reservation.reason == "USER_LIMIT"
                    else "workspace daily token limit reached"
                ),
                "details": {
                    "reason": reservation.reason,
                    "retry_after_seconds": reservation.retry_after_sec,
                },
            })]),
            media_type="text/event-stream",
            status_code=429,
            headers={"Retry-After": str(reservation.retry_after_sec)},
        )
    assert isinstance(reservation, RateLimitAllowed)

    # ── Build the SSE generator ──────────────────────────────
    started_at = time.monotonic()

    # Build the right adapter iterator once — the per-event loop below
    # is provider-neutral since both adapters yield the shared
    # StreamEvent shape. Cache fields are Anthropic-only knobs; the
    # OpenAI/xAI path doesn't take them (caching is implicit upstream).
    if entry.provider == "anthropic":
        stream_iter = stream_anthropic(AnthropicStreamCallInput(
            model=entry.provider_model_id,
            messages=messages,
            system=system,
            max_tokens=max_tokens,
            temperature=temperature,
            api_key=provider_api_key,
            cache_system=cache_system,
            cache_context=cache_context,
        ))
    elif entry.provider in ("openai", "xai"):
        stream_iter = stream_openai_compatible(OpenAIStreamCallInput(
            provider=entry.provider,  # type: ignore[arg-type]
            model=entry.provider_model_id,
            messages=messages,
            system=system,
            max_tokens=max_tokens,
            temperature=temperature,
            api_key=provider_api_key,
        ))
    else:  # google
        stream_iter = stream_google(GoogleStreamCallInput(
            model=entry.provider_model_id,
            messages=messages,
            system=system,
            max_tokens=max_tokens,
            temperature=temperature,
            api_key=provider_api_key,
        ))

    async def event_stream() -> AsyncIterator[bytes]:
        completion_text_parts: list[str] = []
        final_event: StreamEvent | None = None
        try:
            async for ev in stream_iter:
                if ev.type == "start":
                    yield _sse("start", {
                        "prompt_tokens": ev.prompt_tokens,
                        "upstream_message_id": ev.upstream_message_id,
                    })
                elif ev.type == "text_delta" and ev.text_delta is not None:
                    completion_text_parts.append(ev.text_delta)
                    yield _sse("token", {"text": ev.text_delta})
                elif ev.type == "stop":
                    final_event = ev
                elif ev.type == "error":
                    final_event = ev
                    yield _sse("error", {
                        "code": ev.error_kind or "UPSTREAM_ERROR",
                        "message": ev.error_message or "unknown",
                    })
                    return
        except asyncio.CancelledError:
            # Client disconnected mid-stream. Refund the reservation
            # (no tokens consumed beyond what we already saw — we lose
            # the in-flight ones, conservative). Re-raise so FastAPI
            # cleans up the response writer.
            actual = sum(len(p) // 4 for p in completion_text_parts)
            await rate_limit_commit(redis, reservation.reservation_key, actual)
            raise
        except Exception as exc:  # noqa: BLE001 — bound to upstream
            yield _sse("error", {
                "code": "UPSTREAM_ERROR",
                "message": str(exc)[:400],
            })
            await rate_limit_commit(redis, reservation.reservation_key, 0)
            return

        # Terminal usage event — guaranteed (we always synthesise a 'stop'
        # from the adapter even on empty streams).
        if final_event is None:
            final_event = StreamEvent(type="stop", finish_reason="empty")

        # If we hit an error after some streaming, we still want to
        # commit + persist what was actually charged.
        is_error = final_event.type == "error"
        cost = compute_cost_usd(
            entry.provider,
            entry.provider_model_id,
            TokenUsage(
                prompt_tokens=final_event.prompt_tokens,
                completion_tokens=final_event.completion_tokens,
                cache_read_tokens=final_event.cache_read_tokens,
                cache_write_tokens=final_event.cache_write_tokens,
            ),
        )
        actual_tokens = final_event.prompt_tokens + final_event.completion_tokens
        await rate_limit_commit(redis, reservation.reservation_key, actual_tokens)

        if not is_error:
            yield _sse("usage", {
                "model": entry.id,
                "prompt_tokens": final_event.prompt_tokens,
                "completion_tokens": final_event.completion_tokens,
                "cache_read_tokens": final_event.cache_read_tokens,
                "cache_write_tokens": final_event.cache_write_tokens,
                "cost_usd": cost,
                "finish_reason": final_event.finish_reason or "unknown",
            })

        await insert_usage(pg, UsageRow(
            workspace_id=claims.workspace_id,
            user_id=claims.user_id,
            model_id=entry.id,
            provider=entry.provider,
            prompt_tokens=final_event.prompt_tokens,
            completion_tokens=final_event.completion_tokens,
            cache_read_tokens=final_event.cache_read_tokens,
            cache_write_tokens=final_event.cache_write_tokens,
            cost_usd=cost,
            latency_ms=int((time.monotonic() - started_at) * 1000),
            finish_reason=final_event.finish_reason,
            error_code=final_event.error_kind if is_error else None,
        ))

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        status_code=status.HTTP_200_OK,
        # Disable any intermediate buffering — flush every event immediately
        # so the kernel sees tokens as they arrive.
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


# ──────────────────────────────────────────────────────────────────
# Per-provider env-key resolution
# ──────────────────────────────────────────────────────────────────


def _env_var_for_provider(provider: str) -> str:
    """Symbolic env var name shown in error messages. Centralised so
    adding a 4th provider is a one-line addition."""
    return {
        "anthropic": "ANTHROPIC_API_KEY",
        "openai":    "OPENAI_API_KEY",
        "xai":       "XAI_API_KEY",
        "google":    "GOOGLE_API_KEY",
    }.get(provider, f"{provider.upper()}_API_KEY")


def _api_key_for_provider(settings: Any, provider: str) -> str | None:
    """Pull the per-provider key from the Settings instance. Returns
    None when the env var isn't set so the caller can surface a clear
    503 instead of letting the upstream call fail with a 401."""
    import os
    # Anthropic key sits on the settings object (legacy from PR2.1);
    # OpenAI + xAI read from process env directly — adding them to
    # Settings is a follow-up bookkeeping change.
    if provider == "anthropic":
        return settings.anthropic_api_key
    return os.environ.get(_env_var_for_provider(provider))
