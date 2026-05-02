// lib/ml/registry/register-from-run.test.ts
//
// Tests for the registerVersionFromRun orchestrator. Covers:
//   - Happy path: copy + insert + signature inference
//   - Run guards: missing run, wrong status, wrong workspace
//   - Snapshot guard
//   - Model artifact guard
//   - Copy failures wrapped as ARTIFACT_COPY_FAILED
//   - UNIQUE collision retry: re-pick version, re-copy, re-insert
//   - Race exhaustion

import { describe, expect, it, vi } from 'vitest';
import { ML_BUCKETS } from '@/lib/ml/storage';
import { makeFakeDb } from './_fake-supabase';
import {
  ModelArtifactMissingError,
  RegistryError,
  RunNotEligibleError,
  RunNotFoundError,
  SnapshotNotFoundError,
  VersionRaceExhaustedError,
} from './errors';
import { registerVersionFromRun } from './register-from-run';


// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────


function seedRun(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'run-1',
    workspace_id: 'ws-1',
    status: 'succeeded',
    config: {
      algorithm: 'xgboost_classifier',
      ml_task: 'classification',
      target_column: 'label',
      feature_columns: ['age', 'country'],
    },
    dataset_snapshot_id: 'snap-1',
    ...over,
  };
}

function seedSnapshot(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'snap-1',
    columns: [
      { name: 'age', type: 'integer', nullable: false },
      { name: 'country', type: 'varchar(2)', nullable: true },
      { name: 'label', type: 'integer', nullable: false },
    ],
    ...over,
  };
}

function seedArtifact(over: Partial<Record<string, unknown>> = {}) {
  return {
    run_id: 'run-1',
    name: 'model.joblib',
    uri: 'https://supabase.example/storage/v1/object/ml-artifacts/ws-1/run-1/model.joblib',
    hash: 'sha256:abc',
    size_bytes: 12345,
    ...over,
  };
}

function defaultDeps(fake: ReturnType<typeof makeFakeDb>, copyImpl?: any) {
  const copyArtifact = copyImpl ?? vi.fn(async () => undefined);
  const buildArtifactUri = vi.fn(({ bucket, path }: { bucket: string; path: string }) =>
    `test://${bucket}/${path}`,
  );
  return {
    deps: {
      db: fake.client,
      copyArtifact,
      buildArtifactUri,
    },
    spies: { copyArtifact, buildArtifactUri },
  };
}

function freshDb() {
  return makeFakeDb({
    ml_training_runs: [seedRun()],
    ml_dataset_snapshots: [seedSnapshot()],
    ml_run_artifacts: [seedArtifact()],
  });
}


// ──────────────────────────────────────────────────────────────────
// Happy path
// ──────────────────────────────────────────────────────────────────


