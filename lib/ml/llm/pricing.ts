// lib/ml/llm/pricing.ts
//
// USD pricing per million tokens. Snapshot-in-time so we can stamp
// `cost_usd` on the usage row at insert time and survive future
// provider price changes without rewriting history.
//
// Numbers are quoted from Anthropic's public pricing page at the time
// of PR1 ship. Update when Anthropic moves rates; the next ingested
// row picks up the new value automatically (existing rows keep the
// price they were stamped with).
//
// Anthropic charges 4 types of tokens distinctly:
//   - input (prompt) tokens               — base rate
//   - output (completion) tokens          — premium rate (~5×)
//   - cache write tokens (cache_creation) — 1.25× input
//   - cache read tokens                   — 0.1× input (huge savings)
// The runner reports all 4 in its `usage` block; we map each to the
// right rate here.

import type { LLMProvider } from './registry';


export interface TokenPricingPerMillion {
  inputUsd: number;
  outputUsd: number;
  cacheWriteUsd: number;
  cacheReadUsd: number;
}


/** Pricing keyed by (provider, providerModelId). The key uses the
 *  upstream model id (NOT our user-facing id) so two of our SDK names
 *  could point at the same upstream and share the entry. */
const PRICING: Record<string, TokenPricingPerMillion> = {
  // Anthropic — Opus 4.7. As of PR1 ship.
  'anthropic:claude-opus-4-7': {
    inputUsd:      15.00,
    outputUsd:     75.00,
    cacheWriteUsd: 18.75,  // 1.25× input
    cacheReadUsd:   1.50,  // 0.10× input
  },
};


export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}


/** Compute the USD cost for a single completion. Returns 0 (not null)
 *  for unknown models so a missing pricing entry doesn't break the
 *  insert — operators will see a row at $0 and a warning in the logs,
 *  which beats a 500 from a typo. */
export function computeCostUsd(
  provider: LLMProvider,
  providerModelId: string,
  usage: TokenUsage,
): number {
  const key = `${provider}:${providerModelId}`;
  const rates = PRICING[key];
  if (!rates) {
    // eslint-disable-next-line no-console
    console.warn(`[llm:pricing] no rates for ${key}, costing as $0`);
    return 0;
  }
  const input  = usage.promptTokens        * rates.inputUsd      / 1_000_000;
  const output = usage.completionTokens    * rates.outputUsd     / 1_000_000;
  const cR     = (usage.cacheReadTokens  ?? 0) * rates.cacheReadUsd  / 1_000_000;
  const cW     = (usage.cacheWriteTokens ?? 0) * rates.cacheWriteUsd / 1_000_000;
  // Round to 6 decimals — matches the numeric(12,6) DB column. Anything
  // finer is noise from float math.
  return Math.round((input + output + cR + cW) * 1_000_000) / 1_000_000;
}


/** Expose the pricing table for diagnostics — used by an
 *  internal /api/admin/llm/pricing endpoint (PR2). Returns a deep
 *  copy so callers can't mutate the in-memory rates. */
export function listPricing(): Array<{ key: string; rates: TokenPricingPerMillion }> {
  return Object.entries(PRICING).map(([key, rates]) => ({ key, rates: { ...rates } }));
}
