"""LLM model handles (Foundation-models PR1).

Public surface:

    from node.completions import GenericCompletionRequest
    from node.models import GenericCompletionLanguageModel

    model = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
    response = model.create_completion(
        GenericCompletionRequest(prompt="why is the sky blue?")
    )
    print(response.text)

The class is intentionally thin — ``.get(id)`` returns a handle, and
``.create_completion(request)`` posts to the Node API. There's no
client-side caching, no retries (the server-side rate limiter handles
backoff signals via HTTP 429 + Retry-After), no provider switching.
Keep this layer boring so future per-provider behaviour can live in
the server adapter, not here.

Errors translate to the typed exception classes in ``node._ml.errors``
(``DeployFailedError``, ``RunnerUnavailableError``, etc.) via the
shared ``_ml.http.request`` machinery.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from dataclasses import asdict
from typing import Any

from node._ml.http import request
from node.completions import (
    ChatMessage,
    CompletionChunk,
    CompletionUsage,
    GenericCompletionRequest,
    GenericCompletionResponse,
)


class GenericCompletionLanguageModel:
    """Handle to a registered LLM in the Node catalogue.

    Instances are created via :meth:`get` — direct construction isn't
    supported because we want a single place to validate the model id
    against what the server actually exposes. (Today we trust the
    server to reject unknown ids; tomorrow we may pre-validate against
    a local mirror of the registry.)
    """

    __slots__ = ("_id",)

    def __init__(self, model_id: str) -> None:
        self._id = model_id

    # ── Factory ───────────────────────────────────────────────

    @classmethod
    def get(cls, model_id: str) -> "GenericCompletionLanguageModel":
        """Resolve a model id to a callable handle.

        Args:
            model_id: User-facing id from the Node-provided models
                catalogue (e.g. ``"AnthropicClaude_Opus_4_7"``). The
                same string shown in the picker card.

        Returns:
            A :class:`GenericCompletionLanguageModel` ready for
            ``.create_completion(...)`` calls. No network round-trip
            here — validation happens lazily on the first completion.
        """
        if not isinstance(model_id, str) or not model_id:
            raise ValueError("model_id must be a non-empty string")
        return cls(model_id)

    # ── Inference ─────────────────────────────────────────────

    def stream_completion(
        self,
        completion_request: GenericCompletionRequest,
    ) -> Iterator[CompletionChunk]:
        """Stream a completion token-by-token from the ml-runner SSE
        endpoint. Yields :class:`CompletionChunk` objects:

          - Many text chunks (``text_delta`` set, everything else None)
          - One final chunk with ``finish_reason`` + ``usage`` set
          - On upstream error: one error chunk with ``error_code`` +
            ``error_message`` set, then the iterator ends

        The iterator does NOT raise on upstream errors — callers can
        drain remaining chunks (typically none after an error) and
        decide whether to retry. Network failures (DNS, connection
        refused, etc.) DO raise as ``NodeNetworkError`` since they're
        not protocol-level events.

        Args:
            completion_request: Same request shape as
                :meth:`create_completion`.

        Yields:
            :class:`CompletionChunk` instances in order.

        Example:
            >>> model = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
            >>> for chunk in model.stream_completion(
            ...     GenericCompletionRequest(prompt="explain rayleigh scattering")
            ... ):
            ...     if chunk.text_delta:
            ...         print(chunk.text_delta, end="", flush=True)
            ...     if chunk.usage:
            ...         print(f"\\nCost: ${chunk.usage.cost_usd}")
        """
        yield from _stream_completion_impl(self._id, completion_request)

    def create_completion(
        self,
        completion_request: GenericCompletionRequest,
    ) -> GenericCompletionResponse:
        """Block until the model returns a full completion.

        The request is dispatched to ``/api/sdk/v1/ml/llm/completions``;
        the server-side endpoint resolves the provider, applies rate
        limiting, calls the upstream API, and persists usage. Errors
        bubble up as typed exceptions — see ``node._ml.errors``.

        Args:
            completion_request: Provider-neutral request shape. The
                server normalises this to the upstream's wire format.

        Returns:
            :class:`GenericCompletionResponse` carrying the text, finish
            reason, model id, and token/cost accounting.

        Raises:
            InvalidInputError: ``completion_request`` was rejected by
                the server validator (bad role, empty content, etc.).
            ModelNotFoundError: the server doesn't recognise this id.
            RunnerUnavailableError: upstream provider is down /
                rate-limiting us / config issue on the server side.
        """
        body = _serialise_request(self._id, completion_request)
        resp: dict[str, Any] = request(
            "POST",
            "/api/sdk/v1/ml/llm/completions",
            json=body,
            # Completions are NOT idempotent — retrying with the same
            # Idempotency-Key would still produce a different response
            # (unless temperature=0 + same prompt). Keep idempotent=False
            # so the SDK's de-dup layer doesn't accidentally cache.
            idempotent=False,
        )
        return _parse_response(resp)


# ──────────────────────────────────────────────────────────────────
# Serialisation helpers (kept module-private — no need to widen the
# public surface for shape conversion)
# ──────────────────────────────────────────────────────────────────


def _serialise_request(
    model_id: str,
    req: GenericCompletionRequest,
) -> dict[str, Any]:
    body: dict[str, Any] = {"model": model_id}
    if req.prompt is not None:
        body["prompt"] = req.prompt
    if req.messages:
        body["messages"] = [
            {"role": m.role, "content": m.content} for m in req.messages
        ]
    if req.system is not None:
        body["system"] = req.system
    if req.max_tokens is not None:
        body["max_tokens"] = req.max_tokens
    if req.temperature is not None:
        body["temperature"] = req.temperature
    # Cache controls — only send when they differ from server defaults
    # (cache_system=True, cache_context=None) so the wire payload stays
    # minimal for callers who never touch the cache feature.
    if not req.cache_system:
        body["cache_system"] = False
    if req.cache_context is not None:
        body["cache_context"] = req.cache_context
    return body


def _parse_response(payload: dict[str, Any]) -> GenericCompletionResponse:
    usage_raw = payload.get("usage") or {}
    return GenericCompletionResponse(
        text=str(payload.get("text", "")),
        finish_reason=str(payload.get("finish_reason", "unknown")),
        model=str(payload.get("model", "")),
        usage=CompletionUsage(
            prompt_tokens=int(usage_raw.get("prompt_tokens", 0)),
            completion_tokens=int(usage_raw.get("completion_tokens", 0)),
            cache_read_tokens=int(usage_raw.get("cache_read_tokens", 0)),
            cache_write_tokens=int(usage_raw.get("cache_write_tokens", 0)),
            cost_usd=float(usage_raw.get("cost_usd", 0.0)),
        ),
    )


# Silence "unused import" — ChatMessage is re-exported via the parent
# module so users can `from node.completions import ChatMessage` for
# multi-turn cases. Keep the import here so this module owns the
# binding clearly.
_ = ChatMessage
_ = asdict


# ──────────────────────────────────────────────────────────────────
# Streaming implementation (SSE consumer)
# ──────────────────────────────────────────────────────────────────


def _runner_base() -> str:
    """Read the Railway ml-runner URL. Distinct from NODE_API_BASE
    (Vercel) because streaming endpoints live on Railway to dodge
    Vercel's function timeout."""
    v = os.environ.get("NODE_RUNNER_BASE")
    if not v:
        from node._ml.errors import RunnerUnavailableError
        raise RunnerUnavailableError(
            "NODE_RUNNER_BASE is not set. Streaming completions require the "
            "kernel to be spawned by a Node-managed Hub with the runner URL "
            "injected. Restart your kernel after the Hub config is updated.",
        )
    return v.rstrip("/")


