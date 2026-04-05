// lib/training/classical-ml.ts
/**
 * Classical ML — Preprocess, train, evaluate.
 *
 * Pure JS implementation using mljs ecosystem.
 * Runs in Node.js serverless — no Python, no native deps.
 *
 * Supported algorithms:
 *   - Random Forest (classification + regression)
 *   - XGBoost / LightGBM → mapped to RF with higher nEstimators
 *   - Linear / Logistic Regression
 *   - K-Means clustering
 *   - Anomaly detection (distance-from-centroid)
 */

import {
  RandomForestClassifier,
  RandomForestRegression,
} from 'ml-random-forest';
// @ts-ignore — CJS module
import LogisticRegression from 'ml-logistic-regression';
// @ts-ignore — CJS module
import MultivariateLinearRegression from 'ml-regression-multivariate-linear';
import { kmeans } from 'ml-kmeans';

// ============================================================================
// TYPES
// ============================================================================

export type MLTask = 'classification' | 'regression' | 'forecasting' | 'anomaly-detection' | 'clustering';

export interface MLTrainingConfig {
  baseModel: string;       // 'random-forest' | 'xgboost' | 'lightgbm' | 'linear'
  mlTask: MLTask;
  targetColumn: string;
  featureColumns?: string[];
  timeColumn?: string;
  forecastHorizon?: number;
}

export interface MLMetrics {
  // Classification
  accuracy?: number;
  precision?: number;
  recall?: number;
  f1?: number;
  confusion_matrix?: number[][];
  // Regression / Forecasting
  rmse?: number;
  mae?: number;
  r2?: number;
  mape?: number;
  // Clustering
  cluster_count?: number;
  cluster_sizes?: number[];
  inertia?: number;
  // Anomaly detection
  anomaly_count?: number;
  anomaly_percentage?: number;
  // General
  feature_importance: Array<{ name: string; score: number }>;
  train_size: number;
  test_size: number;
  training_time_ms: number;
}

// ============================================================================
// PREPROCESS
// ============================================================================

interface PreprocessResult {
  X: number[][];
  y: number[];
  featureNames: string[];
  classLabels?: string[];  // For classification — maps index back to label
}

/**
 * Convert raw JSONB rows into numeric arrays.
 * - Numerics pass through
 * - Categoricals are integer-encoded
 * - Nulls are imputed (median for numeric, mode for categorical)
 */
