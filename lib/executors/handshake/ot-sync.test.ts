// ═══════════════════════════════════════════════════════════════════
// lib/executors/handshake/ot-sync.test.ts — Fase 4.1.2 + 4.1.3
//
// Tests puros del core (4.1.2) + tests integration del persistence
// layer (4.1.3) con supabaseRLS y emitOntologyChange mockeados.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ─── Mocks SOLO para los tests de syncOutputToOntology ─────────────
// Importante: deben declararse ANTES de importar el módulo bajo test.

vi.mock('@/lib/db/supabase-rls', () => {
  return {
    supabaseRLS: {
      from: vi.fn(),
    },
  };
});

vi.mock('@/lib/chains', () => ({
  emitOntologyChange: vi.fn(async () => ({ emitted: true })),
}));

import { supabaseRLS } from '@/lib/db/supabase-rls';
import { emitOntologyChange } from '@/lib/chains';
import {
  DEFAULT_CONFLICT_POLICY,
  NotImplementedConflictPolicyError,
  NotImplementedIdentityKindError,
  applyConflictPolicy,
  buildIdempotencyKey,
  buildPreparedRow,
  getConflictPolicy,
  resolveName,
  resolvePrimaryKey,
  shouldSync,
  syncOutputToOntology,
  syncReciprocalCreate,
  type PreparedRow,
  type SyncContext,
} from './ot-sync';

const mockFrom              = supabaseRLS.from              as ReturnType<typeof vi.fn>;
const mockEmitOntologyChange = emitOntologyChange            as ReturnType<typeof vi.fn>;
import type {
  Handshake,
  Identity,
  InboundBinding,
} from '@/lib/handshake/types';
import type { LoadedHandshake, ResolvedIdentity, ResolvedOtItem } from './types';

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

const HASH = 'a'.repeat(64);

function item(
  properties: Record<string, unknown>,
  externalId?: string,
  raw?: unknown,
): ResolvedOtItem {
  return {
    properties,
    externalIdentity: externalId ? { externalId } : null,
    raw: raw ?? { id: externalId, fields: properties },
  };
}

function ib(
  otProperty: string,
  serviceField: string,
  otDataType: InboundBinding['otDataType'] = 'String',
): InboundBinding {
  return {
    id: `ib_${otProperty}`,
    handshakeId: 'hs_1',
    otProperty,
    otDataType,
    serviceField,
    serviceNativeType: 'mock:string',
    sortOrder: 0,
  };
}

function loaded(overrides: {
  identity?: Identity;
  inbound?: InboundBinding[];
  primaryKeyColumn?: string | null;
  titleColumn?: string | null;
  policies?: Handshake['policies'];
} = {}): LoadedHandshake {
  return {
    handshake: {
      id: 'hs_1',
      actionTypeId: 'at_1',
      actionTypeVersionId: 'atv_1',
      workspaceId: 'ws_1',
      objectTypeId: 'ot_1',
      contract: 'reciprocal',
      service: 'mock',
      resource: 'thing',
      operation: 'create',
      identity: overrides.identity ?? { kind: 'externalId', otProperty: 'externalId', serviceField: 'id' },
      outbound: [],
      inbound: overrides.inbound ?? [],
      policies: overrides.policies ?? {},
      serviceSchemaSnapshot: { service: 'mock', version: '1', discoveredAt: '2026-01-01T00:00:00.000Z', serviceData: {} },
      handshakeHash: HASH,
      signedAt: '2026-04-27T00:00:00.000Z',
      signedBy: 'user_1',
    },
    adapter: {} as any,
    versionNumber: 1,
    ot: {
      id: 'ot_1',
      primaryKeyColumn: overrides.primaryKeyColumn !== undefined ? overrides.primaryKeyColumn : 'externalId',
      titleColumn:      overrides.titleColumn      !== undefined ? overrides.titleColumn      : 'name',
    },
  };
}

// ────────────────────────────────────────────────────────────────────
// shouldSync
// ────────────────────────────────────────────────────────────────────

describe('shouldSync', () => {
  it.each([
    ['inbound',     true],
    ['reciprocal',  true],
    ['outbound',    false],
  ] as const)('shouldSync(%s) === %s', (contract, expected) => {
    expect(shouldSync(contract)).toBe(expected);
  });
});

// ────────────────────────────────────────────────────────────────────
// resolvePrimaryKey
// ────────────────────────────────────────────────────────────────────