def _api_token() -> str:
    """Read the kernel JWT. Same env var the rest of the SDK uses."""
    v = os.environ.get("NODE_API_TOKEN")
    if not v:
        from node._ml.errors import NodeMLError
        raise NodeMLError(
            "NODE_API_TOKEN is not set. Pause and resume the named server "
            "to mint a fresh kernel token.",
        )
    return v


def _stream_completion_impl(
    model_id: str,
    req: GenericCompletionRequest,
) -> Iterator[CompletionChunk]:
    """Drive an SSE stream against /llm/completions/stream.

    Implementation isolated from the class method so tests can patch
    httpx without touching the public surface.
    """
    try:
        import httpx
    except ImportError as exc:
        raise RuntimeError(
            "node-sdk requires httpx. Reinstall with `pip install node-sdk`.",
        ) from exc

    url = f"{_runner_base()}/llm/completions/stream"
    body = _serialise_request(model_id, req)
    headers = {
        "Authorization": f"Bearer {_api_token()}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    }

    # Long-running stream — 10 min default ceiling matches the
    # Railway-side default. The httpx read timeout per chunk is much
    # shorter so a stuck upstream still surfaces quickly.
    timeout = httpx.Timeout(connect=10.0, read=60.0, write=10.0, pool=10.0)

    with httpx.Client(timeout=timeout) as client:
        with client.stream("POST", url, headers=headers, json=body) as response:
            if response.status_code == 429:
                # Rate-limited — body carries the structured error.
                yield from _yield_rate_limit_error(response)
                return
            if response.status_code != 200:
                # Generic non-2xx — read the body, surface as error chunk.
                body_bytes = response.read()
                yield CompletionChunk(
                    error_code="UPSTREAM_ERROR",
                    error_message=(
                        f"HTTP {response.status_code}: "
                        f"{body_bytes.decode('utf-8', errors='replace')[:400]}"
                    ),
                )
                return

            yield from _parse_sse_stream(response, model_id)


def _yield_rate_limit_error(response: Any) -> Iterator[CompletionChunk]:
    """The 429 path carries one SSE 'error' event in the body."""
    for chunk in _parse_sse_stream(response, model_id=None):
        yield chunk


def _parse_sse_stream(
    response: Any,
    model_id: str | None,
) -> Iterator[CompletionChunk]:
    """Generic SSE consumer. The endpoint emits 4 event types:
    ``start``, ``token``, ``usage``, ``error``."""
    event_name: str | None = None
    data_buf: list[str] = []
    for line in response.iter_lines():
        if not line:
            if event_name is not None and data_buf:
                raw = "".join(data_buf)
                try:
                    payload = json.loads(raw)
                except json.JSONDecodeError:
                    payload = {}
                chunk = _chunk_from_event(event_name, payload, model_id)
                if chunk is not None:
                    yield chunk
            event_name, data_buf = None, []
            continue
        if line.startswith(":"):
            continue
        if line.startswith("event:"):
            event_name = line[len("event:"):].strip()
        elif line.startswith("data:"):
            data_buf.append(line[len("data:"):].lstrip())


def _chunk_from_event(
    event_name: str,
    payload: dict[str, Any],
    model_id: str | None,
) -> CompletionChunk | None:
    """Map one parsed SSE event to a CompletionChunk. Returns None for
    events the SDK doesn't surface to the caller (``start`` today —
    informational only)."""
    if event_name == "start":
        # We could expose this as a CompletionChunk with prompt_tokens
        # set, but most callers only care about deltas + final usage.
        # Drop it silently for the cleaner iterator UX.
        return None
    if event_name == "token":
        return CompletionChunk(text_delta=str(payload.get("text", "")))
    if event_name == "usage":
        return CompletionChunk(
            finish_reason=str(payload.get("finish_reason", "unknown")),
            model=str(payload.get("model", model_id or "")),
            usage=CompletionUsage(
                prompt_tokens=int(payload.get("prompt_tokens", 0)),
                completion_tokens=int(payload.get("completion_tokens", 0)),
                cache_read_tokens=int(payload.get("cache_read_tokens", 0)),
                cache_write_tokens=int(payload.get("cache_write_tokens", 0)),
                cost_usd=float(payload.get("cost_usd", 0.0)),
            ),
        )
    if event_name == "error":
        return CompletionChunk(
            error_code=str(payload.get("code", "UPSTREAM_ERROR")),
            error_message=str(payload.get("message", "unknown error")),
        )
    return None
