// lib/ml/runs/use-deployment-context.test.ts
//
// Pure-helper coverage for the deployment-context hook. The hook
// itself is just a TanStack Query composer (same testing posture as
// use-run-detail.test.ts: we don't render the hook because the project
// doesn't ship @testing-library/react). What it OWNS — the routing
// rules between native and external sources, the model-API derivation,
// the canonical-id resolution priority — lives in pure functions that
// are testable without a React tree.

import { describe, expect, it } from 'vitest';
import type {
  ModelAlias,
  ModelSignature,
  ModelVersion,
} from '@/lib/ml/registry';
import type { RunDetailResponse } from './types-detail';
import {
  pickCurrentAlias,
  pickLatestVersion,
  resolveCanonicalModelId,
  resolveModelApi,
  signatureToModelApi,
} from './use-deployment-context';


// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────


function makeVersion(over: Partial<ModelVersion> = {}): ModelVersion {
  return {
    id: 'v-1',
    modelId: 'm-1',
    version: 1,
    runId: null,
    artifactUri: null,
    artifactHash: null,
    sizeBytes: null,
    signature: { inputs: [], outputs: [] },
    metrics: {},
    stage: 'none',
    status: 'ready',
    failureReason: null,
    algorithm: null,
    sourceType: 'external',
    externalMode: null,
    externalConfig: null,
    adapterSourcePath: null,
    adapterClassName: null,
    description: null,
    createdBy: null,
    createdAt: '2026-05-26T00:00:00Z',
    updatedAt: '2026-05-26T00:00:00Z',
    ...over,
  };
}


function makeAlias(over: Partial<ModelAlias> = {}): ModelAlias {
  return {
    id: 'a-1',
    modelId: 'm-1',
    alias: '@production',
    versionId: 'v-1',
    createdBy: null,
    createdAt: '2026-05-26T00:00:00Z',
    updatedAt: '2026-05-26T00:00:00Z',
    deploymentState: 'ready',
    resources: {},
    lastHealthAt: null,
    lastHealthStatus: null,
    lastHealthError: null,
    disabledAt: null,
    disabledBy: null,
    ...over,
  };
}


function makeRunDetail(over: { snapshot?: RunDetailResponse['snapshot'] } = {}): RunDetailResponse {
  return {
    run: {
      id: 'run-1',
      workspace_id: 'ws-1',
      name: 'r',
      description: null,
      dataset_snapshot_id: 'snap-1',
      model_id: 'm-1',
      config: {},
      purpose: 'regression',
      config_version: 2,
      status: 'succeeded',
      error: null,
      error_code: null,
      bullmq_job_id: null,
      idempotency_key: null,
      started_at: null,
      finished_at: null,
      duration_ms: null,
      initiated_by: null,
      created_at: '2026-05-26T00:00:00Z',
      updated_at: '2026-05-26T00:00:00Z',
    },
    snapshot: over.snapshot ?? null,
    params: [],
    metrics: [],
    artifacts: [],
  };
}


// ──────────────────────────────────────────────────────────────────
// resolveCanonicalModelId
// ──────────────────────────────────────────────────────────────────


describe('resolveCanonicalModelId', () => {
  it('prefers the configurations source over run.model_id', () => {
    const out = resolveCanonicalModelId({
      configurations: [{ id: 'c1', modelId: 'CANON' }],
      runModelId: 'LEGACY',
    });
    expect(out).toBe('CANON');
  });

  it('falls back to runModelId when configurations is empty', () => {
    expect(resolveCanonicalModelId({
      configurations: [],
      runModelId: 'LEGACY',
    })).toBe('LEGACY');
  });

  it('falls back to runModelId when configurations is undefined', () => {
    expect(resolveCanonicalModelId({
      configurations: undefined,
      runModelId: 'LEGACY',
    })).toBe('LEGACY');
  });

  it('returns null when neither source resolved', () => {
    expect(resolveCanonicalModelId({
      configurations: [],
      runModelId: null,
    })).toBeNull();
  });

  it('ignores configurations rows past the first', () => {
    // Defensive: even if the API returned more, we only consume index 0.
    const out = resolveCanonicalModelId({
      configurations: [
        { id: 'c1', modelId: 'PICK' },
        { id: 'c2', modelId: 'IGNORE' },
      ],
      runModelId: null,
    });
    expect(out).toBe('PICK');
  });
});


// ──────────────────────────────────────────────────────────────────
// pickLatestVersion
// ──────────────────────────────────────────────────────────────────


describe('pickLatestVersion', () => {
  it('returns versions[0] (the list is DESC-ordered upstream)', () => {
    const v1 = makeVersion({ id: 'v3', version: 3 });
    const v2 = makeVersion({ id: 'v2', version: 2 });
    const out = pickLatestVersion([v1, v2]);
    expect(out?.id).toBe('v3');
  });

  it('returns null on empty input', () => {
    expect(pickLatestVersion([])).toBeNull();
  });
});


