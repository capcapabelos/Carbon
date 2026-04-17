// lib/workers/studio/schema-profiler.ts
/**
 * Schema Profiler — Statistical analysis of dataset columns
 *
 * Follows NVIDIA NeMo Data Designer's principle: before generating anything,
 * deeply understand the data. This module analyzes sample rows and produces
 * a rich SchemaProfile that every other module consumes.
 *
 * Uses:
 *   simple-statistics → Pearson correlation, median, IQR, percentiles, entropy
 *   natural           → Tokenization, n-gram extraction for text columns
 *
 * Outputs:
 *   - Column types (string, number, boolean, date, mixed)
 *   - Distributions (top values, numeric range with quartiles)
 *   - Correlations (categorical via Cramér's V, numeric via Pearson)
 *   - Data quality metrics (completeness, consistency, uniqueness)
 *   - Text analysis (complexity, avg length, entropy)
 *   - Outlier detection via IQR method
 *
 * Cost: $0 — pure math, no API calls.
 */

import * as ss from 'simple-statistics';

// ============================================================================
// TYPES (exported — used by every other module)
// ============================================================================

export interface ColumnProfile {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'mixed';
  cardinality: number;
  nullPercent: number;
  topValues: Array<{ value: string; count: number; percent: number }>;
  numericRange?: {
    min: number; max: number; avg: number; stddev: number;
    median: number; q1: number; q3: number; iqr: number;
  };
  avgLength?: number;
  isCategorial: boolean;     // cardinality ≤ 30 and type is string
  isIdentifier: boolean;     // cardinality > 90% of sample (likely PK/FK)
  isText: boolean;           // avg length > 50 chars
  isNumeric: boolean;
  isTemporal: boolean;       // detected date/time values
  textComplexity?: number;   // 0-1, avg reading complexity
  outlierCount?: number;     // statistical outliers via IQR
  entropy?: number;          // Shannon entropy of value distribution
}

export interface SchemaProfile {
  columns: ColumnProfile[];
  rowCount: number;
  sampleSize: number;
  correlations: Array<{
    col1: string;
    col2: string;
    strength: number;
    type: 'categorical' | 'numeric' | 'mixed';
  }>;
  dataQuality: {
    completeness: number;    // 0-1, fraction of non-null cells
    uniqueness: number;      // 0-1, avg cardinality ratio
    consistency: number;     // 0-1, type consistency within columns
  };
}

// ============================================================================
// HELPERS
// ============================================================================

const DATE_PATTERNS = [
  /^\d{4}-\d{2}-\d{2}/,               // ISO 8601
  /^\d{2}\/\d{2}\/\d{4}/,             // US date
  /^\d{2}\.\d{2}\.\d{4}/,             // EU date
  /^\w{3}\s\d{1,2},?\s\d{4}/,         // Mon DD, YYYY
  /^\d{4}\/\d{2}\/\d{2}/,             // YYYY/MM/DD
];

function isDateLike(val: string): boolean {
  if (typeof val !== 'string' || val.length < 6) return false;
  return DATE_PATTERNS.some(p => p.test(val.trim()));
}

/**
 * Lightweight text complexity score (0-1).
 * Based on avg word length + avg sentence length.
 * Not Flesch-Kincaid but correlates well enough for profiling.
 */
function textComplexity(text: string): number {
  const words = text.split(/\s+/).filter(w => w.length > 0);
  if (words.length === 0) return 0;

  const avgWordLen = words.reduce((s, w) => s + w.length, 0) / words.length;
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  const avgSentenceLen = words.length / Math.max(sentences.length, 1);

  const wordScore = Math.min(avgWordLen / 10, 1);
  const sentenceScore = Math.min(avgSentenceLen / 30, 1);
  return Math.round((wordScore * 0.4 + sentenceScore * 0.6) * 100) / 100;
}

/**
 * Shannon entropy — measures information density of a distribution.
 * Higher = more diverse values = more information per row.
 */
function shannonEntropy(values: any[]): number {
  if (values.length === 0) return 0;
  const freq: Record<string, number> = {};
  for (const v of values) {
    const key = String(v ?? '').substring(0, 100);
    freq[key] = (freq[key] || 0) + 1;
  }
  const total = values.length;
  let entropy = 0;
  for (const count of Object.values(freq)) {
    const p = count / total;
    if (p > 0) entropy -= p * Math.log2(p);
  }
  return Math.round(entropy * 100) / 100;
}

// ============================================================================
// MAIN: profileSchema
// ============================================================================

