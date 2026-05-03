// ═══════════════════════════════════════════════════════════════════
// lib/executors/handshake/pipeline.test.ts — Fase 4
//
// Tests puros de las tres fases compositables: resolveOutbound,
// resolveIdentity, applyInbound. Service-agnostic — no Airtable.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import { applyInbound, resolveIdentity, resolveOutbound } from './pipeline';
import type { ResolverContext } from '@/lib/handshake/source-interpreter';
import type {
  Handshake,
  InboundBinding,
  OutboundBinding,
} from '@/lib/handshake/types';
import type { ParsedResponseItem } from '@/lib/handshake/adapters/types';

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

const FIXED_NOW = new Date('2026-04-27T12:00:00.000Z');

function ctx(overrides: Partial<ResolverContext> = {}): ResolverContext {
  return {
    otRow: { name: 'Alice', email: 'ALICE@example.com', age: 30 },
    user: { id: 'user_1' },
    workspace: { id: 'ws_1' },
    now: FIXED_NOW,
    executionId: 'exec_1',
    ...overrides,
  };
}

function ob(
  serviceField: string,
  source: OutboundBinding['source'],
  required = false,
): OutboundBinding {
  return {
    id: `ob_${serviceField}`,
    handshakeId: 'hs_1',
    serviceField,
    serviceNativeType: 'mock:string',
    required,
    source,
    sortOrder: 0,
  };
}

function ib(
  otProperty: string,
  serviceField: string,
  otDataType: InboundBinding['otDataType'] = 'String',
  normalization?: InboundBinding['normalization'],
): InboundBinding {
  return {
    id: `ib_${otProperty}`,
    handshakeId: 'hs_1',
    otProperty,
    otDataType,
    serviceField,
    serviceNativeType: 'mock:string',
    normalization,
    sortOrder: 0,
  };
}

// ────────────────────────────────────────────────────────────────────
// resolveOutbound
// ────────────────────────────────────────────────────────────────────

describe('resolveOutbound', () => {
  it('resolves multiple bindings in parallel', async () => {
    const bindings = [
      ob('name', { kind: 'property', otProperty: 'name' }),
      ob('email', { kind: 'property', otProperty: 'email' }),
      ob('source', { kind: 'static', value: 'storely', literalType: 'String' }),
      ob('userId', { kind: 'contextual', token: 'user.id' }),
    ];
    const out = await resolveOutbound(bindings, ctx());
    expect(out).toEqual({
      name: 'Alice',
      email: 'ALICE@example.com',
      source: 'storely',
      userId: 'user_1',
    });
  });

  it('omits non-required bindings that fail to resolve', async () => {
    const bindings = [
      ob('present', { kind: 'property', otProperty: 'name' }),
      ob('missing', { kind: 'property', otProperty: 'nonexistent' }, false),
    ];
    const out = await resolveOutbound(bindings, ctx());
    expect(out).toEqual({ present: 'Alice' });
    expect(out).not.toHaveProperty('missing');
  });

  it('propagates error when REQUIRED binding fails', async () => {
    const bindings = [
      ob('required_missing', { kind: 'property', otProperty: 'nonexistent' }, true),
    ];
    await expect(resolveOutbound(bindings, ctx())).rejects.toThrow();
  });

  it('returns empty object for empty bindings', async () => {
    expect(await resolveOutbound([], ctx())).toEqual({});
  });

  it('supports composable transforms', async () => {
    const bindings = [
      ob('email_normalized', {
        kind: 'transform',
        fn: 'lower',
        input: { kind: 'property', otProperty: 'email' },
      }),
    ];
    const out = await resolveOutbound(bindings, ctx());
    expect(out).toEqual({ email_normalized: 'alice@example.com' });
  });
});

// ────────────────────────────────────────────────────────────────────
// resolveIdentity
// ────────────────────────────────────────────────────────────────────

