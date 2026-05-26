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

export class MockRunner implements Runner {
  readonly name = 'mock';

  constructor(
    private readonly opts: { epochs?: number; stepDelayMs?: number } = {},
  ) {}

  async run(input: RunnerInput): Promise<RunnerOutput> {
    const epochs = this.opts.epochs ?? DEFAULT_EPOCHS;
    const delay = this.opts.stepDelayMs ?? DEFAULT_STEP_DELAY_MS;
    // RunnerInput.config is `unknown` so we narrow to the legacy v1
    // TrainingRunConfig shape the mock expects. v2 configs will route
    // through PythonRunnerV2 in production; the mock is v1-only.
    const config = input.config as import('@/lib/ml/types').TrainingRunConfig;
    const task = config.ml_task;

    await input.onProgress?.({ kind: 'log', message: `[mock] starting (algorithm=${config.algorithm}, task=${task}, rows=${input.datasetSnapshot.rowCount})` });

    let finalMetrics: Record<string, number> = {};

    for (let step = 1; step <= epochs; step++) {
      if (input.signal?.aborted) throw new Error('aborted');
      await sleep(delay);

      // Decreasing loss, increasing accuracy/f1 — typical training shape
      const t = step / epochs;
      const loss = +(2.0 * Math.exp(-2.5 * t) + 0.05).toFixed(4);
      const accuracy = +(0.5 + 0.45 * (1 - Math.exp(-3 * t))).toFixed(4);
      const f1 = +(accuracy * 0.95).toFixed(4);

      await input.onProgress?.({ kind: 'metric', key: 'loss', value: loss, step });
      await input.onProgress?.({ kind: 'metric', key: 'accuracy', value: accuracy, step });
      await input.onProgress?.({ kind: 'metric', key: 'f1', value: f1, step });

      finalMetrics = { loss, accuracy, f1, epochs_completed: step };
    }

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
            .filter((c) => c.name !== config.target_column)
            .map((c) => ({ name: c.name, type: c.type })),
          outputs: config.target_column
            ? [{ name: config.target_column, type: 'number' }]
            : [{ name: 'output', type: 'number' }],
        },
      },
    };
  }
}