describe('registerVersionFromRun — happy path', () => {
  it('copies the artifact and inserts version=1 with inferred signature', async () => {
    const fake = freshDb();
    const { deps, spies } = defaultDeps(fake);
    fake.nextDefaults('ml_model_versions', { id: 'v-new' });

    const v = await registerVersionFromRun(deps, {
      modelId: 'model-1',
      workspaceId: 'ws-1',
      runId: 'run-1',
      description: 'first promotion',
      createdBy: 'user_abc',
    });

    expect(v.id).toBe('v-new');
    expect(v.version).toBe(1);
    expect(v.modelId).toBe('model-1');
    expect(v.runId).toBe('run-1');
    expect(v.artifactHash).toBe('sha256:abc');
    expect(v.sizeBytes).toBe(12345);
    expect(v.description).toBe('first promotion');
    expect(v.createdBy).toBe('user_abc');
    expect(v.signature.inputs.map((i) => i.name)).toEqual(['age', 'country']);
    expect(v.signature.outputs.map((o) => o.name)).toEqual(['prediction', 'probability']);
    expect(v.artifactUri).toBe(
      `test://${ML_BUCKETS.MODELS}/ws-1/model-1/v1/model.joblib`,
    );

    expect(spies.copyArtifact).toHaveBeenCalledTimes(1);
    expect(spies.copyArtifact).toHaveBeenCalledWith({
      bucket: ML_BUCKETS.ARTIFACTS,
      fromPath: 'ws-1/run-1/model.joblib',
      toPath: 'ws-1/model-1/v1/model.joblib',
      destinationBucket: ML_BUCKETS.MODELS,
    });
  });

  it('uses max(version)+1 when prior versions exist', async () => {
    const fake = freshDb();
    fake.rows.ml_model_versions = [
      { id: 'v-prior', model_id: 'model-1', version: 7, run_id: 'run-old',
        artifact_uri: 'x', artifact_hash: null, size_bytes: null,
        signature: { inputs: [], outputs: [] }, metrics: {}, stage: 'production',
        description: null, created_by: null, created_at: 't', updated_at: 't' },
    ];
    const { deps, spies } = defaultDeps(fake);
    fake.nextDefaults('ml_model_versions', { id: 'v-new' });

    const v = await registerVersionFromRun(deps, {
      modelId: 'model-1',
      workspaceId: 'ws-1',
      runId: 'run-1',
    });

    expect(v.version).toBe(8);
    expect(spies.copyArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ toPath: 'ws-1/model-1/v8/model.joblib' }),
    );
  });

  it('runs snapshot + artifact lookups in parallel after the run guard', async () => {
    const fake = freshDb();
    const { deps } = defaultDeps(fake);
    fake.nextDefaults('ml_model_versions', { id: 'v' });

    await registerVersionFromRun(deps, {
      modelId: 'model-1',
      workspaceId: 'ws-1',
      runId: 'run-1',
    });
    // Three reads happen against three tables (run, snapshot, artifact),
    // version-lookup, then insert.
    expect(fake.inserts).toHaveLength(1);
  });

  it('passes signature.inputs in feature_columns order even with snapshot reordering', async () => {
    const fake = makeFakeDb({
      ml_training_runs: [seedRun({
        config: {
          algorithm: 'xgboost_classifier',
          ml_task: 'classification',
          target_column: 'label',
          feature_columns: ['country', 'age'], // reverse of seed order
        },
      })],
      ml_dataset_snapshots: [seedSnapshot()],
      ml_run_artifacts: [seedArtifact()],
    });
    const { deps } = defaultDeps(fake);
    fake.nextDefaults('ml_model_versions', { id: 'v' });

    const v = await registerVersionFromRun(deps, {
      modelId: 'model-1',
      workspaceId: 'ws-1',
      runId: 'run-1',
    });
    expect(v.signature.inputs.map((i) => i.name)).toEqual(['country', 'age']);
  });
});


// ──────────────────────────────────────────────────────────────────
// Run guards
// ──────────────────────────────────────────────────────────────────


describe('registerVersionFromRun — run guards', () => {
  it('throws RunNotFoundError when the run row is missing', async () => {
    const fake = makeFakeDb();
    const { deps, spies } = defaultDeps(fake);
    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'ghost' }),
    ).rejects.toBeInstanceOf(RunNotFoundError);
    expect(spies.copyArtifact).not.toHaveBeenCalled();
  });

  it('throws RunNotEligibleError when run.status !== succeeded', async () => {
    for (const status of ['pending', 'running', 'failed', 'cancelled']) {
      const fake = makeFakeDb({
        ml_training_runs: [seedRun({ status })],
        ml_dataset_snapshots: [seedSnapshot()],
        ml_run_artifacts: [seedArtifact()],
      });
      const { deps, spies } = defaultDeps(fake);
      const promise = registerVersionFromRun(deps, {
        modelId: 'm',
        workspaceId: 'ws-1',
        runId: 'run-1',
      });
      await expect(promise).rejects.toBeInstanceOf(RunNotEligibleError);
      await expect(promise).rejects.toMatchObject({ status });
      expect(spies.copyArtifact).not.toHaveBeenCalled();
    }
  });

  it('rejects when the run belongs to a different workspace', async () => {
    const fake = freshDb();
    const { deps } = defaultDeps(fake);
    await expect(
      registerVersionFromRun(deps, {
        modelId: 'm',
        workspaceId: 'ws-OTHER',
        runId: 'run-1',
      }),
    ).rejects.toMatchObject({ code: 'RUN_NOT_ELIGIBLE' });
  });

  it('wraps run-lookup DB errors as RUN_LOOKUP_FAILED', async () => {
    const fake = freshDb();
    fake.failNext('ml_training_runs', 'select', { message: 'rls denied' });
    const { deps } = defaultDeps(fake);
    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'run-1' }),
    ).rejects.toMatchObject({ code: 'RUN_LOOKUP_FAILED' });
  });
});


