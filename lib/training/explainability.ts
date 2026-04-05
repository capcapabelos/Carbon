// lib/training/explainability.ts
/**
 * Explainability — Correlation matrix, partial dependence,
 * per-prediction explanations, class balance.
 */

import { sampleCorrelation } from 'simple-statistics';

// ============================================================================
// CORRELATION MATRIX
// ============================================================================

export interface CorrelationMatrix {
  features: string[];
  matrix: number[][];  // [i][j] = correlation between feature i and j
}

export function computeCorrelationMatrix(
  X: number[][], featureNames: string[],
): CorrelationMatrix {
  const n = featureNames.length;
  const matrix: number[][] = Array.from({ length: n }, () => new Array(n).fill(0));

  for (let i = 0; i < n; i++) {
    matrix[i][i] = 1;
    for (let j = i + 1; j < n; j++) {
      const col1 = X.map(row => row[i]);
      const col2 = X.map(row => row[j]);
      try {
        const corr = sampleCorrelation(col1, col2);
        matrix[i][j] = isNaN(corr) ? 0 : corr;
        matrix[j][i] = matrix[i][j];
      } catch {
        matrix[i][j] = 0;
        matrix[j][i] = 0;
      }
    }
  }

  return { features: featureNames, matrix };
}

// ============================================================================
// PARTIAL DEPENDENCE
// ============================================================================

export interface PartialDependenceResult {
  feature: string;
  values: number[];
  predictions: number[];
}

export function computePartialDependence(
  predict: (x: number[][]) => number[],
  X: number[][],
  featureIndex: number,
  featureName: string,
  gridSize: number = 20,
): PartialDependenceResult {
  // Get range of the feature
  const col = X.map(row => row[featureIndex]);
  const lo = Math.min(...col);
  const hi = Math.max(...col);
  if (lo === hi) return { feature: featureName, values: [lo], predictions: [predict(X)[0]] };

  const step = (hi - lo) / (gridSize - 1);
  const gridValues = Array.from({ length: gridSize }, (_, i) => lo + i * step);
  const predictions: number[] = [];

  for (const val of gridValues) {
    // Replace the feature column with the grid value for all rows
    const modified = X.map(row => {
      const r = [...row];
      r[featureIndex] = val;
      return r;
    });
    const preds = predict(modified);
    // Average prediction across all rows
    predictions.push(preds.reduce((s, v) => s + v, 0) / preds.length);
  }

  return { feature: featureName, values: gridValues, predictions };
}

// ============================================================================
// PER-PREDICTION EXPLANATION (Leave-one-out at median baseline)
// ============================================================================

export interface PredictionExplanation {
  prediction: number;
  baseline: number;
  contributions: Array<{ feature: string; value: number; contribution: number }>;
}

export function explainPrediction(
  predict: (x: number[][]) => number[],
  X: number[][],
  inputRow: number[],
  featureNames: string[],
): PredictionExplanation {
  // Baseline: predict with all features at their median
  const medians = featureNames.map((_, j) => {
    const col = X.map(row => row[j]).sort((a, b) => a - b);
    return col[Math.floor(col.length / 2)];
  });

  const baseline = predict([medians])[0];
  const fullPred = predict([inputRow])[0];

  // Leave-one-out: for each feature, replace it with its median and measure change
  const contributions = featureNames.map((name, j) => {
    const modified = [...inputRow];
    modified[j] = medians[j];
    const modPred = predict([modified])[0];
    return {
      feature: name,
      value: inputRow[j],
      contribution: fullPred - modPred,  // Positive = this feature pushes prediction up
    };
  });

  // Sort by absolute contribution
  contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  return { prediction: fullPred, baseline, contributions };
}

// ============================================================================
// CLASS BALANCE
// ============================================================================

export interface ClassBalanceResult {
  labels: string[];
  counts: number[];
  ratios: number[];
  total: number;
  imbalanceRatio: number;
}

export function computeClassBalance(
  y: number[],
  classLabels?: string[],
): ClassBalanceResult {
  const freq = new Map<number, number>();
  y.forEach(v => freq.set(v, (freq.get(v) || 0) + 1));

  const classes = [...freq.keys()].sort((a, b) => a - b);
  const counts = classes.map(c => freq.get(c) || 0);
  const total = counts.reduce((s, c) => s + c, 0);
  const ratios = counts.map(c => total > 0 ? c / total : 0);
  const maxC = Math.max(...counts);
  const minC = Math.min(...counts);

  const labels = classLabels
    ? classes.map(c => classLabels[c] || String(c))
    : classes.map(String);

  return {
    labels,
    counts,
    ratios,
    total,
    imbalanceRatio: minC > 0 ? maxC / minC : Infinity,
  };
}