export function preprocessDataset(
  rows: Record<string, any>[],
  config: MLTrainingConfig,
): PreprocessResult {
  if (rows.length === 0) throw new Error('No data rows');

  // Flatten if rows are wrapped (e.g. { data: { col1: val1, ... } })
  const firstRow = rows[0];
  if (firstRow && typeof firstRow === 'object' && Object.keys(firstRow).length === 1 && typeof Object.values(firstRow)[0] === 'object') {
    const wrapperKey = Object.keys(firstRow)[0];
    rows = rows.map(r => r[wrapperKey] || r);
  }

  // Filter out rows that aren't plain objects
  rows = rows.filter(r => r && typeof r === 'object' && !Array.isArray(r) && Object.keys(r).length > 0);
  if (rows.length === 0) throw new Error('No valid data rows after filtering');

  // Determine feature columns
  const allCols = Object.keys(rows[0]);
  const excludeCols = new Set([config.targetColumn, config.timeColumn].filter(Boolean));
  const featureCols = config.featureColumns?.length
    ? config.featureColumns.filter(c => !excludeCols.has(c))
    : allCols.filter(c => !excludeCols.has(c));

  // Detect column types
  const isNumeric = (col: string) => {
    const sample = rows.slice(0, 50).map(r => r[col]).filter(v => v !== null && v !== undefined && v !== '');
    return sample.length > 0 && sample.every(v => !isNaN(Number(v)));
  };

  const numericCols = new Set(featureCols.filter(isNumeric));

  // Build encoders for categorical columns
  const encoders = new Map<string, Map<string, number>>();
  for (const col of featureCols) {
    if (!numericCols.has(col)) {
      const uniqueVals = [...new Set(rows.map(r => String(r[col] ?? 'NULL')))];
      const map = new Map<string, number>();
      uniqueVals.forEach((v, i) => map.set(v, i));
      encoders.set(col, map);
    }
  }

  // Compute imputation values
  const medians = new Map<string, number>();
  for (const col of featureCols) {
    if (numericCols.has(col)) {
      const vals = rows.map(r => Number(r[col])).filter(v => !isNaN(v));
      vals.sort((a, b) => a - b);
      medians.set(col, vals.length > 0 ? vals[Math.floor(vals.length / 2)] : 0);
    }
  }

  const modes = new Map<string, string>();
  for (const col of featureCols) {
    if (!numericCols.has(col)) {
      const freq = new Map<string, number>();
      rows.forEach(r => {
        const v = String(r[col] ?? 'NULL');
        freq.set(v, (freq.get(v) || 0) + 1);
      });
      let maxV = 'NULL', maxC = 0;
      freq.forEach((c, v) => { if (c > maxC) { maxC = c; maxV = v; } });
      modes.set(col, maxV);
    }
  }

  // Build X matrix
  const X: number[][] = rows.map(row => {
    return featureCols.map(col => {
      const raw = row[col];
      if (numericCols.has(col)) {
        const v = Number(raw);
        return isNaN(v) ? (medians.get(col) || 0) : v;
      }
      const encoder = encoders.get(col)!;
      const key = String(raw ?? modes.get(col) ?? 'NULL');
      return encoder.get(key) ?? 0;
    });
  });

  // Build y vector
  let y: number[];
  let classLabels: string[] | undefined;

  if (config.mlTask === 'clustering' || config.mlTask === 'anomaly-detection') {
    y = [];
  } else {
    const targetIsNumeric = isNumeric(config.targetColumn);
    if (targetIsNumeric) {
      y = rows.map(r => {
        const v = Number(r[config.targetColumn]);
        return isNaN(v) ? 0 : v;
      });
    } else {
      // Classification — encode target
      const uniqueLabels = [...new Set(rows.map(r => String(r[config.targetColumn] ?? 'NULL')))];
      classLabels = uniqueLabels;
      const labelMap = new Map<string, number>();
      uniqueLabels.forEach((l, i) => labelMap.set(l, i));
      y = rows.map(r => labelMap.get(String(r[config.targetColumn] ?? 'NULL')) ?? 0);
    }
  }

  return { X, y, featureNames: featureCols, classLabels };
}

// ============================================================================
// TRAIN/TEST SPLIT
// ============================================================================

function shuffleSplit(
  X: number[][], y: number[], testRatio: number, seed: number = 42,
): { xTrain: number[][]; xTest: number[][]; yTrain: number[]; yTest: number[] } {
  const n = X.length;
  const indices = Array.from({ length: n }, (_, i) => i);

  // Seeded Fisher-Yates shuffle
  let s = seed;
  const rand = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const splitIdx = Math.floor(n * (1 - testRatio));
  const trainIdx = indices.slice(0, splitIdx);
  const testIdx = indices.slice(splitIdx);

  return {
    xTrain: trainIdx.map(i => X[i]),
    xTest: testIdx.map(i => X[i]),
    yTrain: trainIdx.map(i => y[i]),
    yTest: testIdx.map(i => y[i]),
  };
}

function timeSeriesSplit(
  X: number[][], y: number[], horizon: number,
): { xTrain: number[][]; xTest: number[][]; yTrain: number[]; yTest: number[] } {
  const splitIdx = Math.max(1, X.length - horizon);
  return {
    xTrain: X.slice(0, splitIdx),
    xTest: X.slice(splitIdx),
    yTrain: y.slice(0, splitIdx),
    yTest: y.slice(splitIdx),
  };
}

// ============================================================================
// TRAIN
// ============================================================================

interface TrainResult {
  predictions: number[];
  featureImportance: Array<{ name: string; score: number }>;
  clusterLabels?: number[];
  anomalyScores?: number[];
}

