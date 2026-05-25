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
    LLMModelEntry(
        id="AnthropicClaude_Opus_4_7",
        provider="anthropic",
        provider_model_id="claude-opus-4-7",
        max_output_tokens=32_000,
        context_window=200_000,
    ),
]


_MODEL_BY_ID: dict[str, LLMModelEntry] = {m.id: m for m in _MODELS}


def get_llm_model_entry(model_id: str) -> LLMModelEntry | None:
    return _MODEL_BY_ID.get(model_id)


def list_llm_models() -> list[LLMModelEntry]:
    return list(_MODELS)
