// components/workspace/tabs/objectexplorer/aggregate.ts
// Pure, client-side per-property aggregation for the Explore collage.
// Distributions are computed over a fetched SAMPLE of objects (capped),
// so `approximate` is set when the sample doesn't cover the full type.

import { getCompatGroup } from '@/lib/types/base-types';

export interface Bar { label: string; count: number }

export type ChartKind = 'bars' | 'kpi';

export interface PropertyChart {
  kind: ChartKind;
  bars: Bar[];
  /** Non-null values seen in the sample. */
  total: number;
  /** Distinct non-null values seen in the sample. */
  distinct: number;
  approximate: boolean;
  /** Short caption: 'located', 'values', or 'avg 12.3'. */
  note?: string;
}

function toNum(v: any): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function fmtNum(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export interface ChartOpts {
  approximate?: boolean;
  interval?: 'optimal' | 'granular' | 'custom';
  binCount?: number;
  bucket?: 'day' | 'week' | 'month' | 'quarter' | 'year';
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// Histogram bin count for a numeric distribution per the interval strategy.
function numBins(o: ChartOpts, n: number): number {
  if (o.interval === 'custom' && o.binCount && o.binCount > 0) return clamp(Math.round(o.binCount), 2, 60);
  if (o.interval === 'granular') return clamp(Math.ceil(Math.sqrt(n)) * 2, 12, 50);
  return clamp(Math.ceil(Math.log2(Math.max(1, n)) + 1), 5, 16); // optimal → Sturges, clamped
}

// Time grain for a date timeline per the interval strategy + span.
function dateGrain(o: ChartOpts, spanDays: number): 'day' | 'week' | 'month' | 'quarter' | 'year' {
  if (o.interval === 'custom' && o.bucket) return o.bucket;
  if (o.interval === 'granular') return spanDays > 365 * 4 ? 'month' : spanDays > 366 ? 'week' : 'day';
  if (spanDays > 365 * 3) return 'year';
  if (spanDays > 400) return 'quarter';
  if (spanDays > 120) return 'month';
  if (spanDays > 21) return 'week';
  return 'day';
}

function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7) + 3);
  const first = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  first.setUTCDate(first.getUTCDate() - ((first.getUTCDay() + 6) % 7) + 3);
  return 1 + Math.round((t.getTime() - first.getTime()) / (7 * 864e5));
}

// Chronologically-sortable bucket label for a date at the chosen grain.
function bucketLabel(d: Date, grain: string): string {
  const y = d.getFullYear(), m = d.getMonth();
  const pad = (x: number) => String(x).padStart(2, '0');
  if (grain === 'year') return String(y);
  if (grain === 'quarter') return `${y} Q${Math.floor(m / 3) + 1}`;
  if (grain === 'month') return `${y}-${pad(m + 1)}`;
  if (grain === 'week') return `${y}-W${pad(isoWeek(d))}`;
  return `${y}-${pad(m + 1)}-${pad(d.getDate())}`;
}