describe('resolvePrimaryKey', () => {
  describe('externalId kind', () => {
    const id: Identity = { kind: 'externalId', otProperty: 'externalId', serviceField: 'id' };

    it('returns the captured externalId as primaryKey', () => {
      const r = resolvePrimaryKey(item({ name: 'A' }, 'rec_xyz'), id, HASH);
      expect(r).toEqual({ primaryKey: 'rec_xyz' });
    });

    it('coerces non-string externalIds to string', () => {
      const it = item({}, undefined);
      it.externalIdentity = { externalId: 12345 as any };
      const r = resolvePrimaryKey(it, id, HASH);
      expect(r).toEqual({ primaryKey: '12345' });
    });

    it('skips when externalIdentity is null', () => {
      const r = resolvePrimaryKey(item({ name: 'A' }), id, HASH);
      expect('skip' in r && r.skip).toBe(true);
      if ('skip' in r) expect(r.reason).toMatch(/did not return an id/);
    });

    it('skips when externalId is empty string', () => {
      const it = item({ name: 'A' });
      it.externalIdentity = { externalId: '' };
      const r = resolvePrimaryKey(it, id, HASH);
      expect('skip' in r && r.skip).toBe(true);
    });
  });

  describe('fieldMatch kind', () => {
    const id: Identity = { kind: 'fieldMatch', mergeKeys: [{ outboundBindingId: 'ob_1', priority: 0 }] };

    it('Path A — uses externalId when service returns it (Airtable upsert)', () => {
      const r = resolvePrimaryKey(item({ Email: 'a@b.com' }, 'rec_abc'), id, HASH);
      expect(r).toEqual({ primaryKey: 'rec_abc' });
    });

    it('Path A wins over Path C: externalId beats request mergeFields if both', () => {
      const requestId: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' },
      };
      const r = resolvePrimaryKey(
        item({ Email: 'a@b.com' }, 'rec_abc'), id, HASH, requestId,
      );
      // External id (response) wins — Airtable preserves recordId regression.
      expect(r).toEqual({ primaryKey: 'rec_abc' });
    });

    it('Path B — uses response-side mergeKeys when externalId absent', () => {
      const itemWithMergeKeys: ResolvedOtItem = {
        properties: { name: 'Alice' },
        externalIdentity: { mergeKeys: { customerId: 'cust_001' } },
        raw: {},
      };
      const r = resolvePrimaryKey(itemWithMergeKeys, id, HASH);
      expect(r).toEqual({ primaryKey: 'cust_001' });
    });

    it('Path C (Fase 8.2) — request-side mergeFields when response empty (DynamoDB user-keyed)', () => {
      const requestId: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: { customerId: 'cust_001' },
      };
      const r = resolvePrimaryKey(item({ Email: 'a@b.com' }), id, HASH, requestId);
      expect(r).toEqual({ primaryKey: 'cust_001' });
    });

    it('Path C — composite key (HASH+RANGE) joined with "|", alphabetical', () => {
      const requestId: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: { sk: '2026-04-27', pk: 'EVENT' },
      };
      const r = resolvePrimaryKey(item({}), id, HASH, requestId);
      // Sort alphabetical: pk before sk → 'EVENT|2026-04-27'
      expect(r).toEqual({ primaryKey: 'EVENT|2026-04-27' });
    });

    it('Path C — deterministic regardless of mergeFields key order', () => {
      const requestA: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: { sk: 'A', pk: 'B' },
      };
      const requestB: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: { pk: 'B', sk: 'A' },
      };
      const a = resolvePrimaryKey(item({}), id, HASH, requestA);
      const b = resolvePrimaryKey(item({}), id, HASH, requestB);
      expect((a as any).primaryKey).toBe((b as any).primaryKey);
    });

    it('Path C — coerces numbers/booleans to string', () => {
      const requestId: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: { sk: 1700000000, pk: true },
      };
      const r = resolvePrimaryKey(item({}), id, HASH, requestId);
      expect((r as any).primaryKey).toBe('true|1700000000');
    });

    it('skips when neither response NOR request resolves any merge keys', () => {
      const r = resolvePrimaryKey(item({ Email: 'a@b.com' }), id, HASH);
      expect('skip' in r && r.skip).toBe(true);
      if ('skip' in r) {
        expect(r.reason).toMatch(/neither response nor request/);
      }
    });

    it('skips with empty request mergeFields (defensive)', () => {
      const requestId: ResolvedIdentity = {
        kind: 'fieldMatch', mergeFields: {},
      };
      const r = resolvePrimaryKey(item({ Email: 'a@b.com' }), id, HASH, requestId);
      expect('skip' in r && r.skip).toBe(true);
    });

    it('ignores requestIdentity if its kind ≠ fieldMatch (defensive)', () => {
      const requestId: ResolvedIdentity = { kind: 'none' };
      const r = resolvePrimaryKey(item({ Email: 'a@b.com' }), id, HASH, requestId);
      expect('skip' in r && r.skip).toBe(true);
    });
  });

  describe('insertOnly kind', () => {
    const id: Identity = { kind: 'insertOnly' };

    it('returns a deterministic synthetic PK from item content', () => {
      const it1 = item({}, undefined, { fields: { Name: 'X' }, id: '1' });
      const r1 = resolvePrimaryKey(it1, id, HASH);
      const r2 = resolvePrimaryKey(it1, id, HASH);
      expect(r1).toEqual(r2);
      expect('primaryKey' in r1 && r1.primaryKey).toMatch(/^[0-9a-f]{32}$/);
    });

    it('produces different PKs for different items', () => {
      const a = resolvePrimaryKey(item({}, undefined, { fields: { Name: 'X' } }), id, HASH);
      const b = resolvePrimaryKey(item({}, undefined, { fields: { Name: 'Y' } }), id, HASH);
      expect((a as any).primaryKey).not.toBe((b as any).primaryKey);
    });

    it('produces different PKs across handshake versions (different hash)', () => {
      const it = item({}, undefined, { fields: { Name: 'X' } });
      const a = resolvePrimaryKey(it, id, 'a'.repeat(64));
      const b = resolvePrimaryKey(it, id, 'b'.repeat(64));
      expect((a as any).primaryKey).not.toBe((b as any).primaryKey);
    });

    it('PK is invariant under JSON key reorder (canonicalization)', () => {
      const r1 = resolvePrimaryKey(
        item({}, undefined, { id: 'x', fields: { A: 1, B: 2 } }), id, HASH);
      const r2 = resolvePrimaryKey(
        item({}, undefined, { fields: { B: 2, A: 1 }, id: 'x' }), id, HASH);
      expect((r1 as any).primaryKey).toBe((r2 as any).primaryKey);
    });
  });

  describe('compound kind', () => {
    it('throws NotImplementedIdentityKindError', () => {
      const id: Identity = { kind: 'compound', expression: '$x' };
      expect(() => resolvePrimaryKey(item({}), id, HASH))
        .toThrow(NotImplementedIdentityKindError);
    });
  });

  describe('none kind', () => {
    it('returns skip with unreachable reason (defensive)', () => {
      const r = resolvePrimaryKey(item({}), { kind: 'none' }, HASH);
      expect('skip' in r && r.skip).toBe(true);
      if ('skip' in r) expect(r.reason).toMatch(/unreachable/);
    });
  });
});