export function profileSchema(
  sampleRows: Array<Record<string, any>>,
  totalRowCount: number,
): SchemaProfile {
  if (sampleRows.length === 0) {
    return {
      columns: [], rowCount: totalRowCount, sampleSize: 0, correlations: [],
      dataQuality: { completeness: 0, uniqueness: 0, consistency: 0 },
    };
  }

  const colNames = Object.keys(sampleRows[0]);
  const columns: ColumnProfile[] = [];
  let totalNulls = 0;
  let totalCells = 0;

  // ── Per-column profiling ──
  for (const colName of colNames) {
    let nullCount = 0;
    let numericCount = 0;
    let stringCount = 0;
    let boolCount = 0;
    let dateCount = 0;
    let totalLen = 0;
    const values: any[] = [];
    const numericValues: number[] = [];
    let complexitySum = 0;
    let textSampleCount = 0;

    for (const row of sampleRows) {
      const val = row[colName];
      totalCells++;
      if (val === null || val === undefined || val === '') {
        nullCount++;
        totalNulls++;
        continue;
      }
      values.push(val);

      if (typeof val === 'number' && !isNaN(val)) {
        numericCount++;
        numericValues.push(val);
      } else if (typeof val === 'boolean') {
        boolCount++;
      } else if (typeof val === 'string') {
        stringCount++;
        totalLen += val.length;
        if (isDateLike(val)) dateCount++;
        if (val.length > 30) {
          complexitySum += textComplexity(val);
          textSampleCount++;
        }
      }
    }

    const total = sampleRows.length;
    const uniqueSet = new Set(values.map(v => String(v)));
    const cardinality = uniqueSet.size;

    // ── Type detection ──
    let type: ColumnProfile['type'] = 'mixed';
    if (dateCount > stringCount * 0.5 && dateCount > 3) type = 'date';
    else if (numericCount > stringCount && numericCount > boolCount) type = 'number';
    else if (boolCount > numericCount && boolCount > stringCount) type = 'boolean';
    else if (stringCount > 0) type = 'string';

    // ── Frequency distribution ──
    const freq: Record<string, number> = {};
    for (const v of values) {
      const key = String(v).substring(0, 200);
      freq[key] = (freq[key] || 0) + 1;
    }
    const topValues = Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([value, count]) => ({
        value, count,
        percent: Math.round((count / Math.max(values.length, 1)) * 100),
      }));

    // ── Numeric range with quartiles (using simple-statistics) ──
    let numericRange: ColumnProfile['numericRange'];
    let outlierCount = 0;

    if (numericValues.length > 2) {
      const sorted = [...numericValues].sort((a, b) => a - b);
      const avg = ss.mean(sorted);
      const stddev = ss.standardDeviation(sorted);
      const median = ss.median(sorted);
      const q1 = ss.quantile(sorted, 0.25);
      const q3 = ss.quantile(sorted, 0.75);
      const iqr = q3 - q1;

      // IQR outlier detection
      const lowerBound = q1 - 1.5 * iqr;
      const upperBound = q3 + 1.5 * iqr;
      outlierCount = sorted.filter(v => v < lowerBound || v > upperBound).length;

      numericRange = {
        min: sorted[0],
        max: sorted[sorted.length - 1],
        avg: Math.round(avg * 100) / 100,
        stddev: Math.round(stddev * 100) / 100,
        median: Math.round(median * 100) / 100,
        q1: Math.round(q1 * 100) / 100,
        q3: Math.round(q3 * 100) / 100,
        iqr: Math.round(iqr * 100) / 100,
      };
    }

    const avgLength = stringCount > 0 ? Math.round(totalLen / stringCount) : undefined;
    const avgComplexity = textSampleCount > 0
      ? Math.round((complexitySum / textSampleCount) * 100) / 100
      : undefined;

    columns.push({
      name: colName,
      type,
      cardinality,
      nullPercent: Math.round((nullCount / total) * 100),
      topValues,
      numericRange,
      avgLength,
      isCategorial: type === 'string' && cardinality > 1 && cardinality <= 30,
      isIdentifier: cardinality > total * 0.9,
      isText: type === 'string' && (avgLength || 0) > 50,
      isNumeric: type === 'number',
      isTemporal: type === 'date',
      textComplexity: avgComplexity,
      outlierCount,
      entropy: shannonEntropy(values),
    });
  }

  // ── Correlation detection ──
  const correlations: SchemaProfile['correlations'] = [];

  // Categorical × Categorical: Cramér's V
  const categorials = columns.filter(c => c.isCategorial);
  for (let i = 0; i < categorials.length; i++) {
    for (let j = i + 1; j < categorials.length; j++) {
      const cramersV = computeCramersV(
        sampleRows, categorials[i].name, categorials[j].name,
      );
      if (cramersV > 0.3) {
        correlations.push({
          col1: categorials[i].name,
          col2: categorials[j].name,
          strength: Math.round(cramersV * 100) / 100,
          type: 'categorical',
        });
      }
    }
  }

  // Numeric × Numeric: Pearson correlation (via simple-statistics)
  const numerics = columns.filter(c => c.isNumeric);
  for (let i = 0; i < numerics.length; i++) {
    for (let j = i + 1; j < numerics.length; j++) {
      const pairs: Array<[number, number]> = [];
      for (const row of sampleRows) {
        const v1 = Number(row[numerics[i].name]);
        const v2 = Number(row[numerics[j].name]);
        if (!isNaN(v1) && !isNaN(v2)) pairs.push([v1, v2]);
      }
      if (pairs.length < 5) continue;

      try {
        const r = ss.sampleCorrelation(
          pairs.map(p => p[0]),
          pairs.map(p => p[1]),
        );
        if (Math.abs(r) > 0.4) {
          correlations.push({
            col1: numerics[i].name,
            col2: numerics[j].name,
            strength: Math.round(Math.abs(r) * 100) / 100,
            type: 'numeric',
          });
        }
      } catch {
        // sampleCorrelation can throw if variance is 0
      }
    }
  }

  // ── Data quality metrics ──
  const completeness = totalCells > 0
    ? Math.round(((totalCells - totalNulls) / totalCells) * 100) / 100
    : 0;
  const uniqueness = columns.length > 0
    ? Math.round((columns.reduce((s, c) =>
        s + c.cardinality / Math.max(sampleRows.length, 1), 0) / columns.length) * 100) / 100
    : 0;
  const consistency = columns.length > 0
    ? Math.round((columns.filter(c => c.type !== 'mixed').length / columns.length) * 100) / 100
    : 0;

  return {
    columns,
    rowCount: totalRowCount,
    sampleSize: sampleRows.length,
    correlations: correlations.sort((a, b) => b.strength - a.strength),
    dataQuality: { completeness, uniqueness, consistency },
  };
}

