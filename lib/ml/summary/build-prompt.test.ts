// lib/ml/summary/build-prompt.test.ts

import { describe, expect, it } from 'vitest';
import {
  SUMMARY_SYSTEM_PROMPT,
  buildSummaryPrompt,
  buildSummaryUserPrompt,
  computeTargetStats,
  type SummaryContext,
} from './build-prompt';


function baseCtx(over: Partial<SummaryContext> = {}): SummaryContext {
  return {
    modelName: 'pos-7a3b95d7',
    purpose: 'regression',
    targetCol: 'capacity',
    metrics: {
      test: { r2: 0.69, mae: 0.61, rmse: 0.79, pearson: 0.88 },
      val: { r2: 0.74, mae: 0.55, rmse: 0.71 },
    },
    targetStats: { mean: 5.6, min: 2, max: 10, std: 2.3, n: 20 },
    sampleSizes: { nTrain: 16, nVal: 0, nTest: 4, nFeatures: 20 },
    trainingConfig: {
      engine: 'autogluon',
      engineVersion: '1.1.1',
      bestModel: 'WeightedEnsemble_L2',
      timeLimit: 7200,
      preset: 'medium_quality',
      evalMetric: 'rmse',
      durationMs: 480_000,
    },
    leaderboardTop5: [
      { model: 'WeightedEnsemble_L2', score_val: 0.74, score_test: 0.69, fit_time: 12.4 },
      { model: 'LightGBM', score_val: 0.71, score_test: 0.66, fit_time: 3.1 },
    ],
    featureImportanceTop5: [
      { feature: 'latitude', importance: 0.42 },
      { feature: 'longitude', importance: 0.31 },
    ],
    ensembleWeights: { LightGBM: 0.6, XGBoost: 0.4 },
    datasetFeatures: [
      { name: 'capacity', type: 'number', nullable: false, isTarget: true,  isExcluded: false },
      { name: 'latitude', type: 'number', nullable: true,  isTarget: false, isExcluded: false },
      { name: 'longitude', type: 'number', nullable: true,  isTarget: false, isExcluded: false },
      { name: 'notes', type: 'string', nullable: true,  isTarget: false, isExcluded: false },
      { name: 'opened_at', type: 'timestamp', nullable: true,  isTarget: false, isExcluded: false },
      { name: 'internal_id', type: 'string', nullable: true,  isTarget: false, isExcluded: true  },
    ],
    rawConfig: {
      regressionTrainingConfig: {
        evaluation_metric: 'r2',
        training_preset: 'medium_quality',
        training_time_limit_seconds: 7200,
        excluded_model_types: [],
        fit_weighted_ensemble: true,
        shap_explanations: false,
      },
      tabularColumnMapping: {
        target_col: 'capacity',
        excluded_from_training: ['internal_id'],
        column_selection_mode: 'include',
        column_selection: [],
      },
      resourceConfig: {
        vcpu_cores: 1,
        memory_gb: 8,
        enable_gpu: false,
      },
    },
    ...over,
  };
}


describe('SUMMARY_SYSTEM_PROMPT', () => {
  it('enforces the three exact section headers', () => {
    // The downstream UI keys off these — drift here = silent UX bug.
    expect(SUMMARY_SYSTEM_PROMPT).toContain('## Model Evaluation Summary');
    expect(SUMMARY_SYSTEM_PROMPT).toContain('## Key Findings');
    expect(SUMMARY_SYSTEM_PROMPT).toContain('## Recommended Improvements');
  });

  it('instructs the model to bold key numbers + units', () => {
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/bold key numbers/i);
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/unit/i);
  });

  it('mandates contextualisation against target distribution', () => {
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/contextualise against the target distribution/i);
  });

  it('mandates the small-test-set flag (below 30 samples)', () => {
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/below 30 samples/i);
  });

  it('mandates recommendations grounded in real wizard knobs or dataset columns', () => {
    // No verbatim examples ("from X to Y") — the rule is structural.
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/wizard knobs available/i);
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/dataset schema/i);
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/cross-reference/i);
  });

  it('forbids hallucinated knobs by pointing at the "not supported" list', () => {
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/wizard does not support/i);
    expect(SUMMARY_SYSTEM_PROMPT).toMatch(/hallucinat/i);
  });
});