// ────────────────────────────────────────────────────────────────────
// resolveName
// ────────────────────────────────────────────────────────────────────

describe('resolveName', () => {
  it('reads title from properties when binding exists', () => {
    const ot = { id: 'ot_1', primaryKeyColumn: 'id', titleColumn: 'name' };
    const inbound = [ib('name', 'Name')];
    const it = item({ name: 'Alice' });
    expect(resolveName(it, ot, inbound, 'rec_xyz')).toBe('Alice');
  });

  it('falls back to primaryKey when titleColumn is null', () => {
    const ot = { id: 'ot_1', primaryKeyColumn: 'id', titleColumn: null };
    expect(resolveName(item({ name: 'Alice' }), ot, [], 'rec_xyz')).toBe('rec_xyz');
  });

  it('falls back to primaryKey when titleColumn lacks inbound binding', () => {
    const ot = { id: 'ot_1', primaryKeyColumn: 'id', titleColumn: 'name' };
    // No inbound binding for 'name' → cannot trust the value
    expect(resolveName(item({ name: 'Alice' }), ot, [], 'rec_xyz')).toBe('rec_xyz');
  });

  it('falls back to primaryKey when titleColumn binding exists but value is null', () => {
    const ot = { id: 'ot_1', primaryKeyColumn: 'id', titleColumn: 'name' };
    const inbound = [ib('name', 'Name')];
    expect(resolveName(item({ name: null }), ot, inbound, 'rec_xyz')).toBe('rec_xyz');
  });

  it('coerces non-string title values to string', () => {
    const ot = { id: 'ot_1', primaryKeyColumn: 'id', titleColumn: 'count' };
    const inbound = [ib('count', 'Count', 'Integer')];
    expect(resolveName(item({ count: 42 }), ot, inbound, 'rec_xyz')).toBe('42');
  });
});

// ────────────────────────────────────────────────────────────────────
// buildIdempotencyKey
// ────────────────────────────────────────────────────────────────────

describe('buildIdempotencyKey', () => {
  it('is deterministic for the same inputs', () => {
    const it = item({ name: 'A' }, 'rec_1');
    const args = { handshakeHash: HASH, primaryKey: 'rec_1', item: it, identityKind: 'externalId' as const };
    expect(buildIdempotencyKey(args)).toBe(buildIdempotencyKey(args));
  });

  it('returns SHA-256 hex (64 chars)', () => {
    const it = item({}, 'rec_1');
    const k = buildIdempotencyKey({ handshakeHash: HASH, primaryKey: 'rec_1', item: it, identityKind: 'externalId' });
    expect(k).toMatch(/^[0-9a-f]{64}$/);
  });

  it('differs across handshakeHash (version bump invalidates)', () => {
    const it = item({}, 'rec_1');
    const a = buildIdempotencyKey({ handshakeHash: 'a'.repeat(64), primaryKey: 'rec_1', item: it, identityKind: 'externalId' });
    const b = buildIdempotencyKey({ handshakeHash: 'b'.repeat(64), primaryKey: 'rec_1', item: it, identityKind: 'externalId' });
    expect(a).not.toBe(b);
  });

  it('differs across primary keys', () => {
    const it = item({}, 'rec_1');
    const a = buildIdempotencyKey({ handshakeHash: HASH, primaryKey: 'rec_1', item: it, identityKind: 'externalId' });
    const b = buildIdempotencyKey({ handshakeHash: HASH, primaryKey: 'rec_2', item: it, identityKind: 'externalId' });
    expect(a).not.toBe(b);
  });

  it('insertOnly varies with item content (avoids batch collision)', () => {
    const a = buildIdempotencyKey({
      handshakeHash: HASH, primaryKey: 'pk_synth_1',
      item: item({}, undefined, { fields: { Name: 'X' } }),
      identityKind: 'insertOnly',
    });
    const b = buildIdempotencyKey({
      handshakeHash: HASH, primaryKey: 'pk_synth_2',
      item: item({}, undefined, { fields: { Name: 'Y' } }),
      identityKind: 'insertOnly',
    });
    expect(a).not.toBe(b);
  });

  it('externalId ignores item content (only PK + hash matter)', () => {
    const a = buildIdempotencyKey({
      handshakeHash: HASH, primaryKey: 'rec_1',
      item: item({ name: 'A' }, 'rec_1'),
      identityKind: 'externalId',
    });
    const b = buildIdempotencyKey({
      handshakeHash: HASH, primaryKey: 'rec_1',
      item: item({ name: 'B' }, 'rec_1'),
      identityKind: 'externalId',
    });
    expect(a).toBe(b);
  });
});

// ────────────────────────────────────────────────────────────────────
// applyConflictPolicy
// ────────────────────────────────────────────────────────────────────

function preparedRow(properties: Record<string, unknown>): PreparedRow['row'] {
  return {
    object_type_id: 'ot_1',
    workspace_id: 'ws_1',
    user_id: 'u_1',
    name: 'Alice',
    primary_key: 'rec_1',
    properties,
    status: 'active',
    created_by: 'handshake:hs_1',
    metadata: {},
    source_idempotency_key: 'k'.repeat(64),
  };
}

