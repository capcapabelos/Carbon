"""Mirror of lib/ml/llm/pricing.test.ts — same scenarios, Python side."""

from __future__ import annotations

import pytest

from app.llm.pricing import TokenUsage, compute_cost_usd


class TestComputeCostUsd:
    def test_opus_4_7_base_rates(self) -> None:
        # 1M input @ $15 + 1M output @ $75 = $90 exactly
        cost = compute_cost_usd(
            "anthropic", "claude-opus-4-7",
            TokenUsage(prompt_tokens=1_000_000, completion_tokens=1_000_000),
        )
        assert cost == pytest.approx(90.0, abs=1e-6)

    def test_cache_read_at_0_1x_input(self) -> None:
        # 1M cache read @ $1.50 = $1.50
        cost = compute_cost_usd(
            "anthropic", "claude-opus-4-7",
            TokenUsage(
                prompt_tokens=0, completion_tokens=0,
                cache_read_tokens=1_000_000,
            ),
        )
        assert cost == pytest.approx(1.5, abs=1e-6)

    def test_cache_write_at_1_25x_input(self) -> None:
        cost = compute_cost_usd(
            "anthropic", "claude-opus-4-7",
            TokenUsage(
                prompt_tokens=0, completion_tokens=0,
                cache_write_tokens=1_000_000,
            ),
        )
        assert cost == pytest.approx(18.75, abs=1e-6)

    def test_realistic_completion(self) -> None:
        # 5K input + 1K output
        cost = compute_cost_usd(
            "anthropic", "claude-opus-4-7",
            TokenUsage(prompt_tokens=5_000, completion_tokens=1_000),
        )
        # 5K*15/1M + 1K*75/1M = 0.075 + 0.075 = 0.15
        assert cost == pytest.approx(0.15, abs=1e-6)

    def test_unknown_model_returns_zero(self) -> None:
        cost = compute_cost_usd(
            "anthropic", "claude-never-shipped",
            TokenUsage(prompt_tokens=1_000_000, completion_tokens=1_000_000),
        )
        assert cost == 0.0

    def test_rounds_to_six_decimals(self) -> None:
        cost = compute_cost_usd(
            "anthropic", "claude-opus-4-7",
            TokenUsage(prompt_tokens=1, completion_tokens=1),
        )
        # 1/1M * 15 + 1/1M * 75 = 0.00009 USD
        assert cost == pytest.approx(0.00009, abs=1e-9)
