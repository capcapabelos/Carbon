// lib/ml/inference/runModelInference.test.ts
//
// Pin down the security-critical bits of the worker inference entrypoint:
//  - deployment-state gate parity with the predict route (Fase 4)
//  - v1 built-in-only fail-fast for external / notebook-adapter models

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/ml/registry', () => ({
  getModelByName: vi.fn(),
  resolveAlias: vi.fn(),
  getVersionByIdForServing: vi.fn(),
  getAlgorithmForVersion: vi.fn(),
  assertSupportedAlgorithm: vi.fn((a: string) => a),
  deriveTaskFromAlgorithm: vi.fn(() => 'binary_classification'),
}));
vi.mock('@/lib/ml/runner/python/predict', () => ({ predictViaPython: vi.fn() }));

import * as registry from '@/lib/ml/registry';
import { resolveModelForInference } from './runModelInference';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = {} as any;

function setup(opts: { deploymentState?: string; sourceType?: string; adapter?: boolean } = {}) {
  const { deploymentState = 'ready', sourceType = 'upload', adapter = false } = opts;
  (registry.getModelByName as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'm1', name: 'churn' });
  (registry.resolveAlias as ReturnType<typeof vi.fn>).mockResolvedValue({
    versionId: 'v1', deploymentState, lastHealthError: 'boom',
  });
  (registry.getVersionByIdForServing as ReturnType<typeof vi.fn>).mockResolvedValue({
    id: 'v1', version: 3, stage: 'production', sourceType,
    adapterSourcePath: adapter ? 'a.py' : null, adapterClassName: adapter ? 'A' : null,
    algorithm: 'xgboost_classifier', runId: 'r1', artifactHash: 'sha',
    signature: { inputs: [{ name: 'x', type: 'double' }], outputs: [{ name: 'pred', type: 'double' }] },
  });
}

const ARGS = { workspaceId: 'w', modelName: 'churn', alias: 'production' };

beforeEach(() => vi.clearAllMocks());

describe('resolveModelForInference', () => {
  it('resolves a ready built-in model with algorithm/task/signatures', async () => {
    setup({ deploymentState: 'ready' });
    const r = await resolveModelForInference(db, ARGS);
    expect(r.algorithm).toBe('xgboost_classifier');
    expect(r.task).toBe('binary_classification');
    expect(r.signatureOutputs).toEqual([{ name: 'pred', type: 'double' }]);
    expect(r.versionNumber).toBe(3);
  });

  it('serves a degraded deployment (transient re-probe blip)', async () => {
    setup({ deploymentState: 'degraded' });
    await expect(resolveModelForInference(db, ARGS)).resolves.toMatchObject({ modelId: 'm1' });
  });

  it('gates a failed deployment with the health error', async () => {
    setup({ deploymentState: 'failed' });
    await expect(resolveModelForInference(db, ARGS)).rejects.toMatchObject({ code: 'DEPLOYMENT_FAILED' });
  });

  it('gates a pending deployment', async () => {
    setup({ deploymentState: 'pending' });
    await expect(resolveModelForInference(db, ARGS)).rejects.toMatchObject({ code: 'DEPLOYMENT_NOT_READY' });
  });

  it('gates a disabled deployment', async () => {
    setup({ deploymentState: 'disabled' });
    await expect(resolveModelForInference(db, ARGS)).rejects.toMatchObject({ code: 'DEPLOYMENT_DISABLED' });
  });

  it('fails fast on external models (v1 is built-in only)', async () => {
    setup({ sourceType: 'external' });
    await expect(resolveModelForInference(db, ARGS)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_KIND' });
  });

  it('fails fast on notebook user-adapter models', async () => {
    setup({ sourceType: 'upload', adapter: true });
    await expect(resolveModelForInference(db, ARGS)).rejects.toMatchObject({ code: 'UNSUPPORTED_MODEL_KIND' });
  });
});