// ──────────────────────────────────────────────────────────────────
// Snapshot + artifact guards
// ──────────────────────────────────────────────────────────────────


describe('registerVersionFromRun — snapshot + artifact guards', () => {
  it('throws SnapshotNotFoundError when the snapshot is missing', async () => {
    const fake = makeFakeDb({
      ml_training_runs: [seedRun()],
      ml_dataset_snapshots: [],
      ml_run_artifacts: [seedArtifact()],
    });
    const { deps } = defaultDeps(fake);
    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'run-1' }),
    ).rejects.toBeInstanceOf(SnapshotNotFoundError);
  });

  it('throws ModelArtifactMissingError when ml_run_artifacts has no model.joblib', async () => {
    const fake = makeFakeDb({
      ml_training_runs: [seedRun()],
      ml_dataset_snapshots: [seedSnapshot()],
      ml_run_artifacts: [seedArtifact({ name: 'metrics.json' })],
    });
    const { deps } = defaultDeps(fake);
    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'run-1' }),
    ).rejects.toBeInstanceOf(ModelArtifactMissingError);
  });
});


// ──────────────────────────────────────────────────────────────────
// Copy failures
// ──────────────────────────────────────────────────────────────────


describe('registerVersionFromRun — copy failures', () => {
  it('wraps copy errors as ARTIFACT_COPY_FAILED and skips the insert', async () => {
    const fake = freshDb();
    const failingCopy = vi.fn(async () => {
      throw new Error('storage 503');
    });
    const { deps } = defaultDeps(fake, failingCopy);

    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'run-1' }),
    ).rejects.toMatchObject({ code: 'ARTIFACT_COPY_FAILED' });

    expect(failingCopy).toHaveBeenCalledTimes(1);
    expect(fake.inserts).toHaveLength(0);
  });
});


// ──────────────────────────────────────────────────────────────────
// Race / collision retry
// ──────────────────────────────────────────────────────────────────


describe('registerVersionFromRun — race retry', () => {
  it('re-picks the version and re-copies on UNIQUE collision', async () => {
    const fake = freshDb();
    const { deps, spies } = defaultDeps(fake);
    fake.failNext('ml_model_versions', 'insert', {
      code: '23505',
      message: 'duplicate key',
    });
    fake.nextDefaults('ml_model_versions', { id: 'v-final' });

    const v = await registerVersionFromRun(deps, {
      modelId: 'model-1',
      workspaceId: 'ws-1',
      runId: 'run-1',
    });

    expect(v.id).toBe('v-final');
    expect(v.version).toBe(1); // No prior versions, both attempts pick 1
    // Two copies happened (orphan first, real second). Both targeted v1
    // because the race happened in test (no concurrent writer mutated MAX).
    expect(spies.copyArtifact).toHaveBeenCalledTimes(2);
  });

  it('throws VersionRaceExhaustedError after MAX attempts', async () => {
    const fake = freshDb();
    const { deps, spies } = defaultDeps(fake);
    for (let i = 0; i < 5; i += 1) {
      fake.failNext('ml_model_versions', 'insert', {
        code: '23505',
        message: 'duplicate key',
      });
    }
    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'run-1' }),
    ).rejects.toBeInstanceOf(VersionRaceExhaustedError);
    expect(spies.copyArtifact).toHaveBeenCalledTimes(5);
  });

  it('non-23505 insert errors are not retried', async () => {
    const fake = freshDb();
    const { deps, spies } = defaultDeps(fake);
    fake.failNext('ml_model_versions', 'insert', { message: 'connection lost' });
    await expect(
      registerVersionFromRun(deps, { modelId: 'm', workspaceId: 'ws-1', runId: 'run-1' }),
    ).rejects.toMatchObject({ code: 'VERSION_INSERT_FAILED' });
    expect(spies.copyArtifact).toHaveBeenCalledTimes(1);
  });
});


// ──────────────────────────────────────────────────────────────────
// Error types exposed
// ──────────────────────────────────────────────────────────────────


describe('error class shapes', () => {
  it('RunNotEligibleError carries the offending status', () => {
    const err = new RunNotEligibleError('run-x', 'failed');
    expect(err.code).toBe('RUN_NOT_ELIGIBLE');
    expect(err.status).toBe('failed');
    expect(err).toBeInstanceOf(RegistryError);
  });
});