describe('applyConflictPolicy', () => {
  describe('insert path (no existing)', () => {
    it.each(['service-wins', 'ot-wins'] as const)('%s → insert when no existing row', (policy) => {
      const out = applyConflictPolicy(preparedRow({ a: 1 }), null, policy);
      expect(out.kind).toBe('insert');
    });
  });

  describe('service-wins', () => {
    it('overwrites declared properties; preserves undeclared', () => {
      const prep = preparedRow({ a: 1, b: 2 });
      const existing = { id: 'x', properties: { a: 99, c: 'preserved' } };
      const out = applyConflictPolicy(prep, existing, 'service-wins');
      expect(out.kind).toBe('update');
      if (out.kind === 'update') {
        expect(out.row.properties).toEqual({ a: 1, b: 2, c: 'preserved' });
      }
    });

    it('null/empty properties overwrite when present in prepared', () => {
      const prep = preparedRow({ a: null });
      const existing = { id: 'x', properties: { a: 'old' } };
      const out = applyConflictPolicy(prep, existing, 'service-wins');
      expect(out.kind).toBe('update');
      if (out.kind === 'update') expect(out.row.properties).toEqual({ a: null });
    });
  });

  describe('ot-wins', () => {
    it('skips update when all declared properties already exist', () => {
      const prep = preparedRow({ a: 1, b: 2 });
      const existing = { id: 'x', properties: { a: 99, b: 99 } };
      const out = applyConflictPolicy(prep, existing, 'ot-wins');
      expect(out.kind).toBe('skip');
    });

    it('writes only properties not present in existing', () => {
      const prep = preparedRow({ a: 1, b: 2, c: 3 });
      const existing = { id: 'x', properties: { a: 99 } };  // a exists, b/c don't
      const out = applyConflictPolicy(prep, existing, 'ot-wins');
      expect(out.kind).toBe('update');
      if (out.kind === 'update') {
        expect(out.row.properties).toEqual({ a: 99, b: 2, c: 3 });
      }
    });

    it('preserves existing keys not in prepared', () => {
      const prep = preparedRow({ b: 2 });
      const existing = { id: 'x', properties: { a: 'preserved' } };
      const out = applyConflictPolicy(prep, existing, 'ot-wins');
      expect(out.kind).toBe('update');
      if (out.kind === 'update') {
        expect(out.row.properties).toEqual({ a: 'preserved', b: 2 });
      }
    });
  });

  describe('not-implemented policies', () => {
    it.each(['last-write-wins', 'manual'] as const)('%s throws NotImplementedConflictPolicyError', (policy) => {
      const existing = { id: 'x', properties: {} };
      expect(() => applyConflictPolicy(preparedRow({}), existing, policy))
        .toThrow(NotImplementedConflictPolicyError);
    });

    it('does NOT throw when no existing row (insert path)', () => {
      // Insertion happens regardless of policy — collision logic is unreachable.
      expect(() => applyConflictPolicy(preparedRow({}), null, 'last-write-wins'))
        .not.toThrow();
      expect(() => applyConflictPolicy(preparedRow({}), null, 'manual'))
        .not.toThrow();
    });
  });
});

// ────────────────────────────────────────────────────────────────────
// getConflictPolicy
// ────────────────────────────────────────────────────────────────────

describe('getConflictPolicy', () => {
  it('returns service-wins by default', () => {
    const l = loaded();
    expect(getConflictPolicy(l.handshake)).toBe('service-wins');
    expect(DEFAULT_CONFLICT_POLICY).toBe('service-wins');
  });

  it('respects explicit policy in handshake.policies', () => {
    const l = loaded({ policies: { conflictResolution: 'ot-wins' } });
    expect(getConflictPolicy(l.handshake)).toBe('ot-wins');
  });
});

// ────────────────────────────────────────────────────────────────────
// buildPreparedRow
// ────────────────────────────────────────────────────────────────────

