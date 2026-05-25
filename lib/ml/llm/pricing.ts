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
  // ── Anthropic ─────────────────────────────────────────────
  'anthropic:claude-opus-4-7': {
    inputUsd:      15.00,
    outputUsd:     75.00,
    cacheWriteUsd: 18.75,  // 1.25× input
    cacheReadUsd:   1.50,  // 0.10× input
  },

  // ── OpenAI ────────────────────────────────────────────────
  // Cache write tier = input (no separate write rate; OpenAI's cache
  // is implicit and they don't bill a write premium). cacheReadUsd
  // reflects the 50% discount on cached prefix tokens.
  'openai:gpt-4o': {
    inputUsd:      2.50,
    outputUsd:     10.00,
    cacheWriteUsd: 2.50,
    cacheReadUsd:  1.25,   // 50% of input
  },
  'openai:gpt-4o-mini': {
    inputUsd:      0.15,
    outputUsd:     0.60,
    cacheWriteUsd: 0.15,
    cacheReadUsd:  0.075,  // 50% of input
  },
  // o1 reasoning model — both flagship and Codex slot in the catalogue
  // resolve here. Reasoning tokens are billed as output, which can
  // surprise an unprepared caller — log scrutiny when first deployed.
  'openai:o1': {
    inputUsd:      15.00,
    outputUsd:     60.00,
    cacheWriteUsd: 15.00,
    cacheReadUsd:  7.50,   // 50% of input
  },

  // ── xAI ───────────────────────────────────────────────────
  // xAI's pricing has moved a few times — verify in their console
  // before relying on these for billing claims. Cache discount
  // assumes same 50% behaviour as OpenAI (also implicit).
  'xai:grok-3': {
    inputUsd:      3.00,
    outputUsd:     15.00,
    cacheWriteUsd: 3.00,
    cacheReadUsd:  1.50,
  },
  'xai:grok-2-1212': {
    inputUsd:      2.00,
    outputUsd:     10.00,
    cacheWriteUsd: 2.00,
    cacheReadUsd:  1.00,
  },

  // ── Google ────────────────────────────────────────────────
  // Gemini caching is explicit (cachedContents resources) and
  // deferred to a future PR. cacheRead/cacheWrite here mirror input
  // — when we wire explicit caching, bump cacheReadUsd to 0.25× input
  // per Google's published rate. cacheWriteUsd applies on the
  // create-cache call only; here we keep it at input as a defensive
  // default. Caching is a no-op for Gemini in PR4 so these rates
  // are essentially placeholders.
  'google:gemini-2.0-flash': {
    inputUsd:      0.10,
    outputUsd:     0.40,
    cacheWriteUsd: 0.10,
    cacheReadUsd:  0.025,  // 25% of input — Google's published cache rate
  },
  'google:gemini-2.0-flash-lite': {
    inputUsd:      0.075,
    outputUsd:     0.30,
    cacheWriteUsd: 0.075,
    cacheReadUsd:  0.01875,
  },
  // Pro tier — flagship Gemini, 2M context, higher cost. Useful for
  // long-context retrieval or multi-step reasoning where Flash isn't
  // enough.
  'google:gemini-2.0-pro': {
    inputUsd:      1.25,
    outputUsd:     5.00,
    cacheWriteUsd: 1.25,
    cacheReadUsd:  0.3125,  // 25% of input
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
