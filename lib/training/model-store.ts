// lib/training/model-store.ts
/**
 * Model Store — Serialize, persist, cache, and load trained models.
 *
 * All mljs models support toJSON/fromJSON natively.
 * Models are stored as JSON in the training run's metadata.
 * An in-memory LRU cache avoids repeated deserialization.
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
import { PreprocessingPipeline, type PipelineConfig } from './preprocessing';

// ============================================================================
// TYPES
// ============================================================================

export interface SerializedModel {
  algorithm: string;
  task: string;
  modelJSON: any;
  pipeline: PipelineConfig;
  featureNames: string[];
  classLabels?: string[];
  serializedAt: string;
}

interface CachedModel {
  model: any;
  predict: (x: number[][]) => number[];
  pipeline: PreprocessingPipeline;
  featureNames: string[];
  classLabels?: string[];
  lastUsed: number;
}

// ============================================================================
// SERIALIZE
// ============================================================================

export function serializeModel(
  model: any,
  algorithm: string,
  task: string,
  pipeline: PreprocessingPipeline,
  featureNames: string[],
  classLabels?: string[],
): SerializedModel {
  let modelJSON: any;

  if (algorithm === 'rf' || algorithm === 'random-forest' || algorithm === 'xgboost' || algorithm === 'lightgbm') {
    modelJSON = model.toJSON();
  } else if (algorithm === 'dt') {
    modelJSON = model.toJSON();
  } else if (algorithm === 'lr') {
    modelJSON = model.toJSON();
  } else if (algorithm === 'mlr') {
    // MultivariateLinearRegression doesn't have toJSON — serialize weights
    modelJSON = { weights: model.weights, type: 'mlr' };
  } else if (algorithm === 'kmeans') {
    // KMeans result — serialize centroids and clusters
    modelJSON = {
      centroids: model.centroids,
      clusters: model.clusters,
      type: 'kmeans',
    };
  } else {
    modelJSON = model;
  }

  return {
    algorithm,
    task,
    modelJSON,
    pipeline: pipeline.toJSON(),
    featureNames,
    classLabels,
    serializedAt: new Date().toISOString(),
  };
}

// ============================================================================
// DESERIALIZE
// ============================================================================

export function deserializeModel(
  serialized: SerializedModel,
): { model: any; predict: (x: number[][]) => number[]; pipeline: PreprocessingPipeline } {
  const { algorithm, task, modelJSON } = serialized;
  const pipeline = PreprocessingPipeline.fromJSON(serialized.pipeline);
  let model: any;
  let predict: (x: number[][]) => number[];

  if ((algorithm === 'rf' || algorithm === 'random-forest' || algorithm === 'xgboost' || algorithm === 'lightgbm') && task === 'classification') {
    model = (RandomForestClassifier as any).fromJSON(modelJSON);
    predict = (x) => model.predict(x);
  } else if (algorithm === 'rf' || algorithm === 'random-forest' || algorithm === 'xgboost' || algorithm === 'lightgbm') {
    model = (RandomForestRegression as any).fromJSON(modelJSON);
    predict = (x) => model.predict(x);
  } else if (algorithm === 'dt' && task === 'classification') {
    model = DecisionTreeClassifier.fromJSON(modelJSON);
    predict = (x) => model.predict(x);
  } else if (algorithm === 'dt') {
    model = DecisionTreeRegression.fromJSON(modelJSON);
    predict = (x) => model.predict(x);
  } else if (algorithm === 'lr') {
    model = LogisticRegression.fromJSON(modelJSON);
    predict = (x) => model.predict(x);
  } else if (algorithm === 'mlr' || modelJSON?.type === 'mlr') {
    // Reconstruct linear regression from weights
    model = { weights: modelJSON.weights };
    predict = (x) => x.map(row => {
      let sum = 0;
      const w = modelJSON.weights;
      for (let i = 0; i < row.length && i < w.length; i++) {
        sum += row[i] * (Array.isArray(w[i]) ? w[i][0] : w[i]);
      }
      return sum;
    });
  } else {
    throw new Error(`Cannot deserialize algorithm: ${algorithm}`);
  }

  return { model, predict, pipeline };
}

// ============================================================================
// LRU CACHE
// ============================================================================

const MAX_CACHE = 10;
const cache = new Map<string, CachedModel>();

export function getCachedModel(trainingRunId: string): CachedModel | null {
  const entry = cache.get(trainingRunId);
  if (entry) {
    entry.lastUsed = Date.now();
    return entry;
  }
  return null;
}

export function cacheModel(trainingRunId: string, entry: Omit<CachedModel, 'lastUsed'>): void {
  // Evict LRU if full
  if (cache.size >= MAX_CACHE) {
    let oldestKey = '';
    let oldestTime = Infinity;
    cache.forEach((v, k) => {
      if (v.lastUsed < oldestTime) { oldestTime = v.lastUsed; oldestKey = k; }
    });
    if (oldestKey) cache.delete(oldestKey);
  }

  cache.set(trainingRunId, { ...entry, lastUsed: Date.now() });
}

export function invalidateCache(trainingRunId: string): void {
  cache.delete(trainingRunId);
}
