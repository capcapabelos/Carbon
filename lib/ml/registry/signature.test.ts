// lib/ml/registry/signature.test.ts
//
// Pure-function tests for inferSignature. No DB, no IO. Pin down:
//  - input picking (explicit feature_columns vs fallback minus target/time)
//  - output shape per ml_task
//  - error when feature_columns references a missing column
//  - nullable fallback behaviour

import { describe, expect, it } from 'vitest';
import type { DatasetColumn, TrainingRunConfig } from '@/lib/ml/types';
import { RegistryError } from './errors';
import { inferSignature } from './signature';


function cols(): DatasetColumn[] {
  return [
    { name: 'age', type: 'integer', nullable: false },
    { name: 'country', type: 'varchar(2)', nullable: true },
    { name: 'score', type: 'double precision' },
    { name: 'label', type: 'integer', nullable: false },
    { name: 'event_at', type: 'timestamptz', nullable: false },
  ];
}

function baseConfig(over: Partial<TrainingRunConfig> = {}): TrainingRunConfig {
  return {
    algorithm: 'xgboost_classifier',
    ml_task: 'classification',
    target_column: 'label',
    ...over,
  };
}


describe('inferSignature — input columns', () => {
  it('uses feature_columns in declared order when provided', () => {
    const sig = inferSignature({
      config: baseConfig({ feature_columns: ['country', 'age'] }),
      columns: cols(),
    });
    expect(sig.inputs.map((i) => i.name)).toEqual(['country', 'age']);
    expect(sig.inputs[0]).toMatchObject({ name: 'country', type: 'varchar(2)', nullable: true });
    expect(sig.inputs[1]).toMatchObject({ name: 'age', type: 'integer', nullable: false });
  });

  it('falls back to all snapshot columns minus target_column', () => {
    const sig = inferSignature({
      config: baseConfig(),
      columns: cols(),
    });
    expect(sig.inputs.map((i) => i.name)).toEqual([
      'age', 'country', 'score', 'event_at',
    ]);
  });

  it('also excludes time_column for forecasting', () => {
    const sig = inferSignature({
      config: baseConfig({
        ml_task: 'forecasting',
        target_column: 'score',
        time_column: 'event_at',
        forecast_horizon: 7,
      }),
      columns: cols(),
    });
    expect(sig.inputs.map((i) => i.name)).toEqual(['age', 'country', 'label']);
  });

  it('defaults nullable=true when the column omits the flag', () => {
    const sig = inferSignature({
      config: baseConfig({ feature_columns: ['score'] }),
      columns: cols(),
    });
    expect(sig.inputs[0].nullable).toBe(true);
  });

  it('throws SIGNATURE_INFERENCE_FAILED when feature_columns refers to a missing column', () => {
    expect(() =>
      inferSignature({
        config: baseConfig({ feature_columns: ['ghost'] }),
        columns: cols(),
      }),
    ).toThrowError(/feature column 'ghost'/);

    try {
      inferSignature({
        config: baseConfig({ feature_columns: ['ghost'] }),
        columns: cols(),
      });
    } catch (err) {
      expect(err).toBeInstanceOf(RegistryError);
      expect((err as RegistryError).code).toBe('SIGNATURE_INFERENCE_FAILED');
    }
  });
});


describe('inferSignature — outputs by ml_task', () => {
  it('classification → prediction (category) + probability (float)', () => {
    const sig = inferSignature({
      config: baseConfig({ ml_task: 'classification' }),
      columns: cols(),
    });
    expect(sig.outputs).toEqual([
      { name: 'prediction', type: 'category', nullable: false },
      { name: 'probability', type: 'float', nullable: false },
    ]);
  });

  it('regression → single prediction (float)', () => {
    const sig = inferSignature({
      config: baseConfig({ ml_task: 'regression', target_column: 'score' }),
      columns: cols(),
    });
    expect(sig.outputs).toEqual([
      { name: 'prediction', type: 'float', nullable: false },
    ]);
  });

  it('forecasting → single prediction (float)', () => {
    const sig = inferSignature({
      config: baseConfig({
        ml_task: 'forecasting',
        target_column: 'score',
        time_column: 'event_at',
        forecast_horizon: 14,
      }),
      columns: cols(),
    });
    expect(sig.outputs).toEqual([
      { name: 'prediction', type: 'float', nullable: false },
    ]);
  });

  it('clustering → cluster (integer)', () => {
    const sig = inferSignature({
      config: baseConfig({ ml_task: 'clustering', target_column: undefined }),
      columns: cols(),
    });
    expect(sig.outputs).toEqual([
      { name: 'cluster', type: 'integer', nullable: false },
    ]);
  });

  it('anomaly-detection → anomaly_score + is_anomaly', () => {
    const sig = inferSignature({
      config: baseConfig({ ml_task: 'anomaly-detection', target_column: undefined }),
      columns: cols(),
    });
    expect(sig.outputs).toEqual([
      { name: 'anomaly_score', type: 'float', nullable: false },
      { name: 'is_anomaly', type: 'boolean', nullable: false },
    ]);
  });

  it('throws SIGNATURE_INFERENCE_FAILED for an unsupported ml_task', () => {
    expect(() =>
      inferSignature({
        config: baseConfig({ ml_task: 'survival' as TrainingRunConfig['ml_task'] }),
        columns: cols(),
      }),
    ).toThrowError(/unsupported ml_task: survival/);
  });
});


describe('inferSignature — output isolation', () => {
  it('does not share the OUTPUTS_BY_TASK array with the returned signature', () => {
    const a = inferSignature({ config: baseConfig(), columns: cols() });
    const b = inferSignature({ config: baseConfig(), columns: cols() });
    a.outputs[0].name = 'mutated';
    expect(b.outputs[0].name).toBe('prediction');
  });
});
