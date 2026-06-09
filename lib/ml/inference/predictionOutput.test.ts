// lib/ml/inference/predictionOutput.test.ts

import { describe, it, expect } from 'vitest';
import {
  planModelOutputColumns, extractOutputRows, predictionRowCount,
  buildModelOutputSchema, type ModelOutputColumn,
} from './predictionOutput';
import type { PredictResponse } from '@/lib/ml/runner/python/types';

const base = { n_instances: 2, model: { id: 'm', version: 1, sha256: 's', size_bytes: 1 }, cache: { hit: false } } as any;

describe('planModelOutputColumns', () => {
  it('uses per-task defaults when no signature outputs', () => {
    expect(planModelOutputColumns('regression', [])).toEqual([
      { channel: 'prediction', name: 'prediction', baseType: 'Double' },
    ]);
    expect(planModelOutputColumns('binary_classification', [])).toEqual([
      { channel: 'prediction', name: 'prediction', baseType: 'String' },
      { channel: 'probability', name: 'probability', baseType: 'Double' },
    ]);
    expect(planModelOutputColumns('clustering', [])).toEqual([
      { channel: 'cluster', name: 'cluster', baseType: 'Integer' },
    ]);
    expect(planModelOutputColumns('anomaly_detection', [])).toEqual([
      { channel: 'anomaly_score', name: 'anomaly_score', baseType: 'Double' },
      { channel: 'is_anomaly', name: 'is_anomaly', baseType: 'Boolean' },
    ]);
  });

  it('overrides name + base type from signature outputs by position', () => {
    const cols = planModelOutputColumns('binary_classification', [
      { name: 'churn_label', type: 'category' },
      { name: 'churn_score', type: 'double' },
    ]);
    expect(cols).toEqual([
      { channel: 'prediction', name: 'churn_label', baseType: 'String' },
      { channel: 'probability', name: 'churn_score', baseType: 'Double' },
    ]);
  });

  it('returns [] for an unknown task with no declared outputs (no placeholder)', () => {
    expect(planModelOutputColumns('weird', [])).toEqual([]);
    expect(planModelOutputColumns('', [])).toEqual([]);
  });

  it('uses declared signature outputs when the task is unknown', () => {
    expect(planModelOutputColumns('weird', [
      { name: 'score', type: 'double' } as any,
      { name: 'label', type: 'string' } as any,
    ])).toEqual([
      { channel: 'prediction', name: 'score', baseType: 'Double' },
      { channel: 'prediction', name: 'label', baseType: 'String' },
    ]);
  });
});

describe('extractOutputRows', () => {
  it('maps regression predictions to the prediction column', () => {
    const resp: PredictResponse = { ...base, task: 'regression', predictions: [1.5, 2.5] };
    const cols = planModelOutputColumns('regression', []);
    expect(extractOutputRows(resp, cols)).toEqual([{ prediction: 1.5 }, { prediction: 2.5 }]);
  });

  it('maps classification label + max probability', () => {
    const resp: PredictResponse = {
      ...base, task: 'binary_classification',
      predictions: ['yes', 'no'], probabilities: [[0.2, 0.8], [0.7, 0.3]], classes: ['no', 'yes'],
    };
    const cols = planModelOutputColumns('binary_classification', []);
    expect(extractOutputRows(resp, cols)).toEqual([
      { prediction: 'yes', probability: 0.8 },
      { prediction: 'no', probability: 0.7 },
    ]);
  });

  it('maps clustering clusters channel', () => {
    const resp: PredictResponse = { ...base, task: 'clustering', clusters: [0, 3] };
    const cols = planModelOutputColumns('clustering', []);
    expect(extractOutputRows(resp, cols)).toEqual([{ cluster: 0 }, { cluster: 3 }]);
  });

  it('maps anomaly score + flag channels', () => {
    const resp: PredictResponse = { ...base, task: 'anomaly_detection', anomaly_scores: [0.1, 0.9], is_anomaly: [false, true] };
    const cols = planModelOutputColumns('anomaly_detection', []);
    expect(extractOutputRows(resp, cols)).toEqual([
      { anomaly_score: 0.1, is_anomaly: false },
      { anomaly_score: 0.9, is_anomaly: true },
    ]);
  });

  it('predictionRowCount uses the primary channel length', () => {
    expect(predictionRowCount({ ...base, task: 'clustering', clusters: [1, 2, 3] })).toBe(3);
    expect(predictionRowCount({ ...base, task: 'regression', predictions: [1] })).toBe(1);
  });
});

describe('buildModelOutputSchema (only the model API columns)', () => {
  const pred = (name: string, baseType = 'Double'): ModelOutputColumn => ({
    name, baseType, channel: 'prediction',
  });

  it('is exactly the predicted columns — no key, no passthrough', () => {
    const schema = buildModelOutputSchema([pred('prediction'), pred('probability')]);
    expect(schema.map((c) => c.name)).toEqual(['prediction', 'probability']);
    expect(schema[0]).toEqual({ name: 'prediction', type: 'Double', nullable: true });
  });

  it('returns [] when the model declares no output (honest empty, no fallback)', () => {
    expect(buildModelOutputSchema([])).toEqual([]);
  });

  it('predicted columns carry their declared base type', () => {
    expect(buildModelOutputSchema([pred('cluster', 'Integer')]))
      .toEqual([{ name: 'cluster', type: 'Integer', nullable: true }]);
  });
});
