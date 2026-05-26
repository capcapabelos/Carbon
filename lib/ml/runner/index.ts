// lib/ml/runner/index.ts
//
// Runner factory. Branches on `process.env.ML_RUNNER` (engine) and
// the run's `config_version` (contract):
//
//   ML_RUNNER='mock'   → MockRunner (deterministic stub, contract-version-agnostic)
//   ML_RUNNER='python' → PythonRunner   for config_version === 1 (legacy contract)
//                        PythonRunnerV2 for config_version === 2 (Node Trainer)
//
// `getRunner()` (no args) keeps the v1 default so existing call sites
// — particularly the BullMQ worker setup at boot time — remain
// unchanged. `getRunner(configVersion)` returns the version-matching
// runner. Each (engine, version) pair is cached as a separate
// singleton so flipping `ML_RUNNER` mid-test requires
// `resetRunnerCache()`.

import { MockRunner } from './mock-runner';
import { PythonRunner } from './python/python-runner';
import { PythonRunnerV2 } from './python/python-runner-v2';
import type { Runner } from './types';

/** Cache key = `${engine}:${configVersion}` */
const cache = new Map<string, Runner>();


export function getRunner(configVersion: number = 1): Runner {
  const engine = (process.env.ML_RUNNER ?? 'mock').toLowerCase();
  const key = `${engine}:${configVersion}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const fresh = createRunner(engine, configVersion);
  cache.set(key, fresh);
  return fresh;
}


/** Drop all cached runners. Tests use this when toggling ML_RUNNER. */
export function resetRunnerCache(): void {
  cache.clear();
}


function createRunner(engine: string, configVersion: number): Runner {
  if (engine === 'mock') {
    // MockRunner is contract-version-agnostic — it never touches the
    // wire, so v1 and v2 reuse the same instance behaviourally. Two
    // cache entries are fine; they're free.
    return new MockRunner();
  }

  if (engine === 'python') {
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
    if (configVersion === 2) {
      return new PythonRunnerV2({ runnerUrl, token });
    }
    if (configVersion === 1) {
      return new PythonRunner({ runnerUrl, token });
    }
    throw new Error(
      `unknown config_version ${configVersion}; expected 1 (legacy) or 2 (Node Trainer)`,
    );
  }

  throw new Error(
    `unknown ML_RUNNER value '${engine}'; expected 'mock' or 'python'`,
  );
}


export type {
  Runner,
  RunnerInput,
  RunnerOutput,
  RunnerProgressEvent,
} from './types';