export function trainModel(
  xTrain: number[][], yTrain: number[],
  xTest: number[][], yTestArr: number[],
  config: MLTrainingConfig,
  featureNames: string[],
): TrainResult {
  const algo = config.baseModel;
  const task = config.mlTask;

  // ── Clustering ──
  if (task === 'clustering') {
    const k = Math.min(5, Math.max(2, Math.floor(Math.sqrt(xTrain.length / 2))));
    const allX = [...xTrain, ...xTest];
    const result = kmeans(allX, k, { seed: 42 });
    const centroids = result.centroids;

    // Feature importance via centroid variance per feature
    const importance = featureNames.map((name, fi) => {
      const centroidVals = centroids.map((c: number[]) => c[fi]);
      const mean = centroidVals.reduce((s: number, v: number) => s + v, 0) / centroidVals.length;
      const variance = centroidVals.reduce((s: number, v: number) => s + (v - mean) ** 2, 0) / centroidVals.length;
      return { name, score: variance };
    });
    const maxImp = Math.max(...importance.map(i => i.score), 1e-10);
    importance.forEach(i => { i.score = i.score / maxImp; });

    return {
      predictions: [],
      featureImportance: importance.sort((a, b) => b.score - a.score),
      clusterLabels: result.clusters,
    };
  }

  // ── Anomaly Detection ──
  if (task === 'anomaly-detection') {
    const k = Math.min(5, Math.max(2, Math.floor(Math.sqrt(xTrain.length / 2))));
    const result = kmeans(xTrain, k, { seed: 42 });
    const centroids = result.centroids;

    // Score each point by distance to nearest centroid
    const allX = [...xTrain, ...xTest];
    const distances = allX.map(point => {
      return Math.min(...centroids.map((c: number[]) =>
        Math.sqrt(point.reduce((sum, v, i) => sum + (v - c[i]) ** 2, 0))
      ));
    });

    const mean = distances.reduce((s, v) => s + v, 0) / distances.length;
    const std = Math.sqrt(distances.reduce((s, v) => s + (v - mean) ** 2, 0) / distances.length);
    const threshold = mean + 2 * std;

    const anomalyScores = distances.map(d => d > threshold ? 1 : 0);

    const importance = featureNames.map((name, fi) => {
      const centroidVals = centroids.map((c: number[]) => c[fi]);
      const cMean = centroidVals.reduce((s: number, v: number) => s + v, 0) / centroidVals.length;
      const cVar = centroidVals.reduce((s: number, v: number) => s + (v - cMean) ** 2, 0) / centroidVals.length;
      return { name, score: cVar };
    });
    const maxImp = Math.max(...importance.map(i => i.score), 1e-10);
    importance.forEach(i => { i.score = i.score / maxImp; });

    return {
      predictions: [],
      featureImportance: importance.sort((a, b) => b.score - a.score),
      anomalyScores,
    };
  }

  // ── Classification ──
  if (task === 'classification') {
    if (algo === 'linear') {
      const lr = new LogisticRegression({ numSteps: 1000, learningRate: 0.01 });
      lr.train(xTrain, yTrain);
      const predictions = lr.predict(xTest);
      // Coefficient-based importance
      const importance = computeLinearImportance(lr, featureNames);
      return { predictions, featureImportance: importance };
    }

    // Random Forest (also handles xgboost/lightgbm as approximation)
    const nEstimators = (algo === 'xgboost' || algo === 'lightgbm') ? 200 : 100;
    const rf = new RandomForestClassifier({
      nEstimators,
      maxFeatures: Math.max(1, Math.floor(Math.sqrt(featureNames.length))),
      seed: 42,
    });
    rf.train(xTrain, yTrain);
    const predictions = rf.predict(xTest);
    const importance = computeRFImportance(rf, xTest, yTestArr, featureNames);
    return { predictions, featureImportance: importance };
  }

  // ── Regression / Forecasting ──
  if (algo === 'linear') {
    const mlr = new MultivariateLinearRegression(xTrain, yTrain.map(v => [v]));
    const predictions = xTest.map(row => {
      const pred = mlr.predict(row);
      return Array.isArray(pred) ? pred[0] : pred;
    });
    const weights = mlr.weights || [];
    const importance = featureNames.map((name, i) => ({
      name,
      score: Math.abs(Array.isArray(weights[i]) ? weights[i][0] : (weights[i] || 0)),
    }));
    const maxW = Math.max(...importance.map(i => i.score), 1e-10);
    importance.forEach(i => { i.score = i.score / maxW; });
    return { predictions, featureImportance: importance.sort((a, b) => b.score - a.score) };
  }

  // Random Forest regression
  const nEstimators = (algo === 'xgboost' || algo === 'lightgbm') ? 200 : 100;
  const rf = new RandomForestRegression({
    nEstimators,
    maxFeatures: Math.max(1, Math.floor(featureNames.length / 3)),
    seed: 42,
  });
  rf.train(xTrain, yTrain);
  const predictions = rf.predict(xTest);
  const importance = computePermutationImportance(rf, xTest, yTestArr, featureNames, 'regression');
  return { predictions, featureImportance: importance };
}

