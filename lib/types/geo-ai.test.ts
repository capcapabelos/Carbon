// ═══════════════════════════════════════════════════════════════════
// lib/types/geo-ai.test.ts
//
// Locks in the AI grounding contract of confirmGeoMapping: the LLM may
// RELABEL columns the value facts already support, but can NEVER invent
// geo from a column the data doesn't back, and the whole step is
// fail-CLOSED (no key / LLM error / unparseable output → at most the one
// unambiguous point column, else null).
//
// callAnthropic is mocked — these are pure unit tests, no network.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the LLM transport. Each test sets mockText / mockThrow.
const callAnthropic = vi.fn();
vi.mock('@/lib/ml/llm/anthropic', () => ({
  callAnthropic: (...args: any[]) => callAnthropic(...args),
}));

import { confirmGeoMapping } from './geo-ai';
import type { ColumnSample } from './geo-detect';

const col = (name: string, values: unknown[]): ColumnSample => ({ name, values });

const OLD_KEY = process.env.ANTHROPIC_API_KEY;
beforeEach(() => { process.env.ANTHROPIC_API_KEY = 'sk-test'; callAnthropic.mockReset(); });
afterEach(() => { process.env.ANTHROPIC_API_KEY = OLD_KEY; });

// Two float-ish in-range columns so canPair is true (the LLM is consulted).
const PAIR_COLS: ColumnSample[] = [
  col('breddegrad', [40.71, 51.5, -33.86, 48.85]),
  col('lengdegrad', [-74.0, -0.12, 151.2, 2.35]),
];

// ════════════════════════════════════════════════════════════════════
// Short-circuit: nothing plausibly geo → null, LLM never called
// ════════════════════════════════════════════════════════════════════

describe('confirmGeoMapping — short-circuits before the LLM', () => {
  it('returns null and never calls the LLM when no value facts exist', async () => {
    const res = await confirmGeoMapping([
      col('sku', ['A-1', 'A-2', 'A-3']),
      col('name', ['Widget', 'Gadget', 'Gizmo']),
    ]);
    expect(res).toBeNull();
    expect(callAnthropic).not.toHaveBeenCalled();
  });

  it('does NOT consult the LLM for a SINGLE in-range float column (canPair needs two DISTINCT columns)', async () => {
    // A single float-ish in-range column lands in BOTH latRangeColumns AND
    // lngRangeColumns. canPair now requires two DISTINCT candidate names, so the
    // degenerate self-pair short-circuits before spending a Haiku call (grounding
    // would reject lat===lng anyway). Saves cost + untrusted-value-into-LLM surface.
    callAnthropic.mockResolvedValue({ text: '{}' });
    const res = await confirmGeoMapping([col('score', [10.5, 20.1, 30.9])]);
    expect(res).toBeNull();
    expect(callAnthropic).not.toHaveBeenCalled();
  });
});

// ════════════════════════════════════════════════════════════════════
// No-API-key path — trust ONLY a single unambiguous point column
// ════════════════════════════════════════════════════════════════════

describe('confirmGeoMapping — no API key (fail-closed to deterministic only)', () => {
  beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; });

  it('returns the single point column without calling the LLM', async () => {
    const res = await confirmGeoMapping([
      col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)', 'POINT(2.3 48.8)']),
    ]);
    expect(res).toEqual({ kind: 'point', column: 'geom' });
    expect(callAnthropic).not.toHaveBeenCalled();
  });

  it('returns null for a lat/lng PAIR with no key (a pair needs the LLM to label)', async () => {
    const res = await confirmGeoMapping(PAIR_COLS);
    expect(res).toBeNull();
    expect(callAnthropic).not.toHaveBeenCalled();
  });

  it('returns null when two point columns are ambiguous and no key', async () => {
    const res = await confirmGeoMapping([
      col('geom_a', ['POINT(-74 40)', 'POINT(-0.1 51.5)']),
      col('geom_b', ['POINT(2.3 48.8)', 'POINT(13.4 52.5)']),
    ]);
    expect(res).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// Grounding — the LLM answer is re-validated against the value facts
// ════════════════════════════════════════════════════════════════════

describe('confirmGeoMapping — grounding the LLM answer', () => {
  it('accepts a pair the model picked when BOTH columns are in the fact lists', async () => {
    callAnthropic.mockResolvedValue({ text: '{"latColumn":"breddegrad","lngColumn":"lengdegrad"}' });
    const res = await confirmGeoMapping(PAIR_COLS);
    expect(res).toEqual({ kind: 'pair', latColumn: 'breddegrad', lngColumn: 'lengdegrad' });
  });

  it('REJECTS a hallucinated column the facts do not support', async () => {
    callAnthropic.mockResolvedValue({ text: '{"latColumn":"breddegrad","lngColumn":"made_up_col"}' });
    const res = await confirmGeoMapping(PAIR_COLS);
    expect(res).toBeNull();
  });

  it('REJECTS latColumn === lngColumn (must be two distinct axes)', async () => {
    callAnthropic.mockResolvedValue({ text: '{"latColumn":"breddegrad","lngColumn":"breddegrad"}' });
    const res = await confirmGeoMapping(PAIR_COLS);
    expect(res).toBeNull();
  });

  it('REJECTS a pointColumn the facts list does not contain', async () => {
    callAnthropic.mockResolvedValue({ text: '{"pointColumn":"sku"}' });
    const res = await confirmGeoMapping([
      col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)', 'POINT(2.3 48.8)']),
    ]);
    expect(res).toBeNull();
  });

  it('accepts a grounded pointColumn', async () => {
    callAnthropic.mockResolvedValue({ text: '{"pointColumn":"geom"}' });
    const res = await confirmGeoMapping([
      col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)', 'POINT(2.3 48.8)']),
    ]);
    expect(res).toEqual({ kind: 'point', column: 'geom' });
  });

  it('returns null when the model replies {} (no column is geographic)', async () => {
    callAnthropic.mockResolvedValue({ text: '{}' });
    expect(await confirmGeoMapping(PAIR_COLS)).toBeNull();
  });

  it('rescues the single deterministic point column when the LLM mis-formats ({})', async () => {
    // edge-cases-3: a flaky {} reply must not discard an unambiguous WKT point
    // column — the success path is no weaker than the no-key / throw paths.
    callAnthropic.mockResolvedValue({ text: '{}' });
    const res = await confirmGeoMapping([
      col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)', 'POINT(2.3 48.8)']),
    ]);
    expect(res).toEqual({ kind: 'point', column: 'geom' });
  });

  it('returns null when the model output has no JSON object', async () => {
    callAnthropic.mockResolvedValue({ text: 'I think column 2 is latitude.' });
    expect(await confirmGeoMapping(PAIR_COLS)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// LLM error → fail closed to the single point column (or null)
// ════════════════════════════════════════════════════════════════════

describe('confirmGeoMapping — LLM error fail-close', () => {
  it('on throw, falls back to the single point column', async () => {
    callAnthropic.mockRejectedValue(new Error('429 rate limited'));
    const res = await confirmGeoMapping([
      col('geom', ['POINT(-74 40)', 'POINT(-0.1 51.5)', 'POINT(2.3 48.8)']),
    ]);
    expect(res).toEqual({ kind: 'point', column: 'geom' });
  });

  it('on throw with only a pair (no point col), returns null', async () => {
    callAnthropic.mockRejectedValue(new Error('network'));
    expect(await confirmGeoMapping(PAIR_COLS)).toBeNull();
  });
});