describe('buildPreparedRow', () => {
  const ctx = { workspaceId: 'ws_1', userId: 'u_1', executionId: 'exec_1' };

  it('builds a complete row for externalId reciprocal', () => {
    const l = loaded({
      identity: { kind: 'externalId', otProperty: 'externalId', serviceField: 'id' },
      inbound: [ib('name', 'Name'), ib('externalId', 'id')],
    });
    const it = item({ name: 'Alice', externalId: 'rec_xyz' }, 'rec_xyz');
    const out = buildPreparedRow({ item: it, loaded: l, ...ctx });

    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(out.prepared.row.object_type_id).toBe('ot_1');
      expect(out.prepared.row.workspace_id).toBe('ws_1');
      expect(out.prepared.row.user_id).toBe('u_1');
      expect(out.prepared.row.primary_key).toBe('rec_xyz');
      expect(out.prepared.row.name).toBe('Alice');
      expect(out.prepared.row.properties).toEqual({ name: 'Alice', externalId: 'rec_xyz' });
      expect(out.prepared.row.status).toBe('active');
      expect(out.prepared.row.created_by).toBe('handshake:hs_1');
      expect(out.prepared.row.source_idempotency_key).toMatch(/^[0-9a-f]{64}$/);
      expect(out.prepared.conflictKey).toBe('ot_1|u_1|rec_xyz');
    }
  });

  it('embeds full audit trail in metadata.external_source', () => {
    const l = loaded();
    const it = item({}, 'rec_1');
    const out = buildPreparedRow({ item: it, loaded: l, ...ctx });

    expect(out.ok).toBe(true);
    if (out.ok) {
      const ext = (out.prepared.row.metadata as any).external_source;
      expect(ext.handshake_id).toBe('hs_1');
      expect(ext.handshake_hash).toBe(HASH);
      expect(ext.action_type_id).toBe('at_1');
      expect(ext.action_type_version_id).toBe('atv_1');
      expect(ext.service).toBe('mock');
      expect(ext.resource).toBe('thing');
      expect(ext.operation).toBe('create');
      expect(ext.execution_id).toBe('exec_1');
      expect(ext.raw).toEqual(it.raw);
    }
  });

  it('skips when externalId identity but response has no id', () => {
    const l = loaded({
      identity: { kind: 'externalId', otProperty: 'externalId', serviceField: 'id' },
    });
    const it = item({ name: 'Alice' });  // sin externalId
    const out = buildPreparedRow({ item: it, loaded: l, ...ctx });
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.reason).toMatch(/did not return an id/);
  });

  it('uses primary_key as name fallback when titleColumn lacks binding', () => {
    const l = loaded({
      titleColumn: 'name',
      inbound: [],  // no binding for name
    });
    const it = item({ name: 'Alice' }, 'rec_xyz');
    const out = buildPreparedRow({ item: it, loaded: l, ...ctx });
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.prepared.row.name).toBe('rec_xyz');
  });

  it('insertOnly produces deterministic synthetic PK', () => {
    const l = loaded({ identity: { kind: 'insertOnly' } });
    const it = item({ name: 'A' }, undefined, { fields: { Name: 'A' } });
    const a = buildPreparedRow({ item: it, loaded: l, ...ctx });
    const b = buildPreparedRow({ item: it, loaded: l, ...ctx });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.prepared.row.primary_key).toBe(b.prepared.row.primary_key);
      expect(a.prepared.row.primary_key).toMatch(/^[0-9a-f]{32}$/);
    }
  });

  it('compound identity surfaces NotImplementedIdentityKindError', () => {
    const l = loaded({ identity: { kind: 'compound', expression: '$x' } });
    expect(() => buildPreparedRow({ item: item({}, 'rec_1'), loaded: l, ...ctx }))
      .toThrow(NotImplementedIdentityKindError);
  });

  it('replay determinism: same input → same source_idempotency_key', () => {
    const l = loaded();
    const it = item({ name: 'A' }, 'rec_1');
    const a = buildPreparedRow({ item: it, loaded: l, ...ctx });
    const b = buildPreparedRow({ item: it, loaded: l, ...ctx });
    if (a.ok && b.ok) {
      expect(a.prepared.row.source_idempotency_key).toBe(b.prepared.row.source_idempotency_key);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 4.1.3 — syncOutputToOntology (persistence layer)
// ════════════════════════════════════════════════════════════════════

beforeEach(() => {
  vi.clearAllMocks();
  mockEmitOntologyChange.mockResolvedValue({ emitted: true });
});
afterEach(() => vi.clearAllMocks());

/**
 * Test helper: builds a Supabase query-chain mock.
 *
 * Each method (`select`, `eq`, `in`, `upsert`, `single`, `order`, etc.)
 * returns the same chain object — so any call sequence works. The
 * chain is also `await`-able (PromiseLike) so awaiting it (without
 * a terminal `.single()` etc.) resolves to the configured result.
 */
function makeChain(finalResult: { data: any; error: any }) {
  const chain: any = {};
  const passthrough = (..._args: any[]) => chain;

  chain.select  = vi.fn(passthrough);
  chain.insert  = vi.fn(passthrough);
  chain.upsert  = vi.fn(passthrough);
  chain.update  = vi.fn(passthrough);
  chain.delete  = vi.fn(passthrough);
  chain.eq      = vi.fn(passthrough);
  chain.in      = vi.fn(passthrough);
  chain.order   = vi.fn(passthrough);
  chain.maybeSingle = vi.fn(async () => finalResult);
  chain.single      = vi.fn(async () => finalResult);
  chain.then    = (resolve: any, reject: any) =>
    Promise.resolve(finalResult).then(resolve, reject);

  return chain;
}

const ctx: SyncContext = {
  workspaceId: 'ws_1',
  userId:      'u_1',
  executionId: 'exec_1',
};

function loadedFor(opts: {
  contract?: 'inbound' | 'reciprocal' | 'outbound';
  identity?: Identity;
  inbound?:  InboundBinding[];
  policies?: Handshake['policies'];
} = {}): LoadedHandshake {
  const base = loaded({
    identity: opts.identity,
    inbound:  opts.inbound,
    policies: opts.policies,
  });
  if (opts.contract) base.handshake.contract = opts.contract;
  return base;
}

// ────────────────────────────────────────────────────────────────────
// shortCircuit
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — shortCircuit', () => {
  it('returns zero-counters for outbound contract (no DB calls)', async () => {
    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'outbound' }),
      items:  [item({ name: 'A' }, 'rec_1')],
      ctx,
    });
    expect(out).toEqual({ upserted: 0, updated: 0, skipped: 0, errors: [] });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('returns zero-counters for empty items (no DB calls)', async () => {
    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items:  [],
      ctx,
    });
    expect(out).toEqual({ upserted: 0, updated: 0, skipped: 0, errors: [] });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

// ────────────────────────────────────────────────────────────────────
// Bulk happy path
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — bulk happy path', () => {
  it('inserts all rows when none exist (upserted++)', async () => {
    // 1st call: SELECT existing → []
    // 2nd call: UPSERT → returns row ids
    const selectChain = makeChain({ data: [], error: null });
    const upsertChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }, { id: 'obj_2', primary_key: 'rec_2' }],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items: [
        item({ name: 'Alice' }, 'rec_1'),
        item({ name: 'Bob' },   'rec_2'),
      ],
      ctx,
    });

    expect(out).toEqual({ upserted: 2, updated: 0, skipped: 0, errors: [] });
    // SELECT call args
    expect(selectChain.in).toHaveBeenCalledWith('primary_key', ['rec_1', 'rec_2']);
    // UPSERT call args
    expect(upsertChain.upsert).toHaveBeenCalledTimes(1);
    const [rows, opts] = upsertChain.upsert.mock.calls[0];
    expect(rows).toHaveLength(2);
    expect(opts).toEqual({ onConflict: 'object_type_id,user_id,primary_key' });
  });

  it('updates existing rows (updated++) without losing undeclared properties', async () => {
    const selectChain = makeChain({
      data: [{
        id: 'obj_1',
        primary_key: 'rec_1',
        properties: { name: 'OldName', custom: 'preserved' },
        updated_at: '2026-01-01T00:00:00Z',
      }],
      error: null,
    });
    const upsertChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    const out = await syncOutputToOntology({
      loaded: loadedFor({
        contract: 'inbound',
        inbound: [ib('name', 'Name')],
      }),
      items: [item({ name: 'NewName' }, 'rec_1')],
      ctx,
    });

    expect(out.updated).toBe(1);
    expect(out.upserted).toBe(0);
    // Verify merge: existing.custom preserved, name overwritten
    const [[upserted]] = upsertChain.upsert.mock.calls;
    expect(upserted[0].properties).toEqual({
      name:   'NewName',
      custom: 'preserved',
    });
  });

  it('mixes inserts + updates correctly counted', async () => {
    const selectChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1', properties: {}, updated_at: null }],
      error: null,
    });
    const upsertChain = makeChain({
      data: [
        { id: 'obj_2', primary_key: 'rec_2' },  // insert (first)
        { id: 'obj_1', primary_key: 'rec_1' },  // update (second)
      ],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items: [
        item({ name: 'Existing' }, 'rec_1'),  // → update
        item({ name: 'New' },      'rec_2'),  // → insert
      ],
      ctx,
    });

    expect(out.upserted).toBe(1);
    expect(out.updated).toBe(1);
  });

  it('emits ontology change with correct eventType per row', async () => {
    const selectChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1', properties: {}, updated_at: null }],
      error: null,
    });
    const upsertChain = makeChain({
      data: [
        { id: 'obj_2', primary_key: 'rec_2' },
        { id: 'obj_1', primary_key: 'rec_1' },
      ],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items: [
        item({ name: 'Existing' }, 'rec_1'),  // → update
        item({ name: 'New' },      'rec_2'),  // → insert
      ],
      ctx,
    });

    expect(mockEmitOntologyChange).toHaveBeenCalledTimes(2);
    const eventTypes = mockEmitOntologyChange.mock.calls.map((c) => c[0].eventType);
    expect(eventTypes).toContain('objects.upserted');
    expect(eventTypes).toContain('objects.updated');
    // Audit fields propagated
    const firstCall = mockEmitOntologyChange.mock.calls[0][0];
    expect(firstCall).toMatchObject({
      workspaceId:         'ws_1',
      objectTypeId:        'ot_1',
      actionTypeId:        'at_1',
      executedBy:          'u_1',
      upstreamExecutionId: 'exec_1',
    });
  });

  it('dedupes within batch (last entry wins on conflictKey collision)', async () => {
    const selectChain = makeChain({ data: [], error: null });
    const upsertChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items: [
        item({ name: 'First' },  'rec_1'),
        item({ name: 'Second' }, 'rec_1'),  // same PK — last wins
      ],
      ctx,
    });

    // Only 1 row in upsert call
    const [[upserted]] = upsertChain.upsert.mock.calls;
    expect(upserted).toHaveLength(1);
    expect(upserted[0].properties).toEqual({ name: 'Second' });
  });
});

