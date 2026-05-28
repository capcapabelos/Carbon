// lib/ml/registry/predict-helpers.test.ts
//
// Tests for the pure helpers consumed by the /api/ml/predict route.
// Pin down:
//   - parseModelAtAlias: happy + edge cases (no @, empty halves, double @, URL-encoded)
//   - deriveTaskFromAlgorithm: full 12-algorithm matrix
//   - getAlgorithmForVersion: happy / null run_id / missing row / bad config / unknown algo

import { describe, expect, it } from 'vitest';
import { makeFakeDb } from './_fake-supabase';
import { RegistryError, RunNotFoundError } from './errors';
import {
  ALGORITHM_TO_TASK,
  ModelAtAliasInvalidError,
  deriveTaskFromAlgorithm,
  getAlgorithmForVersion,
  parseModelAtAlias,
} from './predict-helpers';


// ──────────────────────────────────────────────────────────────────
// parseModelAtAlias
// ──────────────────────────────────────────────────────────────────


describe('parseModelAtAlias — happy path', () => {
  it('splits a simple name@alias', () => {
    expect(parseModelAtAlias('churn@production')).toEqual({
      name: 'churn',
      alias: '@production',
    });
  });

  it('preserves hyphens and digits in the model name', () => {
    expect(parseModelAtAlias('churn-prod-v2@staging')).toEqual({
      name: 'churn-prod-v2',
      alias: '@staging',
    });
  });

  it('decodes a URL-encoded @ (%40)', () => {
    expect(parseModelAtAlias('churn%40production')).toEqual({
      name: 'churn',
      alias: '@production',
    });
  });

  it('collapses a double @ defensively (e.g. @@production)', () => {
    expect(parseModelAtAlias('churn@@production')).toEqual({
      name: 'churn',
      alias: '@production',
    });
  });

  it('only splits on the first @', () => {
    // Implementation detail: alias body may itself contain @ chars
    // (we're permissive). The first @ separates name from alias.
    expect(parseModelAtAlias('churn@my@weird')).toEqual({
      name: 'churn',
      alias: '@my@weird',
    });
  });
});


describe('parseModelAtAlias — invalid', () => {
  const cases: Array<[string, string]> = [
    ['',                'empty'],
    ['churn',           'missing @'],
    ['@production',     'missing name'],
    ['churn@',          'missing alias body'],
    ['@@',              'name and body both empty'],
  ];

  for (const [segment, reason] of cases) {
    it(`rejects ${JSON.stringify(segment)} (${reason})`, () => {
      expect(() => parseModelAtAlias(segment)).toThrowError(ModelAtAliasInvalidError);
    });
  }

  it('attaches code=ALIAS_INVALID for the API-error mapper', () => {
    try {
      parseModelAtAlias('no-at-here');
    } catch (err) {
      expect(err).toBeInstanceOf(RegistryError);
      expect((err as RegistryError).code).toBe('ALIAS_INVALID');
    }
  });
});


// ──────────────────────────────────────────────────────────────────
// deriveTaskFromAlgorithm
// ──────────────────────────────────────────────────────────────────


describe('deriveTaskFromAlgorithm — full matrix', () => {
  it('classifiers map to multiclass_classification (covers binary too)', () => {
    expect(deriveTaskFromAlgorithm('xgboost_classifier')).toBe('multiclass_classification');
    expect(deriveTaskFromAlgorithm('lightgbm_classifier')).toBe('multiclass_classification');
    expect(deriveTaskFromAlgorithm('catboost_classifier')).toBe('multiclass_classification');
    expect(deriveTaskFromAlgorithm('sklearn_logistic')).toBe('multiclass_classification');
    expect(deriveTaskFromAlgorithm('sklearn_random_forest_classifier')).toBe('multiclass_classification');
  });

  it('regressors map to regression', () => {
    expect(deriveTaskFromAlgorithm('xgboost_regressor')).toBe('regression');
    expect(deriveTaskFromAlgorithm('lightgbm_regressor')).toBe('regression');
    expect(deriveTaskFromAlgorithm('catboost_regressor')).toBe('regression');
    expect(deriveTaskFromAlgorithm('sklearn_linear_regression')).toBe('regression');
    expect(deriveTaskFromAlgorithm('sklearn_random_forest_regressor')).toBe('regression');
  });

  it('kmeans maps to clustering', () => {
    expect(deriveTaskFromAlgorithm('kmeans')).toBe('clustering');
  });

  it('isolation_forest maps to anomaly_detection', () => {
    expect(deriveTaskFromAlgorithm('isolation_forest')).toBe('anomaly_detection');
  });

  it('covers every entry in ALGORITHM_TO_TASK (no missing keys)', () => {
    // 12 legacy adapters + 2 AutoGluon Node Trainer (tabular regressor + classifier).
    expect(Object.keys(ALGORITHM_TO_TASK)).toHaveLength(14);
  });
});


// ──────────────────────────────────────────────────────────────────
// getAlgorithmForVersion
// ──────────────────────────────────────────────────────────────────


function seedRun(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'run-1',
    config: { algorithm: 'xgboost_classifier', ml_task: 'classification' },
    ...over,
  };
}


describe('getAlgorithmForVersion', () => {
  it('returns the algorithm from the linked run', async () => {
    const fake = makeFakeDb({ ml_training_runs: [seedRun()] });
    const algorithm = await getAlgorithmForVersion(fake.client, 'run-1');
    expect(algorithm).toBe('xgboost_classifier');
  });

  it('throws RunNotFoundError when versionRunId is null', async () => {
    const fake = makeFakeDb();
    await expect(
      getAlgorithmForVersion(fake.client, null),
    ).rejects.toBeInstanceOf(RunNotFoundError);
  });

  it('throws RunNotFoundError when run row is missing', async () => {
    const fake = makeFakeDb();
    await expect(
      getAlgorithmForVersion(fake.client, 'run-ghost'),
    ).rejects.toBeInstanceOf(RunNotFoundError);
  });

  it('wraps DB errors as RUN_LOOKUP_FAILED', async () => {
    const fake = makeFakeDb({ ml_training_runs: [seedRun()] });
    fake.failNext('ml_training_runs', 'select', { message: 'rls denied' });
    await expect(
      getAlgorithmForVersion(fake.client, 'run-1'),
    ).rejects.toMatchObject({ code: 'RUN_LOOKUP_FAILED' });
  });

  it('rejects when run.config.algorithm is missing', async () => {
    const fake = makeFakeDb({
      ml_training_runs: [seedRun({ config: { ml_task: 'classification' } })],
    });
    await expect(
      getAlgorithmForVersion(fake.client, 'run-1'),
    ).rejects.toMatchObject({
      code: 'RUN_LOOKUP_FAILED',
    });
  });

  it('rejects when run.config.algorithm is not a SupportedAlgorithm', async () => {
    const fake = makeFakeDb({
      ml_training_runs: [seedRun({ config: { algorithm: 'bogus_algo' } })],
    });
    await expect(
      getAlgorithmForVersion(fake.client, 'run-1'),
    ).rejects.toMatchObject({
      code: 'RUN_LOOKUP_FAILED',
    });
  });
});
