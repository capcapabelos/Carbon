// lib/training/automl.ts
/**
 * AutoML Engine — Multi-algorithm grid search with k-fold cross-validation.
 *
 * Trains multiple algorithms with different hyperparameters,
 * evaluates each via k-fold CV, ranks them in a leaderboard,
 * and returns the best model trained on the full training set.
 */

import {
  RandomForestClassifier,
  RandomForestRegression,
} from 'ml-random-forest';
import {
  DecisionTreeClassifier,
  DecisionTreeRegression,
} from 'ml-cart';
// @ts-ignore — CJS module
import LogisticRegression from 'ml-logistic-regression';
// @ts-ignore — CJS module
import MultivariateLinearRegression from 'ml-regression-multivariate-linear';
import { kmeans } from 'ml-kmeans';

// ============================================================================
// TYPES
// ============================================================================

export interface TrialResult {
  algorithm: string;
  algorithmLabel: string;
  hyperparams: Record<string, any>;
  cvScoreMean: number;
  cvScoreStd: number;
  foldScores: number[];
  fitTimeMs: number;
}

export interface AutoMLResult {
  leaderboard: TrialResult[];
  bestTrial: TrialResult;
  bestModel: any;
  bestAlgorithm: string;
  testMetrics: Record<string, number>;
  featureImportance: Array<{ name: string; score: number }>;
  totalTrials: number;
  totalTimeMs: number;
}

type MLTask = 'classification' | 'regression' | 'forecasting' | 'anomaly-detection' | 'clustering';

// ============================================================================
// K-FOLD SPLIT
// ============================================================================

function kFoldSplit(n: number, k: number, seed: number = 42): Array<{ train: number[]; val: number[] }> {
  const indices = Array.from({ length: n }, (_, i) => i);

  // Seeded shuffle
  let s = seed;
  const rand = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const foldSize = Math.floor(n / k);
  const folds: Array<{ train: number[]; val: number[] }> = [];

  for (let f = 0; f < k; f++) {
    const valStart = f * foldSize;
    const valEnd = f === k - 1 ? n : (f + 1) * foldSize;
    const val = indices.slice(valStart, valEnd);
    const train = [...indices.slice(0, valStart), ...indices.slice(valEnd)];
    folds.push({ train, val });
  }

  return folds;
}

function subset(data: number[][], indices: number[]): number[][] {
  return indices.map(i => data[i]);
}

function subsetY(data: number[], indices: number[]): number[] {
  return indices.map(i => data[i]);
}

// ============================================================================
// METRICS
// ============================================================================

function accuracy(yTrue: number[], yPred: number[]): number {
  let correct = 0;
  for (let i = 0; i < yTrue.length; i++) {
    if (Math.round(yPred[i]) === yTrue[i]) correct++;
  }
  return yTrue.length > 0 ? correct / yTrue.length : 0;
}

function negRMSE(yTrue: number[], yPred: number[]): number {
  const mse = yTrue.reduce((s, v, i) => s + (v - yPred[i]) ** 2, 0) / yTrue.length;
  return -Math.sqrt(mse);  // Negative so higher = better
}

function r2Score(yTrue: number[], yPred: number[]): number {
  const yMean = yTrue.reduce((s, v) => s + v, 0) / yTrue.length;
  const ssTot = yTrue.reduce((s, v) => s + (v - yMean) ** 2, 0);
  const ssRes = yTrue.reduce((s, v, i) => s + (v - yPred[i]) ** 2, 0);
  return ssTot > 0 ? 1 - ssRes / ssTot : 0;
}

// ============================================================================
// ALGORITHM CONFIGS
// ============================================================================

interface AlgoConfig {
  algorithm: string;
  label: string;
  hyperparams: Record<string, any>;
}

function getClassificationConfigs(nFeatures: number): AlgoConfig[] {
  const sqrtF = Math.max(1, Math.floor(Math.sqrt(nFeatures)));
  const thirdF = Math.max(1, Math.floor(nFeatures / 3));

  return [
    // Random Forest variants
    { algorithm: 'rf', label: 'Random Forest', hyperparams: { nEstimators: 50, maxFeatures: sqrtF } },
    { algorithm: 'rf', label: 'Random Forest', hyperparams: { nEstimators: 100, maxFeatures: sqrtF } },
    { algorithm: 'rf', label: 'Random Forest', hyperparams: { nEstimators: 200, maxFeatures: thirdF } },
    // Decision Tree variants
    { algorithm: 'dt', label: 'Decision Tree', hyperparams: { maxDepth: 5 } },
    { algorithm: 'dt', label: 'Decision Tree', hyperparams: { maxDepth: 10 } },
    { algorithm: 'dt', label: 'Decision Tree', hyperparams: { maxDepth: 20 } },
    // Logistic Regression variants
    { algorithm: 'lr', label: 'Logistic Regression', hyperparams: { numSteps: 500, learningRate: 0.05 } },
    { algorithm: 'lr', label: 'Logistic Regression', hyperparams: { numSteps: 1000, learningRate: 0.01 } },
  ];
}