// ────────────────────────────────────────────────────────────────────
// Fallback per-row
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — fallback per-row', () => {
  it('isolates per-row when bulk upsert fails', async () => {
    const selectChain = makeChain({ data: [], error: null });
    const bulkChain   = makeChain({ data: null, error: { message: 'bulk failed', code: '500' } });
    const perRow1     = makeChain({ data: { id: 'obj_1' }, error: null });
    const perRow2     = makeChain({ data: { id: 'obj_2' }, error: null });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(bulkChain)
      .mockReturnValueOnce(perRow1)
      .mockReturnValueOnce(perRow2);

    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items: [
        item({ name: 'A' }, 'rec_1'),
        item({ name: 'B' }, 'rec_2'),
      ],
      ctx,
    });

    expect(out.upserted).toBe(2);
    expect(out.errors).toEqual([]);
    // Bulk attempted, then per-row fallback ran twice
    expect(mockFrom).toHaveBeenCalledTimes(4);  // SELECT + bulk + 2 per-row
  });

  it('records errors per row but continues with remaining', async () => {
    const selectChain = makeChain({ data: [], error: null });
    const bulkChain   = makeChain({ data: null, error: { message: 'bulk failed' } });
    const perRow1     = makeChain({ data: null, error: { message: 'rec_1 broken' } });
    const perRow2     = makeChain({ data: { id: 'obj_2' }, error: null });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(bulkChain)
      .mockReturnValueOnce(perRow1)
      .mockReturnValueOnce(perRow2);

    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items: [
        item({ name: 'A' }, 'rec_1'),
        item({ name: 'B' }, 'rec_2'),
      ],
      ctx,
    });

    expect(out.upserted).toBe(1);
    expect(out.errors).toEqual([
      { rowKey: 'rec_1', message: 'rec_1 broken' },
    ]);
  });
});

