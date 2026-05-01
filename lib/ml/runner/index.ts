// lib/ml/runner/index.ts
//
// Runner factory. PR3 returns MockRunner unconditionally. PR4 will branch
// on env (e.g. ML_RUNNER=python|mock) and add a PythonRunner that talks
// to the sklearn container.

import type { Runner } from './types';
import { MockRunner } from './mock-runner';

let cached: Runner | null = null;

export function getRunner(): Runner {
  if (!cached) {
    cached = new MockRunner();
  }
  return cached;
}

export type { Runner, RunnerInput, RunnerOutput, RunnerProgressEvent } from './types';