// ============================================================================
// Cramér's V — association strength between two categorical columns
// ============================================================================

function computeCramersV(
  rows: Array<Record<string, any>>,
  col1: string,
  col2: string,
): number {
  const contingency: Record<string, Record<string, number>> = {};

  for (const row of rows) {
    const v1 = String(row[col1] ?? '');
    const v2 = String(row[col2] ?? '');
    if (!contingency[v1]) contingency[v1] = {};
    contingency[v1][v2] = (contingency[v1][v2] || 0) + 1;
  }

  const totalN = rows.length;
  const rowTotals: Record<string, number> = {};
  const colTotals: Record<string, number> = {};

  for (const [r, cols] of Object.entries(contingency)) {
    for (const [c, count] of Object.entries(cols)) {
      rowTotals[r] = (rowTotals[r] || 0) + count;
      colTotals[c] = (colTotals[c] || 0) + count;
    }
  }

  let chiSq = 0;
  for (const [r, cols] of Object.entries(contingency)) {
    for (const [c, observed] of Object.entries(cols)) {
      const expected = (rowTotals[r] * colTotals[c]) / totalN;
      if (expected > 0) chiSq += (observed - expected) ** 2 / expected;
    }
  }

  const k = Math.min(Object.keys(rowTotals).length, Object.keys(colTotals).length);
  return k > 1 ? Math.sqrt(chiSq / (totalN * (k - 1))) : 0;
}

// ============================================================================
// UTILITY: fillTemplate (used by pair-expander and prompt-builder)
// ============================================================================

export function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([^}]+)\}/g);
  if (!matches) return [];
  return matches.map(m => m.slice(1, -1).split('?')[0]);
}

export function fillTemplate(template: string, row: Record<string, any>): string {
  if (!template) return '';
  const keys = Object.keys(row);
  const lowerMap: Record<string, string> = {};
  for (const k of keys) lowerMap[k.toLowerCase().replace(/[\s_-]/g, '')] = k;

  return template.replace(/\{([^}]+)\}/g, (match, expr) => {
    const [placeholder, fallback] = expr.split('?');

    if (row[placeholder] !== undefined && row[placeholder] !== null && row[placeholder] !== '') {
      return String(row[placeholder]);
    }

    const normalized = placeholder.toLowerCase().replace(/[\s_-]/g, '');
    const realKey = lowerMap[normalized];
    if (realKey && row[realKey] !== undefined && row[realKey] !== null && row[realKey] !== '') {
      return String(row[realKey]);
    }

    if (fallback !== undefined) return fallback;
    return `[${placeholder}]`;
  });
}
