"""LLM model catalogue mirror (parallel to lib/ml/llm/registry.ts).

Adding a model = appending to ``_MODELS``. Both this Python file and
the TS file must stay in sync — the kernel can hit either Vercel
(blocking) or Railway (streaming) and the same model id must resolve
the same upstream config in both. A future PR can derive both from a
single JSON file in /shared.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

LLMProvider = Literal["anthropic", "openai", "xai", "google"]


@dataclass(frozen=True)
class LLMModelEntry:
    id: str
    provider: LLMProvider
    provider_model_id: str
    max_output_tokens: int
    context_window: int


_MODELS: list[LLMModelEntry] = [
    # ── Anthropic ─────────────────────────────────────────────
    LLMModelEntry(
        id="AnthropicClaude_Opus_4_7",
        provider="anthropic",
        provider_model_id="claude-opus-4-7",
        max_output_tokens=32_000,
        context_window=200_000,
    ),

    # ── OpenAI ────────────────────────────────────────────────
    LLMModelEntry(
        id="OpenAIGPT_5_4",
        provider="openai",
        provider_model_id="gpt-4o",
        max_output_tokens=16_384,
        context_window=128_000,
    ),
    LLMModelEntry(
        id="OpenAIGPT_5_4_mini",
        provider="openai",
        provider_model_id="gpt-4o-mini",
        max_output_tokens=16_384,
        context_window=128_000,
    ),
    # Nano → same upstream as mini for now (no real nano tier).
    LLMModelEntry(
        id="OpenAIGPT_5_4_nano",
        provider="openai",
        provider_model_id="gpt-4o-mini",
        max_output_tokens=16_384,
        context_window=128_000,
    ),
    LLMModelEntry(
        id="OpenAIGPT_5_3_Codex",
        provider="openai",
        provider_model_id="o1",
        max_output_tokens=32_768,
        context_window=200_000,
    ),

    # ── xAI ───────────────────────────────────────────────────
    LLMModelEntry(
        id="xAIGrok_4_3",
        provider="xai",
        provider_model_id="grok-3",
        max_output_tokens=16_384,
        context_window=131_072,
    ),
    LLMModelEntry(
        id="xAIGrok_420_Non_Reasoning_Mode",
        provider="xai",
        provider_model_id="grok-2-1212",
        max_output_tokens=16_384,
        context_window=131_072,
    ),

    # ── Google ────────────────────────────────────────────────
    LLMModelEntry(
        id="GoogleGemini_3_Flash",
        provider="google",
        provider_model_id="gemini-2.0-flash",
        max_output_tokens=8_192,
        context_window=1_000_000,
    ),
    LLMModelEntry(
        id="GoogleGemini_3_1_Flash_Lite",
        provider="google",
        provider_model_id="gemini-2.0-flash-lite",
        max_output_tokens=8_192,
        context_window=1_000_000,
    ),
    LLMModelEntry(
        id="GoogleGemini_3_Pro",
        provider="google",
        provider_model_id="gemini-2.0-pro",
        max_output_tokens=8_192,
        context_window=2_000_000,
    ),
]


_MODEL_BY_ID: dict[str, LLMModelEntry] = {m.id: m for m in _MODELS}


def get_llm_model_entry(model_id: str) -> LLMModelEntry | None:
    return _MODEL_BY_ID.get(model_id)


def list_llm_models() -> list[LLMModelEntry]:
    return list(_MODELS)