export function buildPropertyChart(dataType: string, values: any[], opts: ChartOpts | boolean = {}): PropertyChart {
  // Back-compat: a bare boolean used to be the `approximate` flag.
  const o: ChartOpts = typeof opts === 'boolean' ? { approximate: opts } : opts;
  const approximate = !!o.approximate;
  const nonNull = values.filter(v => v !== null && v !== undefined && v !== '');
  const distinct = new Set(nonNull.map(v => String(v))).size;
  const group = getCompatGroup(dataType);
  const base = { total: nonNull.length, distinct, approximate };

  if (group === 'boolean') {
    let tc = 0, fc = 0;
    for (const v of nonNull) {
      const truthy = v === true || v === 1 || v === '1' || String(v).toLowerCase() === 'true';
      truthy ? tc++ : fc++;
    }
    return { ...base, kind: 'bars', bars: [{ label: 'True', count: tc }, { label: 'False', count: fc }].filter(b => b.count > 0) };
  }

  if (group === 'numeric' || group === 'decimal') {
    const nums = nonNull.map(toNum).filter((n): n is number => n !== null);
    if (nums.length === 0) return { ...base, kind: 'kpi', bars: [], note: 'values' };
    const min = Math.min(...nums), max = Math.max(...nums);
    const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
    if (min === max) return { ...base, kind: 'bars', bars: [{ label: fmtNum(min), count: nums.length }], note: `avg ${fmtNum(avg)}` };
    const BINS = numBins(o, nums.length);
    const step = (max - min) / BINS;
    const buckets = new Array(BINS).fill(0);
    for (const n of nums) {
      let i = Math.floor((n - min) / step);
      if (i >= BINS) i = BINS - 1;
      if (i < 0) i = 0;
      buckets[i]++;
    }
    const bars = buckets.map((c, i) => ({ label: `${fmtNum(min + i * step)}–${fmtNum(min + (i + 1) * step)}`, count: c }));
    return { ...base, kind: 'bars', bars, note: `avg ${fmtNum(avg)}` };
  }

  if (group === 'date' || group === 'timestamp' || group === 'datetime') {
    const dates: Date[] = [];
    for (const v of nonNull) { const d = new Date(v as any); if (!isNaN(d.getTime())) dates.push(d); }
    if (dates.length === 0) return { ...base, kind: 'kpi', bars: [], note: 'values' };
    let mn = Infinity, mx = -Infinity;
    for (const d of dates) { const t = d.getTime(); if (t < mn) mn = t; if (t > mx) mx = t; }
    const grain = dateGrain(o, (mx - mn) / 864e5);
    const buckets = new Map<string, number>();
    for (const d of dates) { const k = bucketLabel(d, grain); buckets.set(k, (buckets.get(k) || 0) + 1); }
    const bars = [...buckets.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([label, count]) => ({ label, count }));
    return { ...base, kind: 'bars', bars };
  }

  if (group === 'geo') return { ...base, kind: 'kpi', bars: [], note: 'located' };
  if (group === 'json' || group === 'array' || group === 'binary') return { ...base, kind: 'kpi', bars: [], note: 'values' };

  // string / identity / unknown → top values by count
  const counts = new Map<string, number>();
  for (const v of nonNull) {
    const k = String(v);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const bars = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({ label, count }));
  return { ...base, kind: 'bars', bars };
}

// ── Pretty date axis labels — the ISO bucket keys sort chronologically; this
// turns them into human labels at render time (sort order is preserved). ──
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function prettyDateLabel(iso: string): string {
  if (/^\d{4}$/.test(iso)) return iso;
  let m = iso.match(/^(\d{4}) Q([1-4])$/); if (m) return `Q${m[2]} '${m[1].slice(2)}`;
  m = iso.match(/^(\d{4})-(\d{2})$/); if (m) return `${MON[+m[2] - 1]} '${m[1].slice(2)}`;
  m = iso.match(/^(\d{4})-W(\d{2})$/); if (m) return `Wk ${+m[2]} '${m[1].slice(2)}`;
  m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/); if (m) return `${MON[+m[2] - 1]} ${+m[3]} '${m[1].slice(2)}`;
  return iso;
}

// ── Grouped distribution (a histogram stacked by a second property) ────────
export interface GroupedChart {
  xLabels: string[];
  series: { key: string; counts: number[] }[];
  total: number;
  approximate: boolean;
}

const isEmpty = (v: any) => v === null || v === undefined || v === '';

