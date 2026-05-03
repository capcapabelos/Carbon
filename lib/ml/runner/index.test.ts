// lib/ml/runner/index.test.ts

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockRunner } from './mock-runner';
import { PythonRunner } from './python/python-runner';
import { getRunner, resetRunnerCache } from './index';


function clearEnv() {
  delete process.env.ML_RUNNER;
  delete process.env.ML_RUNNER_URL;
  delete process.env.ML_RUNNER_TOKEN;
}


describe('runner factory', () => {
  beforeEach(() => {
    clearEnv();
    resetRunnerCache();
  });

  afterEach(() => {
    clearEnv();
    resetRunnerCache();
  });

  it('defaults to MockRunner when ML_RUNNER is not set', () => {
    const runner = getRunner();
    expect(runner).toBeInstanceOf(MockRunner);
    expect(runner.name).toBe('mock');
  });

  it('returns MockRunner explicitly when ML_RUNNER=mock', () => {
    process.env.ML_RUNNER = 'mock';
    const runner = getRunner();
    expect(runner).toBeInstanceOf(MockRunner);
  });

  it('treats ML_RUNNER value case-insensitively', () => {
    process.env.ML_RUNNER = 'MOCK';
    expect(getRunner()).toBeInstanceOf(MockRunner);
  });

  it('returns PythonRunner when ML_RUNNER=python with URL + TOKEN set', () => {
    process.env.ML_RUNNER = 'python';
    process.env.ML_RUNNER_URL = 'http://runner.local';
    process.env.ML_RUNNER_TOKEN = 'tok-xyz';

    const runner = getRunner();
    expect(runner).toBeInstanceOf(PythonRunner);
    expect(runner.name).toBe('python');
  });

  it('throws when ML_RUNNER=python without ML_RUNNER_URL', () => {
    process.env.ML_RUNNER = 'python';
    process.env.ML_RUNNER_TOKEN = 'tok-xyz';
    expect(() => getRunner()).toThrow(/ML_RUNNER_URL/);
  });

  it('throws when ML_RUNNER=python without ML_RUNNER_TOKEN', () => {
    process.env.ML_RUNNER = 'python';
    process.env.ML_RUNNER_URL = 'http://runner.local';
    expect(() => getRunner()).toThrow(/ML_RUNNER_TOKEN/);
  });

  it('throws on unknown ML_RUNNER value', () => {
    process.env.ML_RUNNER = 'k8s';
    expect(() => getRunner()).toThrow(/unknown ML_RUNNER/);
  });

  it('caches the runner across calls', () => {
    const a = getRunner();
    const b = getRunner();
    expect(a).toBe(b);
  });

  it('resetRunnerCache lets the env switch take effect', () => {
    expect(getRunner()).toBeInstanceOf(MockRunner);

    process.env.ML_RUNNER = 'python';
    process.env.ML_RUNNER_URL = 'http://r';
    process.env.ML_RUNNER_TOKEN = 't';

    // Without resetting, the cached MockRunner is still returned.
    expect(getRunner()).toBeInstanceOf(MockRunner);

    resetRunnerCache();
    expect(getRunner()).toBeInstanceOf(PythonRunner);
  });
});