// ──────────────────────────────────────────────────────────────────
// pickCurrentAlias
// ──────────────────────────────────────────────────────────────────


describe('pickCurrentAlias', () => {
  it('returns the alias whose versionId matches latestVersion', () => {
    const v = makeVersion({ id: 'v-target' });
    const aliases = [
      makeAlias({ id: 'a-other', versionId: 'v-other' }),
      makeAlias({ id: 'a-match',  versionId: 'v-target' }),
    ];
    expect(pickCurrentAlias(aliases, v)?.id).toBe('a-match');
  });

  it('returns null when latestVersion is null', () => {
    expect(pickCurrentAlias([makeAlias()], null)).toBeNull();
  });

  it('returns null when no alias points at the latest version', () => {
    const v = makeVersion({ id: 'v-fresh' });
    const aliases = [makeAlias({ versionId: 'v-old' })];
    expect(pickCurrentAlias(aliases, v)).toBeNull();
  });

  it('returns the first match when multiple aliases share a version', () => {
    // Defensive: schema doesn't enforce one-alias-per-version, so we
    // pick deterministically (first match by array order).
    const v = makeVersion({ id: 'v-multi' });
    const aliases = [
      makeAlias({ id: 'a-first',  versionId: 'v-multi' }),
      makeAlias({ id: 'a-second', versionId: 'v-multi' }),
    ];
    expect(pickCurrentAlias(aliases, v)?.id).toBe('a-first');
  });
});


// ──────────────────────────────────────────────────────────────────
// signatureToModelApi
// ──────────────────────────────────────────────────────────────────


describe('signatureToModelApi', () => {
  it('projects inputs and outputs verbatim', () => {
    const sig: ModelSignature = {
      inputs: [
        { name: 'x', type: 'float', nullable: false },
        { name: 'y', type: 'string' },
      ],
      outputs: [
        { name: 'pred', type: 'float' },
      ],
    };
    const out = signatureToModelApi(sig);
    expect(out.inputs).toEqual([
      { name: 'x', type: 'float', nullable: false },
      { name: 'y', type: 'string', nullable: true },
    ]);
    expect(out.outputs).toEqual([
      { name: 'pred', type: 'float', nullable: true },
    ]);
  });

  it('falls back nullable from optional when nullable is unset', () => {
    const sig: ModelSignature = {
      inputs: [
        // optional=false should make nullable=false; absent nullable
        // means we honour optional as the only signal
        { name: 'a', type: 'int', optional: false } as any,
        { name: 'b', type: 'int', optional: true } as any,
      ],
      outputs: [],
    };
    const out = signatureToModelApi(sig);
    expect(out.inputs[0].nullable).toBe(false);
    expect(out.inputs[1].nullable).toBe(true);
  });

  it('defaults nullable=true when neither nullable nor optional is set', () => {
    const out = signatureToModelApi({
      inputs: [{ name: 'a', type: 'int' }],
      outputs: [],
    });
    expect(out.inputs[0].nullable).toBe(true);
  });

  it('returns empty arrays when signature has no fields', () => {
    const out = signatureToModelApi({ inputs: [], outputs: [] });
    expect(out.inputs).toEqual([]);
    expect(out.outputs).toEqual([]);
    expect(out.targetColumn).toBeNull();
  });

  it('always sets targetColumn=null (external has no concept of one)', () => {
    const out = signatureToModelApi({
      inputs: [{ name: 'x', type: 'float' }],
      outputs: [{ name: 'y', type: 'float' }],
    });
    expect(out.targetColumn).toBeNull();
  });
});


// ──────────────────────────────────────────────────────────────────
// resolveModelApi — the routing decision the hook owns
// ──────────────────────────────────────────────────────────────────