// Each input value → its x-bucket label, plus the ordered axis labels. Reuses
// the same binning/grain logic as buildPropertyChart.
function bucketize(dataType: string, values: any[], o: ChartOpts): { keys: (string | null)[]; order: string[] } {
  const group = getCompatGroup(dataType);
  const keys: (string | null)[] = new Array(values.length).fill(null);

  if (group === 'numeric' || group === 'decimal') {
    const nums = values.map(toNum);
    const valid = nums.filter((n): n is number => n !== null);
    if (valid.length === 0) return { keys, order: [] };
    const min = Math.min(...valid), max = Math.max(...valid);
    if (min === max) { const lbl = fmtNum(min); for (let i = 0; i < values.length; i++) if (nums[i] !== null) keys[i] = lbl; return { keys, order: [lbl] }; }
    const BINS = numBins(o, valid.length);
    const step = (max - min) / BINS;
    const order = Array.from({ length: BINS }, (_, i) => `${fmtNum(min + i * step)}–${fmtNum(min + (i + 1) * step)}`);
    for (let i = 0; i < values.length; i++) { const n = nums[i]; if (n === null) continue; let bi = Math.floor((n - min) / step); if (bi >= BINS) bi = BINS - 1; if (bi < 0) bi = 0; keys[i] = order[bi]; }
    return { keys, order };
  }

  if (group === 'date' || group === 'timestamp' || group === 'datetime') {
    const dates = values.map(v => { const d = new Date(v as any); return isNaN(d.getTime()) ? null : d; });
    const valid = dates.filter((d): d is Date => d !== null);
    if (valid.length === 0) return { keys, order: [] };
    let mn = Infinity, mx = -Infinity;
    for (const d of valid) { const t = d.getTime(); if (t < mn) mn = t; if (t > mx) mx = t; }
    const grain = dateGrain(o, (mx - mn) / 864e5);
    const seen = new Set<string>();
    for (let i = 0; i < values.length; i++) { const d = dates[i]; if (!d) continue; const k = bucketLabel(d, grain); keys[i] = k; seen.add(k); }
    return { keys, order: [...seen].sort((a, b) => a.localeCompare(b)) };
  }

  // categorical (string / boolean / unknown) — value itself, ordered by frequency
  const counts = new Map<string, number>();
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (isEmpty(v)) continue;
    const k = String(v);
    keys[i] = k;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return { keys, order: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]) };
}

export function buildGroupedChart(
  dataType: string, xValues: any[], groupValues: any[], o: ChartOpts = {}, groupLimit = 6,
): GroupedChart {
  const { keys, order } = bucketize(dataType, xValues, o);
  const group = getCompatGroup(dataType);
  const continuous = group === 'numeric' || group === 'decimal' || group === 'date' || group === 'timestamp' || group === 'datetime';
  const xLabels = continuous ? order : order.slice(0, 12);
  const xSet = new Set(xLabels);

  const gCounts = new Map<string, number>();
  for (let i = 0; i < groupValues.length; i++) {
    if (keys[i] === null || !xSet.has(keys[i] as string) || isEmpty(groupValues[i])) continue;
    const gk = String(groupValues[i]);
    gCounts.set(gk, (gCounts.get(gk) || 0) + 1);
  }
  const topGroups = [...gCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, groupLimit).map(e => e[0]);
  const gSet = new Set(topGroups);
  const seriesKeys = gCounts.size > topGroups.length ? [...topGroups, 'Other'] : topGroups;

  const xi = new Map(xLabels.map((l, i) => [l, i] as const));
  const si = new Map(seriesKeys.map((k, i) => [k, i] as const));
  const matrix = seriesKeys.map(() => new Array(xLabels.length).fill(0));
  let total = 0;
  for (let i = 0; i < xValues.length; i++) {
    const xk = keys[i];
    if (xk === null || !xSet.has(xk) || isEmpty(groupValues[i])) continue;
    const raw = String(groupValues[i]);
    const gk = gSet.has(raw) ? raw : 'Other';
    const xIdx = xi.get(xk), sIdx = si.get(gk);
    if (xIdx !== undefined && sIdx !== undefined) { matrix[sIdx][xIdx]++; total++; }
  }
  return { xLabels, series: seriesKeys.map((key, i) => ({ key, counts: matrix[i] })), total, approximate: !!o.approximate };
}
