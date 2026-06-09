// lib/types/geo-ai.ts
// ═══════════════════════════════════════════════════════════════════
// Hybrid, language-agnostic detection of geographic columns.
//
//   value facts (findGeoColumnCandidates) ── narrow + GROUND ──┐
//                                                              ▼
//   LLM ── pairs/labels lat·lng in ANY language ──> grounded GeoMapping
//
// The deterministic value facts mean the LLM can only choose columns whose
// data actually holds coordinates — it labels (which is latitude, which is
// longitude, in any naming convention), it never invents geo out of a
// non-numeric column. Returns null when nothing is geographic or the model's
// answer fails grounding. No column NAMES drive the decision.
// ═══════════════════════════════════════════════════════════════════

import { callAnthropic } from '@/lib/ml/llm/anthropic';
import { findGeoColumnCandidates, type ColumnSample } from './geo-detect';

export type GeoMapping =
  | { kind: 'point'; column: string }
  | { kind: 'pair'; latColumn: string; lngColumn: string };

// Haiku is plenty for a column-classification task and keeps the per-dataset
// cost trivial.
const MODEL = 'claude-haiku-4-5-20251001';

const SYSTEM =
  'You classify which columns of a tabular dataset carry geographic coordinates ' +
  'that can be plotted on a map. Work in ANY language or naming convention ' +
  '(latitud/longitud, breddegrad/lengdegrad, 纬度/经度, y/x, lat_dd, …). Decide from ' +
  'BOTH the column name AND the sample values. A coordinate pair is two numeric ' +
  'columns where one stays within ±90 (latitude) and the other within ±180 ' +
  '(longitude). A single geo column may hold WKT POINT(...), GeoJSON Point, or ' +
  '"lat,lng". Reply with ONLY a JSON object, nothing else.';

function parseJsonObject(text: string): any {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

// Untrusted tenant values flow into the prompt; clamp both dimensions so a
// wide table or a multi-MB string value can't inflate the input-token bill or
// widen the injection surface. Grounding still runs over ALL columns.
const VAL_CLAMP = 80;   // chars per sampled value
const NAME_CLAMP = 80;  // chars per column name
const MAX_COLS = 40;    // columns shown to the model

function sampleOf(c: ColumnSample): string[] {
  return c.values
    .filter((v) => v !== null && v !== undefined && v !== '')
    .slice(0, 6)
    .map((v) => String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, VAL_CLAMP));
}

/**
 * Detect the geographic mapping of a sampled table. `cols` should carry a
 * handful of sample values per column. Returns null when no column is
 * geographic (or the LLM's answer isn't supported by the data).
 */
export async function confirmGeoMapping(
  cols: ColumnSample[],
  opts?: { apiKey?: string; signal?: AbortSignal },
): Promise<GeoMapping | null> {
  const facts = findGeoColumnCandidates(cols);
  // The single deterministically-valid point column is trusted at every dead
  // end (no key, LLM throw, unparseable/empty answer) — it is value-grounded
  // (WKT/GeoJSON), never name-based, so this adds no name-only trust.
  const pointFloor = (): GeoMapping | null =>
    facts.pointColumns.length === 1 ? { kind: 'point', column: facts.pointColumns[0] } : null;
  // Require TWO DISTINCT candidate names before consulting the LLM — a single
  // in-range float lands in both range lists, which would otherwise spend a
  // needless Haiku call that grounding (latColumn!==lngColumn) rejects anyway.
  const canPair = facts.latRangeColumns.some((l) => facts.lngRangeColumns.some((g) => g !== l));
  if (facts.pointColumns.length === 0 && !canPair) return null; // nothing plausibly geo

  const apiKey = opts?.apiKey ?? process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    // No LLM available → only trust the unambiguous single-column signal.
    return pointFloor();
  }

  const sendCols = cols.slice(0, MAX_COLS);
  const colLines = sendCols.map((c) => `- ${JSON.stringify(c.name.slice(0, NAME_CLAMP))}: ${JSON.stringify(sampleOf(c))}`).join('\n');
  const user =
    `Columns with sample values:\n${colLines}\n\n` +
    `Value analysis (ground truth — you may only pick from these):\n` +
    `- numeric within latitude range [-90,90]: ${JSON.stringify(facts.latRangeColumns)}\n` +
    `- numeric within longitude range [-180,180]: ${JSON.stringify(facts.lngRangeColumns)}\n` +
    `- single-column geo (WKT/GeoJSON): ${JSON.stringify(facts.pointColumns)}\n\n` +
    `Reply with ONLY one of:\n` +
    `{"latColumn":"<name>","lngColumn":"<name>"}   for a coordinate pair\n` +
    `{"pointColumn":"<name>"}                        for a single geo column\n` +
    `{}                                              if no column is geographic`;

  let text: string;
  try {
    const res = await callAnthropic({
      model: MODEL,
      system: SYSTEM,
      messages: [{ role: 'user', content: user }],
      maxTokens: 150,
      temperature: 0,
      apiKey,
      signal: opts?.signal,
    });
    text = res.text;
  } catch {
    // Transient LLM failure (429/network) must not be weaker than the no-key
    // path — fall back to the deterministic single point column.
    return pointFloor();
  }

  const parsed = parseJsonObject(text);
  if (!parsed) return pointFloor();

  // GROUND the model's answer against the value facts — never trust a column
  // the data doesn't support.
  if (typeof parsed.pointColumn === 'string') {
    return facts.pointColumns.includes(parsed.pointColumn)
      ? { kind: 'point', column: parsed.pointColumn }
      : null;
  }
  if (typeof parsed.latColumn === 'string' && typeof parsed.lngColumn === 'string') {
    const { latColumn, lngColumn } = parsed;
    if (
      latColumn !== lngColumn &&
      facts.latRangeColumns.includes(latColumn) &&
      facts.lngRangeColumns.includes(lngColumn)
    ) {
      return { kind: 'pair', latColumn, lngColumn };
    }
  }
  // A well-formed but unhelpful answer ({} / wrong shape) still shouldn't
  // discard an unambiguous deterministic point column.
  return pointFloor();
}
