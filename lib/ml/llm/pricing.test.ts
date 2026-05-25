// lib/ml/llm/pricing.test.ts

import { describe, expect, it } from 'vitest';
import { computeCostUsd } from './pricing';


describe('computeCostUsd', () => {
  it('computes Opus 4.7 base rates (input + output)', () => {
    // 1M input @ $15 + 1M output @ $75 = $90 exactly
    const cost = computeCostUsd('anthropic', 'claude-opus-4-7', {
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(90, 6);
  });

  it('charges cache_read at the 0.1× input rate', () => {
    // 1M cache read @ $1.50 = $1.50
    const cost = computeCostUsd('anthropic', 'claude-opus-4-7', {
      promptTokens: 0,
      completionTokens: 0,
      cacheReadTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(1.5, 6);
  });

  it('charges cache_write at the 1.25× input rate', () => {
    // 1M cache write @ $18.75 = $18.75
    const cost = computeCostUsd('anthropic', 'claude-opus-4-7', {
      promptTokens: 0,
      completionTokens: 0,
      cacheWriteTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(18.75, 6);
  });

  it('handles a realistic mid-size completion', () => {
    // 5K input + 1K output = 5_000 * 15/1M + 1_000 * 75/1M
    //                     = 0.075 + 0.075 = 0.15 USD
    const cost = computeCostUsd('anthropic', 'claude-opus-4-7', {
      promptTokens: 5_000,
      completionTokens: 1_000,
    });
    expect(cost).toBeCloseTo(0.15, 6);
  });

  it('returns 0 for unknown models (with warning, not crash)', () => {
    const cost = computeCostUsd('anthropic', 'never-shipped', {
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
    });
    expect(cost).toBe(0);
  });

  it('returns 0 when no tokens consumed', () => {
    const cost = computeCostUsd('anthropic', 'claude-opus-4-7', {
      promptTokens: 0,
      completionTokens: 0,
    });
    expect(cost).toBe(0);
  });

  it('rounds to 6 decimals (numeric(12,6) DB column)', () => {
    // 1 token in/out should produce a tiny fraction. Verify it's rounded
    // not truncated, so we don't lose pennies on millions of small calls.
    const cost = computeCostUsd('anthropic', 'claude-opus-4-7', {
      promptTokens: 1,
      completionTokens: 1,
    });
    // 1/1M * 15 + 1/1M * 75 = 0.00009 USD
    expect(cost).toBeCloseTo(0.00009, 6);
  });
});
