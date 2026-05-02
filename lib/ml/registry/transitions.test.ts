// lib/ml/registry/transitions.test.ts
//
// Tests for transitionStage / listTransitions in the PR5.3 RPC era.
// Pin down:
//   - Happy path delegates to ml_transition_stage RPC with correct args
//   - RBAC matrix (5 roles × representative transitions) enforced before RPC
//   - SQL error mapping (STAGE_INVALID / VERSION_NOT_FOUND tags → typed errors)
//   - Pre-read failures wrapped as STAGE_TRANSITION_FAILED
//   - listTransitions ordering + error wrapping (unchanged from PR5.1)

import { describe, expect, it, vi } from 'vitest';
import type { Role } from '@/lib/graphs/auth';
import { canTransitionStage } from './rbac';
import { makeFakeDb, type FakeDb } from './_fake-supabase';
import type { ModelStage } from './types';
import {
  InsufficientRoleError,
  RegistryError,
  StageInvalidError,
  VersionNotFoundError,
} from './errors';
import {
  listTransitions,
  transitionStage,
} from './transitions';


function seedVersionRow(over: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'v-1',
    model_id: 'm-1',
    version: 1,
    run_id: null,
    artifact_uri: 's3://x',
    artifact_hash: null,
    size_bytes: null,
    signature: { inputs: [], outputs: [] },
    metrics: {},
    stage: 'none',
    description: null,
    created_by: null,
    created_at: 't',
    updated_at: 't',
    ...over,
  };
}

/** Wire up a default RPC handler that simulates ml_transition_stage
 *  and updates the in-memory rows so list tests see consistent state. */
function wireRpc(fake: FakeDb) {
  fake.setRpcHandler('ml_transition_stage', (params) => {
    const versionId = params.p_version_id as string;
    const toStage = params.p_to_stage as ModelStage;
    const row = (fake.rows.ml_model_versions ?? []).find(
      (r) => (r as { id: string }).id === versionId,
    );
    if (!row) {
      return {
        data: null,
        error: { message: `VERSION_NOT_FOUND: ${versionId}`, code: 'P0001' },
      };
    }
    const fromStage = (row as { stage: ModelStage }).stage;
    (row as { stage: ModelStage }).stage = toStage;
    return {
      data: [{
        transition_id: `audit-${Date.now()}`,
        from_stage: fromStage,
        to_stage: toStage,
        comment: (params.p_comment as string | null) ?? null,
        performed_by: (params.p_performed_by as string | null) ?? null,
        performed_at: '2026-05-02T00:00:00.000Z',
      }],
      error: null,
    };
  });
}


// ──────────────────────────────────────────────────────────────────
// canTransitionStage matrix
// ──────────────────────────────────────────────────────────────────


describe('canTransitionStage — RBAC matrix', () => {
  const adminTier: Role[] = ['owner', 'admin'];
  const writeTier: Role[] = ['editor'];
  const readOnly: Role[] = ['viewer', 'guest'];

  const productionTouches: Array<[ModelStage, ModelStage]> = [
    ['staging', 'production'],
    ['production', 'staging'],
    ['production', 'archived'],
    ['none', 'production'],
    ['production', 'none'],
  ];

  const safeTransitions: Array<[ModelStage, ModelStage]> = [
    ['none', 'staging'],
    ['staging', 'archived'],
    ['none', 'archived'],
    ['staging', 'staging'],
    ['archived', 'none'],
  ];

  it('allows production touches only for the admin tier', () => {
    for (const [from, to] of productionTouches) {
      for (const role of adminTier) {
        expect(canTransitionStage(role, from, to)).toBe(true);
      }
      for (const role of [...writeTier, ...readOnly]) {
        expect(canTransitionStage(role, from, to)).toBe(false);
      }
    }
  });

  it('allows safe transitions for the write tier', () => {
    for (const [from, to] of safeTransitions) {
      for (const role of [...adminTier, ...writeTier]) {
        expect(canTransitionStage(role, from, to)).toBe(true);
      }
      for (const role of readOnly) {
        expect(canTransitionStage(role, from, to)).toBe(false);
      }
    }
  });
});


// ──────────────────────────────────────────────────────────────────
// transitionStage — RPC delegation
// ──────────────────────────────────────────────────────────────────