// ── Helper: RF importance via permutation ──
function computePermutationImportance(
  model: any, xTest: number[][], yTest: number[], featureNames: string[], task: string,
): Array<{ name: string; score: number }> {
  const basePreds = model.predict(xTest);
  const baseScore = task === 'regression'
    ? -computeRMSE(yTest, basePreds)
    : computeAccuracy(yTest, basePreds);

  const importance = featureNames.map((name, fi) => {
    // Shuffle column fi
    const shuffled = xTest.map(row => [...row]);
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i][fi], shuffled[j][fi]] = [shuffled[j][fi], shuffled[i][fi]];
    }
    const permPreds = model.predict(shuffled);
    const permScore = task === 'regression'
      ? -computeRMSE(yTest, permPreds)
      : computeAccuracy(yTest, permPreds);
    return { name, score: Math.max(0, baseScore - permScore) };
  });

  const maxImp = Math.max(...importance.map(i => i.score), 1e-10);
  importance.forEach(i => { i.score = i.score / maxImp; });
  return importance.sort((a, b) => b.score - a.score);
}

function computeRFImportance(
  model: any, xTest: number[][], yTest: number[], featureNames: string[],
): Array<{ name: string; score: number }> {
  return computePermutationImportance(model, xTest, yTest, featureNames, 'classification');
}

function computeLinearImportance(
  model: any, featureNames: string[],
): Array<{ name: string; score: number }> {
  // LogisticRegression stores classifiers array
  const classifiers = model.classifiers || [];
  const importance = featureNames.map((name, i) => {
    let totalWeight = 0;
    for (const clf of classifiers) {
      const w = clf.weights?.[i] ?? clf.theta?.[i + 1] ?? 0;
      totalWeight += Math.abs(w);
    }
    return { name, score: totalWeight };
  });
  const maxW = Math.max(...importance.map(i => i.score), 1e-10);
  importance.forEach(i => { i.score = i.score / maxW; });
  return importance.sort((a, b) => b.score - a.score);
}

// ============================================================================
// EVALUATE
// ============================================================================

function computeAccuracy(yTrue: number[], yPred: number[]): number {
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) {
    if (Math.round(yPred[i]) === yTrue[i]) correct++;
  }
  return yTrue.length > 0 ? correct / yTrue.length : 0;
}

function computeRMSE(yTrue: number[], yPred: number[]): number {
  const mse = yTrue.reduce((s, v, i) => s + (v - yPred[i]) ** 2, 0) / yTrue.length;
  return Math.sqrt(mse);
}