describe('buildSummaryUserPrompt — Foundry-style payload', () => {
  it('embeds the model identifier in the header', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    expect(out).toContain('pos-7a3b95d7');
  });

  it('lists target distribution stats so Claude can contextualise', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    expect(out).toContain('## Target distribution');
    expect(out).toContain('mean: 5.6');
    expect(out).toContain('min: 2');
    expect(out).toContain('max: 10');
    expect(out).toContain('n: 20');
  });

  it('omits the target distribution table when targetStats is null (classification)', () => {
    const out = buildSummaryUserPrompt(
      baseCtx({ purpose: 'classification', targetStats: null }),
    );
    expect(out).toContain('## Target distribution');
    expect(out).toContain('(not applicable for classification)');
  });

  it('surfaces n_test so the prompt can flag the small-sample warning', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    expect(out).toMatch(/n_test:\s*4/);
  });

  it('cites the actual time_limit so recommendations stay concrete', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    expect(out).toContain('time_limit');
    expect(out).toContain('7200');
  });

  it('lists the ensemble composition when weights are present', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    expect(out).toContain('## Ensemble composition');
    expect(out).toContain('LightGBM: 60.0%');
    expect(out).toContain('XGBoost: 40.0%');
  });

  it('falls back to a standalone-model note when no ensemble weights', () => {
    const out = buildSummaryUserPrompt(baseCtx({ ensembleWeights: {} }));
    expect(out).toContain('(best model is standalone — no ensemble weights)');
  });

  it('handles missing metrics gracefully (no exception, prompt notes the gap)', () => {
    const out = buildSummaryUserPrompt(
      baseCtx({ metrics: { test: {}, val: {} } }),
    );
    expect(out).toContain('(no test metrics emitted)');
    expect(out).toContain('(no val metrics emitted)');
  });

  it('includes top features in priority order', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    const latIdx = out.indexOf('latitude');
    const lonIdx = out.indexOf('longitude');
    expect(latIdx).toBeGreaterThan(-1);
    expect(lonIdx).toBeGreaterThan(latIdx);
  });

  it('formats wall-clock training time in minutes when present', () => {
    const out = buildSummaryUserPrompt(baseCtx());
    expect(out).toMatch(/8\.0 minutes/);
  });

  it('omits durationMs when null', () => {
    const out = buildSummaryUserPrompt(
      baseCtx({
        trainingConfig: { ...baseCtx().trainingConfig, durationMs: null },
      }),
    );
    expect(out).not.toContain('minutes');
  });
});


describe('buildSummaryPrompt — wrapper', () => {
  it('returns {system, user}', () => {
    const out = buildSummaryPrompt(baseCtx());
    expect(out.system).toBe(SUMMARY_SYSTEM_PROMPT);
    expect(out.user).toContain('pos-7a3b95d7');
  });
});


describe('computeTargetStats', () => {
  it('computes mean/min/max/std/n', () => {
    const out = computeTargetStats([2, 4, 6, 8, 10]);
    expect(out).not.toBeNull();
    expect(out!.mean).toBe(6);
    expect(out!.min).toBe(2);
    expect(out!.max).toBe(10);
    expect(out!.n).toBe(5);
    expect(out!.std).toBeCloseTo(2.828, 2);
  });

  it('filters non-finite values', () => {
    const out = computeTargetStats([1, 2, NaN, Infinity, 3]);
    expect(out).not.toBeNull();
    expect(out!.n).toBe(3);
    expect(out!.mean).toBe(2);
  });

  it('returns null on empty input', () => {
    expect(computeTargetStats([])).toBeNull();
  });

  it('returns null when every value is non-finite', () => {
    expect(computeTargetStats([NaN, Infinity, -Infinity])).toBeNull();
  });
});