function hs(overrides: Partial<Handshake> = {}): Handshake {
  return {
    id: 'hs_1',
    actionTypeId: 'at_1',
    actionTypeVersionId: 'atv_1',
    workspaceId: 'ws_1',
    objectTypeId: 'ot_1',
    contract: 'reciprocal',
    service: 'mock',
    resource: 'record',
    operation: 'upsert',
    identity: { kind: 'none' },
    outbound: [],
    inbound: [],
    policies: {},
    serviceSchemaSnapshot: {
      service: 'mock',
      version: '1',
      discoveredAt: '2026-01-01T00:00:00.000Z',
      serviceData: {},
    },
    handshakeHash: 'a'.repeat(64),
    signedAt: '2026-04-27T00:00:00.000Z',
    signedBy: 'user_1',
    ...overrides,
  };
}

describe('resolveIdentity', () => {
  it('returns kind=none for none identity', async () => {
    const h = hs({ identity: { kind: 'none' } });
    const out = await resolveIdentity(h, ctx(), {});
    expect(out).toEqual({ kind: 'none' });
  });

  it('returns kind=insertOnly for insertOnly identity', async () => {
    const h = hs({ identity: { kind: 'insertOnly' } });
    const out = await resolveIdentity(h, ctx(), {});
    expect(out).toEqual({ kind: 'insertOnly' });
  });

  it('resolves externalId from otRow.<otProperty>', async () => {
    const h = hs({
      identity: { kind: 'externalId', otProperty: 'recordId', serviceField: 'id' },
    });
    const c = ctx({ otRow: { recordId: 'rec_abc' } });
    const out = await resolveIdentity(h, c, {});
    expect(out).toEqual({ kind: 'externalId', value: 'rec_abc', serviceField: 'id' });
  });

  it('throws if externalId otProperty is null in row', async () => {
    const h = hs({
      identity: { kind: 'externalId', otProperty: 'recordId', serviceField: 'id' },
    });
    const c = ctx({ otRow: { recordId: null } });
    await expect(resolveIdentity(h, c, {})).rejects.toThrow(/null\/undefined/);
  });

  it('throws if externalId without otRow', async () => {
    const h = hs({
      identity: { kind: 'externalId', otProperty: 'recordId', serviceField: 'id' },
    });
    const c = ctx({ otRow: null });
    await expect(resolveIdentity(h, c, {})).rejects.toThrow(/requires otRow/);
  });

  it('builds fieldMatch mergeFields by joining mergeKeys → outbound bindings', async () => {
    const emailOb = ob('Email', { kind: 'property', otProperty: 'email' });
    const codeOb  = ob('Code',  { kind: 'static', value: 'X', literalType: 'String' });
    const h = hs({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [
          { outboundBindingId: emailOb.id, priority: 0 },
          { outboundBindingId: codeOb.id,  priority: 1 },
        ],
      },
      outbound: [emailOb, codeOb],
    });
    const resolved = { Email: 'a@b.com', Code: 'X' };
    const out = await resolveIdentity(h, ctx(), resolved);
    expect(out).toEqual({
      kind: 'fieldMatch',
      mergeFields: { Email: 'a@b.com', Code: 'X' },
    });
  });

  it('throws if fieldMatch references unknown outbound binding', async () => {
    const h = hs({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: 'doesnt_exist', priority: 0 }],
      },
      outbound: [],
    });
    await expect(resolveIdentity(h, ctx(), {})).rejects.toThrow(/unknown outbound binding/);
  });

  it('throws on compound (out of scope v1)', async () => {
    const h = hs({ identity: { kind: 'compound', expression: 'foo' } });
    await expect(resolveIdentity(h, ctx(), {})).rejects.toThrow(/not yet supported/);
  });

  it('strips fields. prefix from serviceField when building mergeFields', async () => {
    const emailOb = ob('fields.Email', { kind: 'property', otProperty: 'email' });
    const h = hs({
      identity: {
        kind: 'fieldMatch',
        mergeKeys: [{ outboundBindingId: emailOb.id, priority: 0 }],
      },
      outbound: [emailOb],
    });
    const resolved = { 'fields.Email': 'a@b.com' };
    const out = await resolveIdentity(h, ctx(), resolved);
    expect(out).toEqual({ kind: 'fieldMatch', mergeFields: { Email: 'a@b.com' } });
  });
});

// ────────────────────────────────────────────────────────────────────
// applyInbound
// ────────────────────────────────────────────────────────────────────

