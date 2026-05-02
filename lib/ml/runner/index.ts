// lib/ml/runner/index.ts
//
// Runner factory. Branches on `process.env.ML_RUNNER`:
//   - 'mock'   (default) → MockRunner from PR3 (deterministic stub).
//   - 'python'           → PythonRunner from PR4.4.4 (real ml-runner service).
//
// `getRunner()` caches the resolved instance. Tests that want to flip
// the env should call `resetRunnerCache()` between cases.

import { MockRunner } from './mock-runner';
import { PythonRunner } from './python/python-runner';
import type { Runner } from './types';

let cached: Runner | null = null;


export function getRunner(): Runner {
  if (cached) return cached;
  cached = createRunner();
  return cached;
}


/** Drop the cached runner. Tests use this when toggling ML_RUNNER. */
export function resetRunnerCache(): void {
  cached = null;
}


function createRunner(): Runner {
  const which = (process.env.ML_RUNNER ?? 'mock').toLowerCase();

  if (which === 'mock') {
    return new MockRunner();
  }

  if (which === 'python') {
    const runnerUrl = process.env.ML_RUNNER_URL;
    const token = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl) {
      throw new Error(
        "ML_RUNNER='python' requires ML_RUNNER_URL to be set (e.g. http://localhost:8000)",
      );
    }
    if (!token) {
      throw new Error(
        "ML_RUNNER='python' requires ML_RUNNER_TOKEN to be set (matches the runner's bearer secret)",
      );
    }
    return new PythonRunner({ runnerUrl, token });
  }

  throw new Error(
    `unknown ML_RUNNER value '${which}'; expected 'mock' or 'python'`,
  );
}


export type {
  Runner,
  RunnerInput,
  RunnerOutput,
  RunnerProgressEvent,
} from './types';
