// lib/ml/runner/mock-runner.ts
//
// A deterministic stub that simulates training: emits a few metric series
// across `epochs` steps with a small sleep between each, then returns a
// final metrics dict + a placeholder log artifact.
//
// Goal: validate the full state-machine pipeline (submit → enqueue →
// worker picks up → status flips RUNNING → metrics stream → status flips
// SUCCEEDED → artifacts persisted) without any actual ML compute.
//
// Replaced in PR4 by the PythonRunner that delegates to a sklearn /
// XGBoost / LightGBM worker container.

import type { Runner, RunnerInput, RunnerOutput } from './types';

const DEFAULT_EPOCHS = 5;
const DEFAULT_STEP_DELAY_MS = 500;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function _mockFinalMetrics(purpose: string | null): Record<string, number> {
  if (purpose === 'regression') {
    return {
      'test.mean_squared_error': 0.6276,
      'test.root_mean_squared_error': 0.7922,
      'test.mean_absolute_error': 0.6112,
      'test.median_absolute_error': 0.4159,
      'test.r2': 0.6862,
      'test.pearsonr': 0.8791,
      'test.spearmanr': 0.8614,
      'val.mean_squared_error': 0.6581,
      'val.root_mean_squared_error': 0.8113,
      'val.mean_absolute_error': 0.6340,
      'val.r2': 0.6590,
      'val.pearsonr': 0.8650,
    };
  }
  if (purpose === 'classification') {
    return {
      'test.accuracy': 0.9123,
      'test.balanced_accuracy': 0.8945,
      'test.f1': 0.9050,
      'test.f1_macro': 0.8821,
      'test.precision': 0.9234,
      'test.recall': 0.8876,
      'test.log_loss': 0.2341,
      'test.roc_auc': 0.9567,
      'val.accuracy': 0.9012,
      'val.balanced_accuracy': 0.8823,
      'val.f1': 0.8934,
      'val.log_loss': 0.2567,
    };
  }
  if (purpose === 'forecast') {
    return {
      'test.MASE': 0.8234,
      'test.MAPE': 0.1245,
      'test.sMAPE': 0.1189,
      'test.WAPE': 0.1056,
      'test.RMSE': 12.45,
      'test.MSE': 155.00,
      'val.MASE': 0.8512,
      'val.MAPE': 0.1312,
      'val.RMSE': 13.21,
    };
  }
  return {
    'test.accuracy': 0.9123,
    'test.f1': 0.9050,
    'val.accuracy': 0.9012,
    'val.f1': 0.8934,
  };
}

export class MockRunner implements Runner {
  readonly name = 'mock';

  constructor(
    private readonly opts: { epochs?: number; stepDelayMs?: number } = {},
  ) {}

  async run(input: RunnerInput): Promise<RunnerOutput> {
    const epochs = this.opts.epochs ?? DEFAULT_EPOCHS;
    const delay = this.opts.stepDelayMs ?? DEFAULT_STEP_DELAY_MS;
    const config = input.config as Record<string, any>;
    const purpose: string | null = config.purpose ?? (config as any).ml_task ?? null;
    const algorithm = config.algorithm ?? 'AutoGluon';

    await input.onProgress?.({ kind: 'log', message: `[mock] starting (purpose=${purpose}, algorithm=${algorithm}, rows=${input.datasetSnapshot.rowCount})` });

    let finalMetrics: Record<string, number> = {};

    for (let step = 1; step <= epochs; step++) {
      if (input.signal?.aborted) throw new Error('aborted');
      await sleep(delay);

      const t = step / epochs;
      const loss = +(2.0 * Math.exp(-2.5 * t) + 0.05).toFixed(4);
      const accuracy = +(0.5 + 0.45 * (1 - Math.exp(-3 * t))).toFixed(4);
      const f1 = +(accuracy * 0.95).toFixed(4);

      await input.onProgress?.({ kind: 'metric', key: 'val.loss', value: loss, step });
      await input.onProgress?.({ kind: 'metric', key: 'val.accuracy', value: accuracy, step });
      await input.onProgress?.({ kind: 'metric', key: 'val.f1', value: f1, step });

      finalMetrics = { 'val.loss': loss, 'val.accuracy': accuracy, 'val.f1': f1 };
    }

    const mockMetrics = _mockFinalMetrics(purpose);
    for (const [key, value] of Object.entries(mockMetrics)) {
      await input.onProgress?.({ kind: 'metric', key, value, step: epochs });
    }
    Object.assign(finalMetrics, mockMetrics);

    await input.onProgress?.({ kind: 'log', message: `[mock] done in ${epochs} epochs` });

    return {
      metrics: finalMetrics,
      artifacts: [
        {
          name: 'training.log',
          uri: `placeholder://mock-runner/run/${input.runId}/training.log`,
          contentType: 'text/plain',
          artifactKind: 'log',
        },
      ],
      modelArtifact: {
        uri: `placeholder://mock-runner/run/${input.runId}/model.bin`,
        signature: {
          inputs: input.datasetSnapshot.columns
            .filter((c) => c.name !== (config.target_column ?? config.tabularColumnMapping?.target_col))
            .map((c) => ({ name: c.name, type: c.type })),
          outputs: [{ name: config.target_column ?? config.tabularColumnMapping?.target_col ?? 'output', type: 'number' }],
        },
      },
    };
  }
}
