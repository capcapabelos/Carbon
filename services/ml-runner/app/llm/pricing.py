"""USD pricing mirror (parallel to lib/ml/llm/pricing.ts).

Stamped on each ``ml_llm_usage`` row at insert time. Keep this and the
TS file in sync — when Anthropic updates rates, edit both.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass

from .registry import LLMProvider

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class TokenPricingPerMillion:
    input_usd: float
    output_usd: float
    cache_write_usd: float
    cache_read_usd: float


# Keyed by `${provider}:${provider_model_id}` — same convention as TS.
_PRICING: dict[str, TokenPricingPerMillion] = {
    # Anthropic
    "anthropic:claude-opus-4-7": TokenPricingPerMillion(
        input_usd=15.00,
        output_usd=75.00,
        cache_write_usd=18.75,  # 1.25× input
        cache_read_usd=1.50,    # 0.10× input
    ),

    # OpenAI — cache write = input (no premium); cache read = 50% off
    "openai:gpt-4o": TokenPricingPerMillion(
        input_usd=2.50,
        output_usd=10.00,
        cache_write_usd=2.50,
        cache_read_usd=1.25,
    ),
    "openai:gpt-4o-mini": TokenPricingPerMillion(
        input_usd=0.15,
        output_usd=0.60,
        cache_write_usd=0.15,
        cache_read_usd=0.075,
    ),
    "openai:o1": TokenPricingPerMillion(
        input_usd=15.00,
        output_usd=60.00,
        cache_write_usd=15.00,
        cache_read_usd=7.50,
    ),

    # xAI — rates verified against xAI console at PR3 ship; bump when changed
    "xai:grok-3": TokenPricingPerMillion(
        input_usd=3.00,
        output_usd=15.00,
        cache_write_usd=3.00,
        cache_read_usd=1.50,
    ),
    "xai:grok-2-1212": TokenPricingPerMillion(
        input_usd=2.00,
        output_usd=10.00,
        cache_write_usd=2.00,
        cache_read_usd=1.00,
    ),

    # Google — Gemini caching is explicit (cachedContents resources),
    # deferred to a future PR. cacheReadUsd reflects Google's published
    # 25% cache rate (will apply once explicit caching ships).
    "google:gemini-2.0-flash": TokenPricingPerMillion(
        input_usd=0.10,
        output_usd=0.40,
        cache_write_usd=0.10,
        cache_read_usd=0.025,
    ),
    "google:gemini-2.0-flash-lite": TokenPricingPerMillion(
        input_usd=0.075,
        output_usd=0.30,
        cache_write_usd=0.075,
        cache_read_usd=0.01875,
    ),
    "google:gemini-2.0-pro": TokenPricingPerMillion(
        input_usd=1.25,
        output_usd=5.00,
        cache_write_usd=1.25,
        cache_read_usd=0.3125,
    ),
}


@dataclass
class TokenUsage:
    prompt_tokens: int
    completion_tokens: int
    cache_read_tokens: int = 0
    cache_write_tokens: int = 0


def compute_cost_usd(
    provider: LLMProvider,
    provider_model_id: str,
    usage: TokenUsage,
) -> float:
    """USD cost for a single completion. Returns 0.0 (not raises) for
    unknown models so a typo doesn't break the usage insert — operators
    see a $0 row + a warning."""
    key = f"{provider}:{provider_model_id}"
    rates = _PRICING.get(key)
    if rates is None:
        logger.warning("[llm:pricing] no rates for %s, costing as $0", key)
        return 0.0
    input_cost  = usage.prompt_tokens     * rates.input_usd      / 1_000_000
    output_cost = usage.completion_tokens * rates.output_usd     / 1_000_000
    cr_cost     = usage.cache_read_tokens  * rates.cache_read_usd  / 1_000_000
    cw_cost     = usage.cache_write_tokens * rates.cache_write_usd / 1_000_000
    # Round to 6 decimals to match numeric(12,6) DB column.
    return round(input_cost + output_cost + cr_cost + cw_cost, 6)