describe('resolveModelApi — native source', () => {
  it('derives from the snapshot when run detail is present and has columns', () => {
    const snapshot = {
      id: 'snap-1',
      dataset_id: 'ds-1',
      version: 1,
      row_count: 100,
      schema_hash: 'h',
      columns: [
        { name: 'sales', type: 'float', nullable: false },
        { name: 'season', type: 'string', nullable: true },
      ],
      storage_uri: null,
      storage_format: 'parquet' as const,
      created_at: '2026-05-26T00:00:00Z',
    };
    const runDetail = makeRunDetail({ snapshot });
    const out = resolveModelApi({
      source: { kind: 'native', runId: 'r-1' },
      runDetail,
      latestVersion: null,
    });
    expect(out.modelApiSource).toBe('snapshot');
    // deriveModelApi puts every column in inputs when no target is
    // declared in the run config — what matters here is that the
    // routing landed on the snapshot path with non-empty schema.
    expect(out.modelApi.inputs.length).toBeGreaterThan(0);
  });

  it('falls through to undeclared when native has no run detail yet', () => {
    const out = resolveModelApi({
      source: { kind: 'native', runId: 'r-1' },
      runDetail: null,
      latestVersion: null,
    });
    expect(out.modelApiSource).toBe('undeclared');
    expect(out.modelApi.inputs).toEqual([]);
    expect(out.modelApi.outputs).toEqual([]);
  });

  it('falls through to undeclared when native run detail has no snapshot', () => {
    // deriveModelApi returns null in that case
    const out = resolveModelApi({
      source: { kind: 'native', runId: 'r-1' },
      runDetail: makeRunDetail({ snapshot: null }),
      latestVersion: null,
    });
    expect(out.modelApiSource).toBe('undeclared');
  });

  it('ignores latestVersion.signature on the native path', () => {
    // Native path takes its schema from the snapshot, never the version
    // signature — even if a version with a populated signature exists.
    const version = makeVersion({
      signature: { inputs: [{ name: 'x', type: 'int' }], outputs: [] },
    });
    const out = resolveModelApi({
      source: { kind: 'native', runId: 'r-1' },
      runDetail: null,
      latestVersion: version,
    });
    expect(out.modelApiSource).toBe('undeclared');
  });

  it('uses latestVersion.signature on the native path with no run anchor (notebook-imported upload)', () => {
    // runId === '' means there is no training run — a notebook-imported
    // upload, whose schema lives on the version row. Project it so Live
    // Inference auto-fills the request body and Model API lists fields.
    const version = makeVersion({
      signature: { inputs: [{ name: 'x', type: 'int' }], outputs: [] },
    });
    const out = resolveModelApi({
      source: { kind: 'native', runId: '' },
      runDetail: null,
      latestVersion: version,
    });
    expect(out.modelApiSource).toBe('version-signature');
    expect(out.modelApi.inputs.length).toBeGreaterThan(0);
  });
});


describe('resolveModelApi — external source', () => {
  it('projects the version signature when it has fields', () => {
    const version = makeVersion({
      signature: {
        inputs: [{ name: 'f', type: 'float' }],
        outputs: [{ name: 'p', type: 'float' }],
      },
    });
    const out = resolveModelApi({
      source: { kind: 'external' },
      runDetail: null,
      latestVersion: version,
    });
    expect(out.modelApiSource).toBe('version-signature');
    expect(out.modelApi.inputs).toHaveLength(1);
    expect(out.modelApi.inputs[0].name).toBe('f');
    expect(out.modelApi.outputs).toHaveLength(1);
  });

  it('falls through to undeclared when latestVersion is null', () => {
    const out = resolveModelApi({
      source: { kind: 'external' },
      runDetail: null,
      latestVersion: null,
    });
    expect(out.modelApiSource).toBe('undeclared');
  });

  it('falls through to undeclared when signature exists but has no fields', () => {
    const version = makeVersion({
      signature: { inputs: [], outputs: [] },
    });
    const out = resolveModelApi({
      source: { kind: 'external' },
      runDetail: null,
      latestVersion: version,
    });
    expect(out.modelApiSource).toBe('undeclared');
  });

  it('reads fields when only outputs are declared (asymmetric)', () => {
    // Some external endpoints only declare their output shape (the
    // client provides whatever inputs the model documentation says).
    // We still mark it 'version-signature' so the card knows.
    const version = makeVersion({
      signature: { inputs: [], outputs: [{ name: 'p', type: 'float' }] },
    });
    const out = resolveModelApi({
      source: { kind: 'external' },
      runDetail: null,
      latestVersion: version,
    });
    expect(out.modelApiSource).toBe('version-signature');
    expect(out.modelApi.inputs).toEqual([]);
    expect(out.modelApi.outputs).toHaveLength(1);
  });

  it('ignores runDetail on the external path (defensive)', () => {
    // External versions don't have a run; if runDetail somehow leaked
    // in (e.g. caller bug), we still respect the source discriminator.
    const out = resolveModelApi({
      source: { kind: 'external' },
      runDetail: makeRunDetail({
        snapshot: {
          id: 'snap', dataset_id: 'ds', version: 1, row_count: 10,
          schema_hash: 'h',
          columns: [{ name: 'x', type: 'float', nullable: true }],
          storage_uri: null, storage_format: 'parquet' as const,
          created_at: '2026-05-26T00:00:00Z',
        },
      }),
      latestVersion: null,
    });
    expect(out.modelApiSource).toBe('undeclared');
  });
});
