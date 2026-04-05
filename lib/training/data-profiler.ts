// lib/training/data-profiler.ts
/**
 * Data Profiler — Analyze dataset before training.
 *
 * Computes per-column statistics, correlation matrix, class balance,
 * and generates actionable recommendations.
 * Uses simple-statistics for all computations.
 */

import {
  mean, median, standardDeviation, min, max,
  quantile, sampleCorrelation,
} from 'simple-statistics';

// ============================================================================
// TYPES
// ============================================================================

export interface ColumnProfile {
  name: string;
  type: 'numeric' | 'categorical' | 'datetime' | 'text' | 'boolean';
  count: number;
  nullCount: number;
  nullRate: number;
  cardinality: number;
  // Numeric stats
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
  stddev?: number;
  q25?: number;
  q75?: number;
  skewness?: number;
  // Categorical stats
  topValues?: Array<{ value: string; count: number; pct: number }>;
  // Histogram (numeric)
  histogram?: Array<{ bin: string; count: number }>;
}

export interface CorrelationEntry {
  col1: string;
  col2: string;
  value: number;
}

export interface ClassBalance {
  labels: string[];
  counts: number[];
  ratios: number[];
  imbalanceRatio: number;  // max/min class ratio
  isImbalanced: boolean;
}

export interface DataRecommendation {
  type: 'warning' | 'info' | 'suggestion';
  column?: string;
  code: string;
  message: string;
}

export interface DataProfile {
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  correlations: CorrelationEntry[];
  classBalance?: ClassBalance;
  recommendations: DataRecommendation[];
  profiledAt: string;
}

// ============================================================================
// HELPERS
// ============================================================================

function detectType(values: any[]): ColumnProfile['type'] {
  const nonNull = values.filter(v => v !== null && v !== undefined && v !== '');
  if (nonNull.length === 0) return 'text';

  // Boolean check
  const boolSet = new Set(nonNull.map(v => String(v).toLowerCase()));
  if (boolSet.size <= 2 && [...boolSet].every(v => ['true', 'false', '0', '1', 'yes', 'no'].includes(v))) {
    return 'boolean';
  }

  // Datetime check
  const dateSample = nonNull.slice(0, 20);
  const dateCount = dateSample.filter(v => {
    if (typeof v !== 'string') return false;
    const d = new Date(v);
    return !isNaN(d.getTime()) && v.length > 6;
  }).length;
  if (dateCount > dateSample.length * 0.8) return 'datetime';

  // Numeric check
  const numCount = nonNull.filter(v => !isNaN(Number(v))).length;
  if (numCount > nonNull.length * 0.9) return 'numeric';

  // High cardinality text vs categorical
  const unique = new Set(nonNull.map(String));
  if (unique.size > Math.min(50, nonNull.length * 0.5)) return 'text';

  return 'categorical';
}

function computeSkewness(values: number[]): number {
  if (values.length < 3) return 0;
  const m = mean(values);
  const s = standardDeviation(values);
  if (s === 0) return 0;
  const n = values.length;
  const sum = values.reduce((acc, v) => acc + ((v - m) / s) ** 3, 0);
  return (n / ((n - 1) * (n - 2))) * sum;
}

function buildHistogram(values: number[], bins: number = 10): Array<{ bin: string; count: number }> {
  if (values.length === 0) return [];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  if (lo === hi) return [{ bin: String(lo), count: values.length }];

  const step = (hi - lo) / bins;
  const buckets = new Array(bins).fill(0);
  for (const v of values) {
    const idx = Math.min(Math.floor((v - lo) / step), bins - 1);
    buckets[idx]++;
  }

  return buckets.map((count, i) => ({
    bin: `${(lo + i * step).toFixed(1)}–${(lo + (i + 1) * step).toFixed(1)}`,
    count,
  }));
}

// ============================================================================
// MAIN
// ============================================================================