// ────────────────────────────────────────────────────────────────────
// ot-wins policy
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — ot-wins policy', () => {
  it('skips rows where existing has all declared properties', async () => {
    const selectChain = makeChain({
      data: [{
        id: 'obj_1',
        primary_key: 'rec_1',
        properties: { name: 'Existing' },
        updated_at: null,
      }],
      error: null,
    });
    mockFrom.mockReturnValueOnce(selectChain);

    const out = await syncOutputToOntology({
      loaded: loadedFor({
        contract: 'inbound',
        policies: { conflictResolution: 'ot-wins' },
        inbound: [ib('name', 'Name')],
      }),
      items: [item({ name: 'NewIgnored' }, 'rec_1')],
      ctx,
    });

    expect(out).toEqual({ upserted: 0, updated: 0, skipped: 1, errors: [] });
    // No upsert — only SELECT
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  it('writes only new properties (additive)', async () => {
    const selectChain = makeChain({
      data: [{
        id: 'obj_1',
        primary_key: 'rec_1',
        properties: { existing: 'value' },
        updated_at: null,
      }],
      error: null,
    });
    const upsertChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    const out = await syncOutputToOntology({
      loaded: loadedFor({
        contract: 'inbound',
        policies: { conflictResolution: 'ot-wins' },
        inbound: [ib('name', 'Name')],
      }),
      items: [item({ name: 'Alice' }, 'rec_1')],
      ctx,
    });

    expect(out.updated).toBe(1);
    const [[upserted]] = upsertChain.upsert.mock.calls;
    expect(upserted[0].properties).toEqual({ existing: 'value', name: 'Alice' });
  });
});

// ────────────────────────────────────────────────────────────────────
// Replay determinism
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — replay determinism', () => {
  it('produces identical source_idempotency_key across re-runs', async () => {
    const selectChain1 = makeChain({ data: [], error: null });
    const upsertChain1 = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }], error: null,
    });
    const selectChain2 = makeChain({ data: [], error: null });
    const upsertChain2 = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }], error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain1).mockReturnValueOnce(upsertChain1)
      .mockReturnValueOnce(selectChain2).mockReturnValueOnce(upsertChain2);

    const baseInput = {
      loaded: loadedFor({ contract: 'inbound' }),
      items: [item({ name: 'A' }, 'rec_1')],
      ctx,
    };

    await syncOutputToOntology(baseInput);
    await syncOutputToOntology(baseInput);

    const [[firstUpserted]]  = upsertChain1.upsert.mock.calls;
    const [[secondUpserted]] = upsertChain2.upsert.mock.calls;
    expect(firstUpserted[0].source_idempotency_key)
      .toBe(secondUpserted[0].source_idempotency_key);
  });
});

// ────────────────────────────────────────────────────────────────────
// fetchExistingRows resilience
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — SELECT failure resilience', () => {
  it('proceeds with empty existing-map when SELECT fails (treats as inserts)', async () => {
    const selectChain = makeChain({ data: null, error: { message: 'rls denied' } });
    const upsertChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    const out = await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items:  [item({ name: 'A' }, 'rec_1')],
      ctx,
    });

    expect(out.upserted).toBe(1);
    expect(out.updated).toBe(0);
  });
});

// ────────────────────────────────────────────────────────────────────
// timestamp injection
// ────────────────────────────────────────────────────────────────────