export function evaluateModel(
  yTrue: number[], yPred: number[], task: MLTask,
  extra?: { clusterLabels?: number[]; anomalyScores?: number[]; allX?: number[][] },
): Omit<MLMetrics, 'train_size' | 'test_size' | 'training_time_ms'> {
  if (task === 'classification') {
    const nClasses = Math.max(...yTrue, ...yPred) + 1;
    const cm: number[][] = Array.from({ length: nClasses }, () => new Array(nClasses).fill(0));
    yTrue.forEach((t, i) => { cm[t][Math.round(yPred[i])] = (cm[t][Math.round(yPred[i])] || 0) + 1; });

    const accuracy = computeAccuracy(yTrue, yPred);

    // Per-class precision/recall
    let totalP = 0, totalR = 0, totalF1 = 0;
    for (let c = 0; c < nClasses; c++) {
      const tp = cm[c][c];
      const fp = cm.reduce((s, row) => s + row[c], 0) - tp;
      const fn = cm[c].reduce((s, v) => s + v, 0) - tp;
      const p = tp + fp > 0 ? tp / (tp + fp) : 0;
      const r = tp + fn > 0 ? tp / (tp + fn) : 0;
      const f = p + r > 0 ? 2 * p * r / (p + r) : 0;
      totalP += p; totalR += r; totalF1 += f;
    }

    return {
      accuracy,
      precision: nClasses > 0 ? totalP / nClasses : 0,
      recall: nClasses > 0 ? totalR / nClasses : 0,
      f1: nClasses > 0 ? totalF1 / nClasses : 0,
      confusion_matrix: cm,
      feature_importance: [],
    };
  }

  if (task === 'regression' || task === 'forecasting') {
    const n = yTrue.length;
    const rmse = computeRMSE(yTrue, yPred);
    const mae = yTrue.reduce((s, v, i) => s + Math.abs(v - yPred[i]), 0) / n;
    const yMean = yTrue.reduce((s, v) => s + v, 0) / n;
    const ssTot = yTrue.reduce((s, v) => s + (v - yMean) ** 2, 0);
    const ssRes = yTrue.reduce((s, v, i) => s + (v - yPred[i]) ** 2, 0);
    const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
    const mape = yTrue.reduce((s, v, i) => s + (v !== 0 ? Math.abs((v - yPred[i]) / v) : 0), 0) / n;

    return { rmse, mae, r2, mape, feature_importance: [] };
  }

  if (task === 'clustering' && extra?.clusterLabels) {
    const labels = extra.clusterLabels;
    const k = Math.max(...labels) + 1;
    const sizes = new Array(k).fill(0);
    labels.forEach(l => sizes[l]++);

    return {
      cluster_count: k,
      cluster_sizes: sizes,
      feature_importance: [],
    };
  }

  if (task === 'anomaly-detection' && extra?.anomalyScores) {
    const scores = extra.anomalyScores;
    const total = scores.length;
    const anomalies = scores.filter(s => s === 1).length;

    return {
      anomaly_count: anomalies,
      anomaly_percentage: total > 0 ? anomalies / total : 0,
      feature_importance: [],
    };
  }

  return { feature_importance: [] };
}

// ============================================================================
// ORCHESTRATOR — Full pipeline
// ============================================================================

export function runClassicalML(
  rows: Record<string, any>[],
  config: MLTrainingConfig,
): MLMetrics {
  const start = Date.now();

  // 1. Preprocess
  const { X, y, featureNames } = preprocessDataset(rows, config);

  if (X.length === 0) throw new Error(`No valid rows after preprocessing (${rows.length} raw rows)`);
  if (X[0].length === 0) throw new Error('No feature columns found — check your dataset columns');
  if (config.mlTask !== 'clustering' && config.mlTask !== 'anomaly-detection' && y.length === 0) {
    throw new Error(`Target column "${config.targetColumn}" produced no values`);
  }

  // 2. Split
  let xTrain: number[][], xTest: number[][], yTrain: number[], yTest: number[];

  if (config.mlTask === 'forecasting') {
    ({ xTrain, xTest, yTrain, yTest } = timeSeriesSplit(X, y, config.forecastHorizon || 7));
  } else if (config.mlTask === 'clustering' || config.mlTask === 'anomaly-detection') {
    xTrain = X;
    xTest = [];
    yTrain = [];
    yTest = [];
  } else {
    ({ xTrain, xTest, yTrain, yTest } = shuffleSplit(X, y, 0.2));
  }

  if (xTrain.length < 2) {
    throw new Error(`Not enough training data: ${xTrain.length} rows (need at least 2). Dataset has ${X.length} rows total.`);
  }

  // 3. Train
  const { predictions, featureImportance, clusterLabels, anomalyScores } =
    trainModel(xTrain, yTrain, xTest, yTest, config, featureNames);

  // 4. Evaluate
  const metrics = evaluateModel(yTest, predictions, config.mlTask, {
    clusterLabels,
    anomalyScores,
    allX: X,
  });

  return {
    ...metrics,
    feature_importance: featureImportance,
    train_size: xTrain.length,
    test_size: xTest.length,
    training_time_ms: Date.now() - start,
  };
}