export function profileDataset(
  rows: Record<string, any>[],
  config?: { targetColumn?: string; mlTask?: string },
): DataProfile {
  if (rows.length === 0) {
    return {
      rowCount: 0, columnCount: 0, columns: [], correlations: [],
      recommendations: [{ type: 'warning', code: 'no_data', message: 'Dataset is empty' }],
      profiledAt: new Date().toISOString(),
    };
  }

  const colNames = Object.keys(rows[0]);
  const recommendations: DataRecommendation[] = [];

  // ── Per-column profiling ──
  const columns: ColumnProfile[] = colNames.map(name => {
    const rawValues = rows.map(r => r[name]);
    const nonNull = rawValues.filter(v => v !== null && v !== undefined && v !== '');
    const nullCount = rawValues.length - nonNull.length;
    const nullRate = rawValues.length > 0 ? nullCount / rawValues.length : 0;
    const type = detectType(rawValues);
    const cardinality = new Set(nonNull.map(String)).size;

    const profile: ColumnProfile = {
      name, type, count: rawValues.length, nullCount, nullRate, cardinality,
    };

    if (type === 'numeric') {
      const nums = nonNull.map(Number).filter(v => !isNaN(v));
      if (nums.length > 0) {
        profile.min = min(nums);
        profile.max = max(nums);
        profile.mean = mean(nums);
        profile.median = median(nums);
        profile.stddev = standardDeviation(nums);
        profile.q25 = quantile(nums, 0.25);
        profile.q75 = quantile(nums, 0.75);
        profile.skewness = computeSkewness(nums);
        profile.histogram = buildHistogram(nums, 10);
      }
    }

    if (type === 'categorical' || type === 'boolean') {
      const freq = new Map<string, number>();
      nonNull.forEach(v => {
        const k = String(v);
        freq.set(k, (freq.get(k) || 0) + 1);
      });
      const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1]);
      profile.topValues = sorted.slice(0, 10).map(([value, count]) => ({
        value, count, pct: nonNull.length > 0 ? count / nonNull.length : 0,
      }));
    }

    // Recommendations
    if (nullRate > 0.15) {
      recommendations.push({
        type: 'warning', column: name, code: 'high_nulls',
        message: `${name} has ${(nullRate * 100).toFixed(0)}% null values`,
      });
    }
    if (type === 'categorical' && cardinality > 20) {
      recommendations.push({
        type: 'suggestion', column: name, code: 'high_cardinality',
        message: `${name} has ${cardinality} unique values — consider grouping`,
      });
    }
    if (type === 'numeric' && profile.stddev === 0) {
      recommendations.push({
        type: 'warning', column: name, code: 'zero_variance',
        message: `${name} has zero variance — consider removing`,
      });
    }

    return profile;
  });

  // ── Correlation matrix (numeric columns only) ──
  const numericCols = columns.filter(c => c.type === 'numeric');
  const correlations: CorrelationEntry[] = [];

  for (let i = 0; i < numericCols.length; i++) {
    for (let j = i + 1; j < numericCols.length; j++) {
      const col1 = numericCols[i].name;
      const col2 = numericCols[j].name;
      const v1 = rows.map(r => Number(r[col1])).filter(v => !isNaN(v));
      const v2 = rows.map(r => Number(r[col2])).filter(v => !isNaN(v));
      const len = Math.min(v1.length, v2.length);
      if (len >= 3) {
        try {
          const corr = sampleCorrelation(v1.slice(0, len), v2.slice(0, len));
          if (!isNaN(corr)) {
            correlations.push({ col1, col2, value: corr });
            if (Math.abs(corr) > 0.9) {
              recommendations.push({
                type: 'info', code: 'high_correlation',
                message: `${col1} and ${col2} are highly correlated (${corr.toFixed(2)}) — consider dropping one`,
              });
            }
          }
        } catch { /* skip if correlation fails */ }
      }
    }
  }

  // ── Class balance (classification only) ──
  let classBalance: ClassBalance | undefined;
  if (config?.targetColumn && config?.mlTask === 'classification') {
    const targetVals = rows.map(r => String(r[config.targetColumn!] ?? 'NULL'));
    const freq = new Map<string, number>();
    targetVals.forEach(v => freq.set(v, (freq.get(v) || 0) + 1));

    const labels = [...freq.keys()];
    const counts = labels.map(l => freq.get(l) || 0);
    const total = counts.reduce((s, c) => s + c, 0);
    const ratios = counts.map(c => total > 0 ? c / total : 0);
    const maxCount = Math.max(...counts);
    const minCount = Math.min(...counts);
    const imbalanceRatio = minCount > 0 ? maxCount / minCount : Infinity;
    const isImbalanced = imbalanceRatio > 3;

    classBalance = { labels, counts, ratios, imbalanceRatio, isImbalanced };

    if (isImbalanced) {
      recommendations.push({
        type: 'warning', column: config.targetColumn, code: 'class_imbalance',
        message: `Class imbalance detected (${imbalanceRatio.toFixed(1)}:1 ratio) — may affect model performance`,
      });
    }
  }

  // ── General recommendations ──
  if (rows.length < 50) {
    recommendations.push({
      type: 'warning', code: 'small_dataset',
      message: `Only ${rows.length} rows — results may not generalize well`,
    });
  }

  return {
    rowCount: rows.length,
    columnCount: colNames.length,
    columns,
    correlations,
    classBalance,
    recommendations,
    profiledAt: new Date().toISOString(),
  };
}