describe('transitionStage — happy paths via RPC', () => {
  it('reads current stage, calls RPC with translated args, returns row', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'none' })],
    });
    wireRpc(fake);

    const result = await transitionStage(fake.client, {
      versionId: 'v-1',
      toStage: 'staging',
      role: 'editor',
      comment: 'first promotion',
      performedBy: 'user_abc',
    });

    expect(result.fromStage).toBe('none');
    expect(result.toStage).toBe('staging');
    expect(result.transition.versionId).toBe('v-1');
    expect(result.transition.fromStage).toBe('none');
    expect(result.transition.toStage).toBe('staging');
    expect(result.transition.comment).toBe('first promotion');
    expect(result.transition.performedBy).toBe('user_abc');

    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0]).toEqual({
      fn: 'ml_transition_stage',
      params: {
        p_version_id:   'v-1',
        p_to_stage:     'staging',
        p_comment:      'first promotion',
        p_performed_by: 'user_abc',
      },
    });

    // Persisted state reflects the change (RPC wrote it).
    expect((fake.rows.ml_model_versions[0] as { stage: ModelStage }).stage).toBe('staging');
  });

  it('null-coerces missing comment + performedBy when calling RPC', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'none' })],
    });
    wireRpc(fake);

    await transitionStage(fake.client, {
      versionId: 'v-1',
      toStage: 'archived',
      role: 'editor',
    });

    expect(fake.rpcCalls[0].params).toMatchObject({
      p_comment: null,
      p_performed_by: null,
    });
  });

  it('handles RPC payload returned as a single object instead of an array', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'none' })],
    });
    fake.setRpcHandler('ml_transition_stage', () => ({
      data: {
        transition_id: 't-direct',
        from_stage: 'none' as ModelStage,
        to_stage: 'staging' as ModelStage,
        comment: null,
        performed_by: null,
        performed_at: 'tnow',
      },
      error: null,
    }));

    const result = await transitionStage(fake.client, {
      versionId: 'v-1',
      toStage: 'staging',
      role: 'editor',
    });
    expect(result.transition.id).toBe('t-direct');
  });

  it('admin can promote to production', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'staging' })],
    });
    wireRpc(fake);

    const result = await transitionStage(fake.client, {
      versionId: 'v-1',
      toStage: 'production',
      role: 'admin',
    });
    expect(result.toStage).toBe('production');
  });

  it('owner can demote from production', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'production' })],
    });
    wireRpc(fake);

    const result = await transitionStage(fake.client, {
      versionId: 'v-1',
      toStage: 'archived',
      role: 'owner',
    });
    expect(result.toStage).toBe('archived');
  });
});


// ──────────────────────────────────────────────────────────────────
// transitionStage — RBAC enforcement
// ──────────────────────────────────────────────────────────────────


describe('transitionStage — RBAC rejections', () => {
  it('rejects editor promoting to production (no RPC call)', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'staging' })],
    });
    wireRpc(fake);

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'production',
        role: 'editor',
      }),
    ).rejects.toBeInstanceOf(InsufficientRoleError);

    expect(fake.rpcCalls).toHaveLength(0);
    expect((fake.rows.ml_model_versions[0] as { stage: string }).stage).toBe('staging');
  });

  it('rejects editor demoting from production', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'production' })],
    });
    wireRpc(fake);

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'editor',
      }),
    ).rejects.toMatchObject({
      code: 'INSUFFICIENT_ROLE',
      role: 'editor',
    });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('rejects viewer for any transition', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'none' })],
    });
    wireRpc(fake);

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'viewer',
      }),
    ).rejects.toBeInstanceOf(InsufficientRoleError);
  });

  it('rejects guest for any transition', async () => {
    const fake = makeFakeDb({
      ml_model_versions: [seedVersionRow({ stage: 'none' })],
    });
    wireRpc(fake);

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'archived',
        role: 'guest',
      }),
    ).rejects.toBeInstanceOf(InsufficientRoleError);
  });
});


// ──────────────────────────────────────────────────────────────────
// transitionStage — failure paths
// ──────────────────────────────────────────────────────────────────