function item(fields: Record<string, unknown>, externalId?: string): ParsedResponseItem {
  return {
    fields,
    identity: externalId ? { externalId } : null,
    raw: { fields, externalId },
  };
}

describe('applyInbound', () => {
  it('maps service fields to OT properties', () => {
    const items = [item({ Name: 'Alice', Email: 'a@b.com' }, 'rec1')];
    const bindings = [
      ib('name', 'Name'),
      ib('email', 'Email', 'Email'),
    ];
    const out = applyInbound(items, bindings);
    expect(out).toHaveLength(1);
    expect(out[0].properties).toEqual({ name: 'Alice', email: 'a@b.com' });
    expect(out[0].externalIdentity).toEqual({ externalId: 'rec1' });
  });

  it('omits properties whose serviceField is missing in response', () => {
    const items = [item({ Name: 'Alice' })];
    const bindings = [
      ib('name', 'Name'),
      ib('email', 'Email'),
    ];
    const out = applyInbound(items, bindings);
    expect(out[0].properties).toEqual({ name: 'Alice' });
    expect(out[0].properties).not.toHaveProperty('email');
  });

  it('applies normalization=lower', () => {
    const items = [item({ Email: 'ALICE@EXAMPLE.COM' })];
    const bindings = [ib('email', 'Email', 'Email', { operator: 'lower' })];
    const out = applyInbound(items, bindings);
    expect(out[0].properties.email).toBe('alice@example.com');
  });

  it('applies normalization=normalize_email (trim + lower)', () => {
    const items = [item({ Email: '  ALICE@EXAMPLE.COM  ' })];
    const bindings = [ib('email', 'Email', 'Email', { operator: 'normalize_email' })];
    const out = applyInbound(items, bindings);
    expect(out[0].properties.email).toBe('alice@example.com');
  });

  it('applies normalization=normalize_phone (strip non-digits)', () => {
    const items = [item({ Phone: '+1 (555) 123-4567' })];
    const bindings = [ib('phone', 'Phone', 'Phone', { operator: 'normalize_phone' })];
    const out = applyInbound(items, bindings);
    expect(out[0].properties.phone).toBe('+15551234567');
  });

  it('applies normalization=parse_date', () => {
    const items = [item({ Created: '2026-04-27' })];
    const bindings = [ib('created', 'Created', 'Date', { operator: 'parse_date' })];
    const out = applyInbound(items, bindings);
    expect(out[0].properties.created).toBe('2026-04-27T00:00:00.000Z');
  });

  it('preserves invalid date through parse_date (degraded)', () => {
    const items = [item({ Created: 'not-a-date' })];
    const bindings = [ib('created', 'Created', 'Date', { operator: 'parse_date' })];
    const out = applyInbound(items, bindings);
    expect(out[0].properties.created).toBe('not-a-date');
  });

  it('passes non-string values through string normalization unchanged', () => {
    const items = [item({ Count: 42 })];
    const bindings = [ib('count', 'Count', 'Integer', { operator: 'lower' })];
    const out = applyInbound(items, bindings);
    expect(out[0].properties.count).toBe(42);
  });

  it('returns N items for batch responses', () => {
    const items = [
      item({ Name: 'A' }, 'rec1'),
      item({ Name: 'B' }, 'rec2'),
      item({ Name: 'C' }, 'rec3'),
    ];
    const bindings = [ib('name', 'Name')];
    const out = applyInbound(items, bindings);
    expect(out).toHaveLength(3);
    expect(out.map((o) => o.properties.name)).toEqual(['A', 'B', 'C']);
  });

  it('returns empty array for empty input', () => {
    expect(applyInbound([], [ib('name', 'Name')])).toEqual([]);
  });

  it('preserves raw item for audit', () => {
    const raw = { fields: { X: 1 }, original: 'data' };
    const it: ParsedResponseItem = { fields: { X: 1 }, identity: null, raw };
    const out = applyInbound([it], [ib('x', 'X')]);
    expect(out[0].raw).toBe(raw);
  });

  it('handles null externalIdentity gracefully', () => {
    const items = [item({ Name: 'A' })]; // sin externalId
    const out = applyInbound(items, [ib('name', 'Name')]);
    expect(out[0].externalIdentity).toBeNull();
  });
});