function getRegressionConfigs(nFeatures: number): AlgoConfig[] {
  const sqrtF = Math.max(1, Math.floor(Math.sqrt(nFeatures)));
  const thirdF = Math.max(1, Math.floor(nFeatures / 3));

  return [
    { algorithm: 'rf', label: 'Random Forest', hyperparams: { nEstimators: 50, maxFeatures: thirdF } },
    { algorithm: 'rf', label: 'Random Forest', hyperparams: { nEstimators: 100, maxFeatures: thirdF } },
    { algorithm: 'rf', label: 'Random Forest', hyperparams: { nEstimators: 200, maxFeatures: sqrtF } },
    { algorithm: 'dt', label: 'Decision Tree', hyperparams: { maxDepth: 5 } },
    { algorithm: 'dt', label: 'Decision Tree', hyperparams: { maxDepth: 10 } },
    { algorithm: 'dt', label: 'Decision Tree', hyperparams: { maxDepth: 20 } },
    { algorithm: 'mlr', label: 'Linear Regression', hyperparams: {} },
  ];
}

// ============================================================================
// TRAIN SINGLE MODEL
// ============================================================================

function trainSingle(
  algorithm: string, hyperparams: Record<string, any>,
  xTrain: number[][], yTrain: number[], task: MLTask,
): { model: any; predict: (x: number[][]) => number[] } {
  if (algorithm === 'rf' && (task === 'classification')) {
    const model = new RandomForestClassifier({
      nEstimators: hyperparams.nEstimators || 100,
      maxFeatures: hyperparams.maxFeatures || undefined,
      seed: 42,
    });
    model.train(xTrain, yTrain);
    return { model, predict: (x) => model.predict(x) };
  }

  if (algorithm === 'rf') {
    const model = new RandomForestRegression({
      nEstimators: hyperparams.nEstimators || 100,
      maxFeatures: hyperparams.maxFeatures || undefined,
      seed: 42,
    });
    model.train(xTrain, yTrain);
    return { model, predict: (x) => model.predict(x) };
  }

  if (algorithm === 'dt' && task === 'classification') {
    const model = new DecisionTreeClassifier({
      maxDepth: hyperparams.maxDepth || 10,
    });
    model.train(xTrain, yTrain);
    return { model, predict: (x) => model.predict(x) };
  }

  if (algorithm === 'dt') {
    const model = new DecisionTreeRegression({
      maxDepth: hyperparams.maxDepth || 10,
    });
    model.train(xTrain, yTrain);
    return { model, predict: (x) => model.predict(x) };
  }

  if (algorithm === 'lr') {
    const model = new LogisticRegression({
      numSteps: hyperparams.numSteps || 1000,
      learningRate: hyperparams.learningRate || 0.01,
    });
    model.train(xTrain, yTrain);
    return { model, predict: (x) => model.predict(x) };
  }

  if (algorithm === 'mlr') {
    const model = new MultivariateLinearRegression(xTrain, yTrain.map(v => [v]));
    return {
      model,
      predict: (x) => x.map(row => {
        const p = model.predict(row);
        return Array.isArray(p) ? p[0] : p;
      }),
    };
  }

  throw new Error(`Unknown algorithm: ${algorithm}`);
}

// ============================================================================
// COMPUTE FEATURE IMPORTANCE (permutation-based)
// ============================================================================

function computeImportance(
  predict: (x: number[][]) => number[],
  xTest: number[][], yTest: number[],
  featureNames: string[], task: MLTask,
): Array<{ name: string; score: number }> {
  const scorer = task === 'classification' ? accuracy : negRMSE;
  const basePreds = predict(xTest);
  const baseScore = scorer(yTest, basePreds);

  const importance = featureNames.map((name, fi) => {
    const shuffled = xTest.map(row => [...row]);
    // Fisher-Yates on column fi
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i][fi], shuffled[j][fi]] = [shuffled[j][fi], shuffled[i][fi]];
    }
    const permPreds = predict(shuffled);
    const permScore = scorer(yTest, permPreds);
    return { name, score: Math.max(0, baseScore - permScore) };
  });

  const maxImp = Math.max(...importance.map(i => i.score), 1e-10);
  importance.forEach(i => { i.score = i.score / maxImp; });
  return importance.sort((a, b) => b.score - a.score);
}