describe('syncOutputToOntology — timestamp injection', () => {
  it('replaces placeholder synced_at with real timestamp at persist time', async () => {
    const selectChain = makeChain({ data: [], error: null });
    const upsertChain = makeChain({
      data: [{ id: 'obj_1', primary_key: 'rec_1' }],
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(upsertChain);

    const t0 = new Date().toISOString();
    await syncOutputToOntology({
      loaded: loadedFor({ contract: 'inbound' }),
      items:  [item({ name: 'A' }, 'rec_1')],
      ctx,
    });

    const [[upserted]] = upsertChain.upsert.mock.calls;
    const synced = (upserted[0].metadata as any).external_source.synced_at;
    expect(synced).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(synced >= t0).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 4.1.4 — syncReciprocalCreate (UPDATE WHERE id path)
// ════════════════════════════════════════════════════════════════════

describe('syncReciprocalCreate — happy path', () => {
  it('UPDATEs the local OT row by id (NOT upsert by primary_key)', async () => {
    // SELECT WHERE id = otRowId returns existing local row sin externalId
    const selectChain = makeChain({
      data: { id: 'uuid_local', properties: { name: 'AlicePending' }, updated_at: null },
      error: null,
    });
    // UPDATE returns the row id + primary_key (now populated)
    const updateChain = makeChain({
      data: { id: 'uuid_local', primary_key: 'rec_xyz' },
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    const out = await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }, 'rec_xyz'),
      loaded:  loadedFor({
        contract: 'reciprocal',
        identity: { kind: 'externalId', otProperty: 'externalId', serviceField: 'id' },
        inbound:  [ib('name', 'Name')],
      }),
      ctx,
    });

    expect(out).toEqual({ upserted: 0, updated: 1, skipped: 0, errors: [] });

    // Critical: SELECT was by id (not by primary_key)
    expect(selectChain.eq).toHaveBeenCalledWith('id', 'uuid_local');

    // Critical: it was UPDATE, not UPSERT
    expect(updateChain.update).toHaveBeenCalledTimes(1);
    expect(updateChain.upsert).not.toHaveBeenCalled();
    expect(updateChain.eq).toHaveBeenCalledWith('id', 'uuid_local');

    // Body of UPDATE
    const [updateBody] = updateChain.update.mock.calls[0];
    expect(updateBody.primary_key).toBe('rec_xyz');  // externalId captured
    expect(updateBody.name).toBeDefined();
    expect(updateBody.properties).toBeDefined();
    expect(updateBody.metadata).toBeDefined();
    expect(updateBody.source_idempotency_key).toMatch(/^[0-9a-f]{64}$/);
  });

  it('preserves undeclared properties via service-wins merge', async () => {
    const selectChain = makeChain({
      data: {
        id: 'uuid_local',
        properties: { name: 'OldName', custom: 'preserved' },
        updated_at: null,
      },
      error: null,
    });
    const updateChain = makeChain({
      data: { id: 'uuid_local', primary_key: 'rec_xyz' },
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'NewName' }, 'rec_xyz'),
      loaded:  loadedFor({
        contract: 'reciprocal',
        inbound:  [ib('name', 'Name')],
      }),
      ctx,
    });

    const [updateBody] = updateChain.update.mock.calls[0];
    expect(updateBody.properties).toEqual({
      name:   'NewName',     // declared in inbound → overwritten
      custom: 'preserved',   // not declared → preserved
    });
  });

  it('emits ontology.updated event (always update — never upserted)', async () => {
    const selectChain = makeChain({
      data: { id: 'uuid_local', properties: {}, updated_at: null },
      error: null,
    });
    const updateChain = makeChain({
      data: { id: 'uuid_local', primary_key: 'rec_xyz' },
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }, 'rec_xyz'),
      loaded:  loadedFor({ contract: 'reciprocal' }),
      ctx,
    });

    expect(mockEmitOntologyChange).toHaveBeenCalledTimes(1);
    expect(mockEmitOntologyChange.mock.calls[0][0].eventType).toBe('objects.updated');
    expect(mockEmitOntologyChange.mock.calls[0][0].objectId).toBe('uuid_local');
  });

  it('does not touch invariant fields (object_type_id, workspace_id, user_id)', async () => {
    const selectChain = makeChain({
      data: { id: 'uuid_local', properties: {}, updated_at: null },
      error: null,
    });
    const updateChain = makeChain({
      data: { id: 'uuid_local', primary_key: 'rec_xyz' },
      error: null,
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }, 'rec_xyz'),
      loaded:  loadedFor({ contract: 'reciprocal' }),
      ctx,
    });

    const [updateBody] = updateChain.update.mock.calls[0];
    expect(updateBody).not.toHaveProperty('object_type_id');
    expect(updateBody).not.toHaveProperty('workspace_id');
    expect(updateBody).not.toHaveProperty('user_id');
    expect(updateBody).not.toHaveProperty('created_by');
    expect(updateBody).not.toHaveProperty('created_at');
  });
});

describe('syncReciprocalCreate — failure modes', () => {
  it('records error if local OT row no longer exists (race)', async () => {
    const selectChain = makeChain({ data: null, error: null });  // not found
    mockFrom.mockReturnValueOnce(selectChain);

    const out = await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }, 'rec_xyz'),
      loaded:  loadedFor({ contract: 'reciprocal' }),
      ctx,
    });

    expect(out).toEqual({
      upserted: 0, updated: 0, skipped: 0,
      errors: [{ rowKey: 'uuid_local', message: expect.stringMatching(/not found/) }],
    });
    // No UPDATE attempted
    expect(mockFrom).toHaveBeenCalledTimes(1);
  });

  it('records error if UPDATE fails (e.g. unique violation)', async () => {
    const selectChain = makeChain({
      data: { id: 'uuid_local', properties: {}, updated_at: null },
      error: null,
    });
    const updateChain = makeChain({
      data: null,
      error: { message: 'duplicate key value violates unique constraint', code: '23505' },
    });
    mockFrom
      .mockReturnValueOnce(selectChain)
      .mockReturnValueOnce(updateChain);

    const out = await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }, 'rec_xyz'),
      loaded:  loadedFor({ contract: 'reciprocal' }),
      ctx,
    });

    expect(out.updated).toBe(0);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0].rowKey).toBe('uuid_local');
    expect(out.errors[0].message).toMatch(/duplicate key/);
  });

  it('skips when service did not return externalId (buildPreparedRow fails)', async () => {
    // No SELECT/UPDATE chains — never reaches DB
    const out = await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }),  // sin externalId
      loaded:  loadedFor({
        contract: 'reciprocal',
        identity: { kind: 'externalId', otProperty: 'externalId', serviceField: 'id' },
      }),
      ctx,
    });

    expect(out).toEqual({ upserted: 0, updated: 0, skipped: 1, errors: [] });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('returns zero-counters and skips DB when contract is outbound (defensive)', async () => {
    const out = await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'Alice' }, 'rec_xyz'),
      loaded:  loadedFor({ contract: 'outbound' }),
      ctx,
    });

    expect(out).toEqual({ upserted: 0, updated: 0, skipped: 0, errors: [] });
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('syncReciprocalCreate — policy interaction', () => {
  it('respects ot-wins policy (skips if existing has all declared properties)', async () => {
    const selectChain = makeChain({
      data: {
        id: 'uuid_local',
        properties: { name: 'AlreadySet' },
        updated_at: null,
      },
      error: null,
    });
    mockFrom.mockReturnValueOnce(selectChain);

    const out = await syncReciprocalCreate({
      otRowId: 'uuid_local',
      item:    item({ name: 'NewIgnored' }, 'rec_xyz'),
      loaded:  loadedFor({
        contract: 'reciprocal',
        policies: { conflictResolution: 'ot-wins' },
        inbound:  [ib('name', 'Name')],
      }),
      ctx,
    });

    expect(out).toEqual({ upserted: 0, updated: 0, skipped: 1, errors: [] });
    expect(mockFrom).toHaveBeenCalledTimes(1);  // SELECT only, no UPDATE
  });
});