describe('transitionStage — failure paths', () => {
  it('rejects an invalid stage value before any IO', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersionRow()] });
    wireRpc(fake);
    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'banana' as ModelStage,
        role: 'admin',
      }),
    ).rejects.toBeInstanceOf(StageInvalidError);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('throws VersionNotFoundError when the pre-read sees nothing', async () => {
    const fake = makeFakeDb();
    wireRpc(fake);
    await expect(
      transitionStage(fake.client, {
        versionId: 'ghost',
        toStage: 'staging',
        role: 'admin',
      }),
    ).rejects.toBeInstanceOf(VersionNotFoundError);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('wraps pre-read DB errors as STAGE_TRANSITION_FAILED', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersionRow()] });
    wireRpc(fake);
    fake.failNext('ml_model_versions', 'select', { message: 'rls denied' });

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'STAGE_TRANSITION_FAILED' });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('maps SQL STAGE_INVALID tag back to StageInvalidError', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersionRow({ stage: 'none' })] });
    fake.setRpcHandler('ml_transition_stage', () => ({
      data: null,
      error: { message: 'STAGE_INVALID: pickle', code: 'P0001' },
    }));

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'admin',
      }),
    ).rejects.toBeInstanceOf(StageInvalidError);
  });

  it('maps SQL VERSION_NOT_FOUND tag back to VersionNotFoundError', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersionRow({ stage: 'none' })] });
    fake.setRpcHandler('ml_transition_stage', () => ({
      data: null,
      error: { message: 'VERSION_NOT_FOUND: v-x', code: 'P0001' },
    }));

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'admin',
      }),
    ).rejects.toBeInstanceOf(VersionNotFoundError);
  });

  it('wraps unrecognised SQL errors as STAGE_TRANSITION_FAILED', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersionRow({ stage: 'none' })] });
    fake.setRpcHandler('ml_transition_stage', () => ({
      data: null,
      error: { message: 'connection lost' },
    }));

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'STAGE_TRANSITION_FAILED' });
  });

  it('throws when the RPC returns no row (data is empty/array)', async () => {
    const fake = makeFakeDb({ ml_model_versions: [seedVersionRow({ stage: 'none' })] });
    fake.setRpcHandler('ml_transition_stage', () => ({
      data: [] as unknown,
      error: null,
    }) as { data: unknown; error: null });

    await expect(
      transitionStage(fake.client, {
        versionId: 'v-1',
        toStage: 'staging',
        role: 'admin',
      }),
    ).rejects.toMatchObject({ code: 'STAGE_TRANSITION_FAILED' });
  });
});


// ──────────────────────────────────────────────────────────────────
// listTransitions — unchanged from PR5.1
// ──────────────────────────────────────────────────────────────────


describe('listTransitions', () => {
  it('orders by performed_at DESC and respects limit', async () => {
    const fake = makeFakeDb({
      ml_model_stage_transitions: [
        { id: 't-old',   version_id: 'v-1', from_stage: 'none',       to_stage: 'staging',    comment: null, performed_by: null, performed_at: '2026-01-01' },
        { id: 't-new',   version_id: 'v-1', from_stage: 'staging',    to_stage: 'production', comment: null, performed_by: null, performed_at: '2026-05-01' },
        { id: 't-mid',   version_id: 'v-1', from_stage: 'production', to_stage: 'archived',   comment: null, performed_by: null, performed_at: '2026-03-01' },
        { id: 't-other', version_id: 'v-2', from_stage: 'none',       to_stage: 'staging',    comment: null, performed_by: null, performed_at: '2026-12-01' },
      ],
    });

    const list = await listTransitions(fake.client, { versionId: 'v-1' });
    expect(list.map((t) => t.id)).toEqual(['t-new', 't-mid', 't-old']);

    const limited = await listTransitions(fake.client, { versionId: 'v-1', limit: 1 });
    expect(limited).toHaveLength(1);
    expect(limited[0].id).toBe('t-new');
  });

  it('wraps DB errors as STAGE_TRANSITION_FAILED', async () => {
    const fake = makeFakeDb();
    fake.failNext('ml_model_stage_transitions', 'select', { message: 'boom' });
    await expect(
      listTransitions(fake.client, { versionId: 'v-1' }),
    ).rejects.toBeInstanceOf(RegistryError);
  });
});


describe('error class shapes', () => {
  it('InsufficientRoleError carries role + action', () => {
    const err = new InsufficientRoleError('editor', 'transition stage staging → production');
    expect(err.code).toBe('INSUFFICIENT_ROLE');
    expect(err.role).toBe('editor');
    expect(err.action).toContain('staging → production');
    expect(err).toBeInstanceOf(RegistryError);
  });
});

// avoid unused-import lint when 'vi' isn't otherwise referenced
void vi;