// ============================================================================
// FULL METRICS
// ============================================================================

function computeFullMetrics(
  yTrue: number[], yPred: number[], task: MLTask,
): Record<string, number> {
  if (task === 'classification') {
    const n = yTrue.length;
    const acc = accuracy(yTrue, yPred);
    const nClasses = Math.max(...yTrue, ...yPred.map(Math.round)) + 1;
    const cm: number[][] = Array.from({ length: nClasses }, () => new Array(nClasses).fill(0));
    yTrue.forEach((t, i) => { cm[t][Math.round(yPred[i])]++; });

    let totalP = 0, totalR = 0, totalF1 = 0;
    for (let c = 0; c < nClasses; c++) {
      const tp = cm[c][c];
      const fp = cm.reduce((s, row) => s + row[c], 0) - tp;
      const fn = cm[c].reduce((s, v) => s + v, 0) - tp;
      const p = tp + fp > 0 ? tp / (tp + fp) : 0;
      const r = tp + fn > 0 ? tp / (tp + fn) : 0;
      totalP += p; totalR += r;
      totalF1 += p + r > 0 ? 2 * p * r / (p + r) : 0;
    }

    return {
      accuracy: acc,
      precision: nClasses > 0 ? totalP / nClasses : 0,
      recall: nClasses > 0 ? totalR / nClasses : 0,
      f1: nClasses > 0 ? totalF1 / nClasses : 0,
    };
  }

  // Regression / forecasting
  const rmse = Math.sqrt(yTrue.reduce((s, v, i) => s + (v - yPred[i]) ** 2, 0) / yTrue.length);
  const mae = yTrue.reduce((s, v, i) => s + Math.abs(v - yPred[i]), 0) / yTrue.length;
  const r2 = r2Score(yTrue, yPred);
  return { rmse, mae, r2 };
}

// ============================================================================
// MAIN: runAutoML
// ============================================================================

export interface AutoMLConfig {
  task: MLTask;
  kFolds?: number;
  onTrialComplete?: (trial: TrialResult, index: number, total: number) => void;
}

export function runAutoML(
  X: number[][], y: number[],
  featureNames: string[],
  config: AutoMLConfig,
): AutoMLResult {
  const start = Date.now();
  const task = config.task;
  const k = config.kFolds || 5;

  // ── Select algorithm configs ──
  let configs: AlgoConfig[];
  if (task === 'classification') {
    configs = getClassificationConfigs(featureNames.length);
  } else {
    configs = getRegressionConfigs(featureNames.length);
  }

  // ── K-fold CV for each config ──
  const folds = kFoldSplit(X.length, Math.min(k, X.length), 42);
  const leaderboard: TrialResult[] = [];
  const scorer = task === 'classification' ? accuracy : (yt: number[], yp: number[]) => -negRMSE(yt, yp);

  for (let ci = 0; ci < configs.length; ci++) {
    const cfg = configs[ci];
    const foldScores: number[] = [];
    const trialStart = Date.now();

    for (const fold of folds) {
      if (fold.train.length < 2 || fold.val.length < 1) continue;
      try {
        const xTr = subset(X, fold.train);
        const yTr = subsetY(y, fold.train);
        const xVal = subset(X, fold.val);
        const yVal = subsetY(y, fold.val);

        const { predict } = trainSingle(cfg.algorithm, cfg.hyperparams, xTr, yTr, task);
        const preds = predict(xVal);

        if (task === 'classification') {
          foldScores.push(accuracy(yVal, preds));
        } else {
          // For regression, use negative RMSE (higher is better)
          const rmse = Math.sqrt(yVal.reduce((s, v, i) => s + (v - preds[i]) ** 2, 0) / yVal.length);
          foldScores.push(-rmse);
        }
      } catch {
        // Skip failed folds
      }
    }

    if (foldScores.length === 0) continue;

    const mean = foldScores.reduce((s, v) => s + v, 0) / foldScores.length;
    const std = Math.sqrt(foldScores.reduce((s, v) => s + (v - mean) ** 2, 0) / foldScores.length);

    const trial: TrialResult = {
      algorithm: cfg.algorithm,
      algorithmLabel: cfg.label,
      hyperparams: cfg.hyperparams,
      cvScoreMean: mean,
      cvScoreStd: std,
      foldScores,
      fitTimeMs: Date.now() - trialStart,
    };

    leaderboard.push(trial);
    config.onTrialComplete?.(trial, ci, configs.length);
  }

  // ── Rank leaderboard (higher = better) ──
  leaderboard.sort((a, b) => b.cvScoreMean - a.cvScoreMean);

  if (leaderboard.length === 0) {
    throw new Error('All trials failed — check your data');
  }

  const bestTrial = leaderboard[0];

  // ── Train/test split for final evaluation ──
  const splitIdx = Math.floor(X.length * 0.8);
  const allIndices = Array.from({ length: X.length }, (_, i) => i);
  // Use last 20% as holdout test
  const trainIdx = allIndices.slice(0, splitIdx);
  const testIdx = allIndices.slice(splitIdx);

  const xTrain = subset(X, trainIdx);
  const yTrain = subsetY(y, trainIdx);
  const xTest = subset(X, testIdx);
  const yTest = subsetY(y, testIdx);

  // ── Retrain best model on full train set ──
  const { model: bestModel, predict: bestPredict } = trainSingle(
    bestTrial.algorithm, bestTrial.hyperparams, xTrain, yTrain, task,
  );

  // ── Evaluate on test set ──
  const testPreds = bestPredict(xTest);
  const testMetrics = computeFullMetrics(yTest, testPreds, task);

  // ── Feature importance from best model ──
  const featureImportance = xTest.length > 0
    ? computeImportance(bestPredict, xTest, yTest, featureNames, task)
    : featureNames.map(name => ({ name, score: 0 }));

  return {
    leaderboard,
    bestTrial,
    bestModel,
    bestAlgorithm: bestTrial.algorithm,
    testMetrics,
    featureImportance,
    totalTrials: leaderboard.length,
    totalTimeMs: Date.now() - start,
  };
}

