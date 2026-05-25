"""LLM completion request/response shapes (Foundation-models PR1).

Public surface the imported NodeProvidedModelCard snippet uses:

    from node.completions import GenericCompletionRequest
    from node.models import GenericCompletionLanguageModel

    model = GenericCompletionLanguageModel.get("AnthropicClaude_Opus_4_7")
    response = model.create_completion(
        GenericCompletionRequest(prompt="why is the sky blue?")
    )

The shapes here are intentionally provider-agnostic — same ``Request``
and ``Response`` objects whether the model behind the alias is
Anthropic, OpenAI, xAI, or Google. The server-side endpoint
(/api/sdk/v1/ml/llm/completions) maps to the upstream's specific
wire shape.

PR1 ships blocking only (one round-trip, returns the full response).
``stream_completion`` lands in PR2.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal


@dataclass
class ChatMessage:
    """One turn in a conversation. Both ``role`` values are stable
    across providers — Anthropic, OpenAI, etc. all use the same
    user/assistant vocabulary at this layer."""

    role: Literal["user", "assistant"]
    content: str


@dataclass
class GenericCompletionRequest:
    """Provider-neutral completion request. Either ``prompt`` (single-
    turn convenience) or ``messages`` (multi-turn) must be set.

    Args:
        prompt: Single-turn shortcut. The server wraps this into a
            ``[{role: "user", content: prompt}]`` array internally.
            Cannot be combined with ``messages``.
        messages: Multi-turn conversation history. Use this when you
            want to feed prior turns back to the model (chat agents).
        system: System prompt — separate from ``messages`` because
            providers like Anthropic carry it on a top-level field.
        max_tokens: Cap on output tokens. Clamped by the server-side
            registry to the model's ``maxOutputTokens``; values larger
            than the model supports silently degrade to the ceiling.
        temperature: Sampling temperature in [0, 2]. Lower = more
            deterministic. Defaults to the provider's own default
            (typically 1.0) when omitted.
        cache_system: Mark the ``system`` block as cacheable. Defaults
            to True — Node-managed Phase 0 eats the bill, and Anthropic
            charges 1.25× input on the first call but only 0.10× on
            re-uses inside the 5-min TTL. Re-using even once is a net
            win. Set False to opt out (e.g. when the system prompt
            varies every call). Silently no-op if the system prompt is
            below Anthropic's minimum cacheable size (2048 tokens for
            Opus, ~8KB of chars).
        cache_context: Optional extra cacheable block. Useful when the
            "context" is a long document, retrieved chunks, or tool
            descriptions that repeat across many turns. Travels as a
            separate cache breakpoint so the system + context can hit
            the cache independently. Same min-size gate as
            ``cache_system``.
    """

    prompt: str | None = None
    messages: list[ChatMessage] = field(default_factory=list)
    system: str | None = None
    max_tokens: int | None = None
    temperature: float | None = None
    cache_system: bool = True
    cache_context: str | None = None

    def __post_init__(self) -> None:
        if self.prompt is None and not self.messages:
            raise ValueError(
                "GenericCompletionRequest requires either prompt or messages",
            )
        if self.prompt is not None and self.messages:
            raise ValueError(
                "specify prompt OR messages, not both",
            )


@dataclass
class CompletionUsage:
    """Per-request token accounting. The server enriches this with
    ``cost_usd`` computed from the provider's published rates, so
    users can see actual spend per call (Foundry calque parity)."""

    prompt_tokens: int
    completion_tokens: int
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0
    cost_usd: float = 0.0


@dataclass
class GenericCompletionResponse:
    """The result returned by :meth:`GenericCompletionLanguageModel.create_completion`.

    ``text`` carries the model's output as a flat string — fine for the
    typical chat / Q&A use case. PR3 will add a ``content_blocks`` field
    for multimodal / tool-use scenarios where the response is structured.

    Attributes:
        text: The model's reply, concatenated across all text blocks.
        finish_reason: Why the model stopped — ``"stop"``, ``"length"``,
            ``"end_turn"``, etc. Provider-specific vocabulary preserved
            so callers can branch on edge cases (e.g. ``"length"``
            means hit ``max_tokens``).
        model: The user-facing id of the model that served the request.
            Same string the caller passed to ``.get(...)``.
        usage: Token counts + USD cost for the call.
    """

    text: str
    finish_reason: str
    model: str
    usage: CompletionUsage


@dataclass
class CompletionChunk:
    """One step in the iterator returned by
    :meth:`GenericCompletionLanguageModel.stream_completion`.

    Three kinds of chunk exist, distinguishable by which fields are set:

      - **Token chunk**  : ``text_delta`` is set; everything else None / 0.
        Most chunks are this — yielded one per token batch.
      - **Final chunk**  : ``finish_reason`` + ``usage`` set;
        ``text_delta`` is None. Emitted once at end-of-stream with the
        terminal accounting.
      - **Error chunk**  : ``error_code`` + ``error_message`` set; the
        stream ends after this. The iterator does NOT raise so callers
        can drain remaining chunks and decide whether to retry.

    Usage pattern:

        for chunk in model.stream_completion(req):
            if chunk.text_delta:
                print(chunk.text_delta, end="", flush=True)
            if chunk.error_code:
                # Upstream returned an error; chunk.error_message is human-readable
                raise RuntimeError(chunk.error_message)
        # After the loop the LAST chunk carries usage:
        print(f"\\nUsed {chunk.usage.prompt_tokens + chunk.usage.completion_tokens} tokens")
    """

    text_delta: str | None = None
    finish_reason: str | None = None
    model: str | None = None
    usage: CompletionUsage | None = None
    error_code: str | None = None
    error_message: str | None = None