// ============================================================================
// CLUSTERING AutoML (separate — no CV, uses silhouette)
// ============================================================================

export function runClusteringAutoML(
  X: number[][], featureNames: string[],
): AutoMLResult {
  const start = Date.now();
  const leaderboard: TrialResult[] = [];
  const kValues = [2, 3, 5, 7, Math.min(10, Math.floor(X.length / 3))].filter(k => k >= 2);

  for (const k of kValues) {
    if (k >= X.length) continue;
    const trialStart = Date.now();
    try {
      const result = kmeans(X, k, { seed: 42 });
      // Approximate silhouette: ratio of inter-cluster to intra-cluster distance
      const centroids = result.centroids;
      let totalScore = 0;
      for (let i = 0; i < X.length; i++) {
        const ci = result.clusters[i];
        const ownCentroid = centroids[ci];
        const intraDist = Math.sqrt(X[i].reduce((s, v, f) => s + (v - ownCentroid[f]) ** 2, 0));
        let minInterDist = Infinity;
        for (let c = 0; c < centroids.length; c++) {
          if (c === ci) continue;
          const d = Math.sqrt(X[i].reduce((s, v, f) => s + (v - centroids[c][f]) ** 2, 0));
          if (d < minInterDist) minInterDist = d;
        }
        const s = minInterDist > 0 ? (minInterDist - intraDist) / Math.max(intraDist, minInterDist) : 0;
        totalScore += s;
      }
      const silhouette = totalScore / X.length;

      leaderboard.push({
        algorithm: 'kmeans',
        algorithmLabel: `K-Means (k=${k})`,
        hyperparams: { k },
        cvScoreMean: silhouette,
        cvScoreStd: 0,
        foldScores: [silhouette],
        fitTimeMs: Date.now() - trialStart,
      });
    } catch { /* skip */ }
  }

  leaderboard.sort((a, b) => b.cvScoreMean - a.cvScoreMean);
  if (leaderboard.length === 0) throw new Error('All clustering trials failed');

  const bestTrial = leaderboard[0];
  const bestK = bestTrial.hyperparams.k;
  const bestResult = kmeans(X, bestK, { seed: 42 });

  // Feature importance via centroid variance
  const centroids = bestResult.centroids;
  const importance = featureNames.map((name, fi) => {
    const vals = centroids.map((c: number[]) => c[fi]);
    const m = vals.reduce((s: number, v: number) => s + v, 0) / vals.length;
    const v = vals.reduce((s: number, val: number) => s + (val - m) ** 2, 0) / vals.length;
    return { name, score: v };
  });
  const maxImp = Math.max(...importance.map(i => i.score), 1e-10);
  importance.forEach(i => { i.score = i.score / maxImp; });

  const sizes = new Array(bestK).fill(0);
  bestResult.clusters.forEach((c: number) => sizes[c]++);

  return {
    leaderboard,
    bestTrial,
    bestModel: bestResult,
    bestAlgorithm: 'kmeans',
    testMetrics: { cluster_count: bestK, silhouette: bestTrial.cvScoreMean },
    featureImportance: importance.sort((a, b) => b.score - a.score),
    totalTrials: leaderboard.length,
    totalTimeMs: Date.now() - start,
  };
}
