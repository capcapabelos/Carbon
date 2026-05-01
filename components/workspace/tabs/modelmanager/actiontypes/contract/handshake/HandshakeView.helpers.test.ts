// ═══════════════════════════════════════════════════════════════════
// contract/handshake/HandshakeView.helpers.test.ts — Fase 5.11
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type { HandshakeValidationIssue } from '@/lib/handshake/types';
import type { SignHandshakeResponse } from '@/lib/handshake/ui/api';
import {
  aggregateIssues,
  applySignedFlag,
  countIssuesBySeverity,
  emptyServiceSchemaSnapshot,
  forkAsDraft,
  formatSignedAt,
  hasBlockingIssue,
  isPlaceholderSnapshot,
  legacyToHandshakeDraftValue,
  shortHandshakeHash,
  toHandshakeDraft,
  viewModeOf,
  type HandshakeDraftHeader,
} from './HandshakeView.helpers';
import type { HandshakeDraftValue } from './types';

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function mockDraft(): HandshakeDraftValue {
  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:  'reciprocal',
    service:   'airtable',
    resource:  'record',
    operation: 'create',
    identity: { kind: 'none' },
    outbound: [],
    inbound:  [],
    policies: {},
    serviceSchemaSnapshot: {
      service: 'airtable', version: 'v0', discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: {},
    },
  };
}

function mockSignResponse(): SignHandshakeResponse {
  return {
    actionTypeVersionId: 'atv-uuid-123',
    versionNumber:       3,
    handshakeHash:       'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2',
    signedAt:            '2026-04-27T15:30:00Z',
    signedBy:            'user_clerk_42',
  };
}

function err(path: string, code: HandshakeValidationIssue['code'], message: string): HandshakeValidationIssue {
  return { severity: 'error', path, code, message };
}
function warn(path: string, code: HandshakeValidationIssue['code'], message: string): HandshakeValidationIssue {
  return { severity: 'warning', path, code, message };
}

// ──────────────────────────────────────────────────────────────────
// toHandshakeDraft
// ──────────────────────────────────────────────────────────────────

describe('toHandshakeDraft', () => {
  it('strips signedAs flag', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'x', versionNumber: 1, handshakeHash: 'h',
      signedAt: 't', signedBy: 'u',
    };
    const out = toHandshakeDraft(v);
    expect((out as { signedAs?: unknown }).signedAs).toBeUndefined();
  });

  it('passes through all canonical fields', () => {
    const v = mockDraft();
    const out = toHandshakeDraft(v);
    expect(out.actionTypeId).toBe('at-1');
    expect(out.workspaceId).toBe('ws-1');
    expect(out.contract).toBe('reciprocal');
    expect(out.service).toBe('airtable');
    expect(out.identity).toEqual({ kind: 'none' });
    expect(out.serviceSchemaSnapshot).toBeDefined();
  });

  it('idempotent when no signedAs present', () => {
    const v = mockDraft();
    const out1 = toHandshakeDraft(v);
    const out2 = toHandshakeDraft(v);
    expect(out1).toEqual(out2);
  });

  it('does not mutate original', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'x', versionNumber: 1, handshakeHash: 'h',
      signedAt: 't', signedBy: 'u',
    };
    toHandshakeDraft(v);
    expect(v.signedAs).toBeDefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// applySignedFlag
// ──────────────────────────────────────────────────────────────────

describe('applySignedFlag', () => {
  it('populates signedAs from response', () => {
    const v = mockDraft();
    const r = mockSignResponse();
    const out = applySignedFlag(v, r);
    expect(out.signedAs).toEqual({
      actionTypeVersionId: r.actionTypeVersionId,
      versionNumber:       r.versionNumber,
      handshakeHash:       r.handshakeHash,
      signedAt:            r.signedAt,
      signedBy:            r.signedBy,
    });
  });

  it('preserves all other fields', () => {
    const v = mockDraft();
    v.outbound = [{
      id: 'b1', serviceField: 'Name', serviceNativeType: 'airtable:singleLineText',
      required: true, source: { kind: 'property', otProperty: 'name' }, sortOrder: 0,
    }];
    const out = applySignedFlag(v, mockSignResponse());
    expect(out.outbound).toEqual(v.outbound);
    expect(out.contract).toBe('reciprocal');
  });

  it('returns new object (immutable)', () => {
    const v = mockDraft();
    const out = applySignedFlag(v, mockSignResponse());
    expect(out).not.toBe(v);
  });

  it('overwrites a previous signedAs (re-sign)', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'old', versionNumber: 1,
      handshakeHash: 'old-hash', signedAt: '2026-01-01', signedBy: 'old-user',
    };
    const out = applySignedFlag(v, mockSignResponse());
    expect(out.signedAs?.actionTypeVersionId).toBe('atv-uuid-123');
    expect(out.signedAs?.versionNumber).toBe(3);
  });
});

// ──────────────────────────────────────────────────────────────────
// forkAsDraft
// ──────────────────────────────────────────────────────────────────

describe('forkAsDraft', () => {
  it('removes signedAs flag', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'x', versionNumber: 1, handshakeHash: 'h',
      signedAt: 't', signedBy: 'u',
    };
    const out = forkAsDraft(v);
    expect(out.signedAs).toBeUndefined();
  });

  it('preserves all body content', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'x', versionNumber: 1, handshakeHash: 'h',
      signedAt: 't', signedBy: 'u',
    };
    v.outbound = [{
      id: 'b1', serviceField: 'Name', serviceNativeType: 'airtable:singleLineText',
      required: true, source: { kind: 'property', otProperty: 'name' }, sortOrder: 0,
    }];
    const out = forkAsDraft(v);
    expect(out.outbound).toEqual(v.outbound);
    expect(out.contract).toBe('reciprocal');
  });

  it('idempotent on already-draft value', () => {
    const v = mockDraft();
    const out = forkAsDraft(v);
    expect(out).toBe(v); // same reference (no-op fast path)
  });

  it('returns new object when forking', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'x', versionNumber: 1, handshakeHash: 'h',
      signedAt: 't', signedBy: 'u',
    };
    const out = forkAsDraft(v);
    expect(out).not.toBe(v);
  });
});

// ──────────────────────────────────────────────────────────────────
// aggregateIssues
// ──────────────────────────────────────────────────────────────────

describe('aggregateIssues', () => {
  it('returns [] when both empty', () => {
    expect(aggregateIssues([], [])).toEqual([]);
  });

  it('preserves order: client first, server after', () => {
    const c = [err('$.identity', 'invalid_identity', 'A')];
    const s = [err('$.outbound[0]', 'duplicate_binding', 'B')];
    const out = aggregateIssues(c, s);
    expect(out.map((i) => i.message)).toEqual(['A', 'B']);
  });

  it('dedupes identical (severity, path, code, message)', () => {
    const c = [err('$.identity', 'invalid_identity', 'same')];
    const s = [err('$.identity', 'invalid_identity', 'same')];
    expect(aggregateIssues(c, s)).toHaveLength(1);
  });

  it('does not dedupe when message differs', () => {
    const c = [err('$.identity', 'invalid_identity', 'msg-A')];
    const s = [err('$.identity', 'invalid_identity', 'msg-B')];
    expect(aggregateIssues(c, s)).toHaveLength(2);
  });

  it('does not dedupe when severity differs', () => {
    const c = [err ('$.x', 'invalid_identity', 'm')];
    const s = [warn('$.x', 'invalid_identity', 'm')];
    expect(aggregateIssues(c, s)).toHaveLength(2);
  });

  it('handles empty client list', () => {
    const s = [err('$.x', 'invalid_identity', 'm')];
    expect(aggregateIssues([], s)).toEqual(s);
  });

  it('handles empty server list', () => {
    const c = [err('$.x', 'invalid_identity', 'm')];
    expect(aggregateIssues(c, [])).toEqual(c);
  });
});

// ──────────────────────────────────────────────────────────────────
// hasBlockingIssue / countIssuesBySeverity
// ──────────────────────────────────────────────────────────────────

describe('hasBlockingIssue', () => {
  it('false for empty', () => {
    expect(hasBlockingIssue([])).toBe(false);
  });
  it('false for warnings only', () => {
    expect(hasBlockingIssue([warn('$', 'invalid_identity', 'w')])).toBe(false);
  });
  it('true when at least one error', () => {
    expect(hasBlockingIssue([
      warn('$', 'invalid_identity', 'w'),
      err ('$', 'invalid_identity', 'e'),
    ])).toBe(true);
  });
});

describe('countIssuesBySeverity', () => {
  it('returns zeros for empty', () => {
    expect(countIssuesBySeverity([])).toEqual({ errors: 0, warnings: 0 });
  });
  it('counts errors and warnings independently', () => {
    expect(countIssuesBySeverity([
      err ('$', 'invalid_identity', 'e1'),
      err ('$', 'invalid_identity', 'e2'),
      warn('$', 'invalid_identity', 'w1'),
    ])).toEqual({ errors: 2, warnings: 1 });
  });
});

// ──────────────────────────────────────────────────────────────────
// Display helpers
// ──────────────────────────────────────────────────────────────────

describe('shortHandshakeHash', () => {
  it('returns prefix…suffix for full SHA-256 hex', () => {
    const hash = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2';
    expect(shortHandshakeHash(hash)).toBe('a1b2c3d4…a1b2');
  });
  it('returns input as-is for short strings', () => {
    expect(shortHandshakeHash('abc')).toBe('abc');
  });
  it('returns empty for empty', () => {
    expect(shortHandshakeHash('')).toBe('');
  });
});

describe('formatSignedAt', () => {
  it('formats ISO timestamp to YYYY-MM-DD HH:mm UTC', () => {
    expect(formatSignedAt('2026-04-27T15:30:00Z')).toBe('2026-04-27 15:30 UTC');
  });
  it('zero-pads single digit components', () => {
    expect(formatSignedAt('2026-01-05T03:09:00Z')).toBe('2026-01-05 03:09 UTC');
  });
  it('returns input on unparseable string', () => {
    expect(formatSignedAt('not-a-date')).toBe('not-a-date');
  });
  it('returns empty for empty input', () => {
    expect(formatSignedAt('')).toBe('');
  });
});

// ──────────────────────────────────────────────────────────────────
// viewModeOf
// ──────────────────────────────────────────────────────────────────

describe('viewModeOf', () => {
  it('"draft" when signedAs is undefined', () => {
    expect(viewModeOf(mockDraft())).toBe('draft');
  });
  it('"signed" when signedAs is set', () => {
    const v = mockDraft();
    v.signedAs = {
      actionTypeVersionId: 'x', versionNumber: 1, handshakeHash: 'h',
      signedAt: 't', signedBy: 'u',
    };
    expect(viewModeOf(v)).toBe('signed');
  });
});

// ──────────────────────────────────────────────────────────────────
// Composability: sign → fork → re-sign roundtrip
// ──────────────────────────────────────────────────────────────────

describe('Composability — sign / fork lifecycle', () => {
  it('draft → sign → signed mode', () => {
    const v = mockDraft();
    expect(viewModeOf(v)).toBe('draft');
    const signed = applySignedFlag(v, mockSignResponse());
    expect(viewModeOf(signed)).toBe('signed');
  });

  it('signed → fork → draft mode', () => {
    const v = applySignedFlag(mockDraft(), mockSignResponse());
    const forked = forkAsDraft(v);
    expect(viewModeOf(forked)).toBe('draft');
  });

  it('round-trip preserves body', () => {
    const v = mockDraft();
    v.outbound = [{
      id: 'b1', serviceField: 'X', serviceNativeType: 'airtable:singleLineText',
      required: false, source: { kind: 'property', otProperty: 'x' }, sortOrder: 0,
    }];
    const signed = applySignedFlag(v, mockSignResponse());
    const forked = forkAsDraft(signed);
    expect(forked.outbound).toEqual(v.outbound);
  });

  it('toHandshakeDraft of a signed value is identical to toHandshakeDraft of forked value', () => {
    const v = mockDraft();
    const signed = applySignedFlag(v, mockSignResponse());
    const forked = forkAsDraft(signed);
    expect(toHandshakeDraft(signed)).toEqual(toHandshakeDraft(forked));
  });
});

// ──────────────────────────────────────────────────────────────────
// legacyToHandshakeDraftValue — Fase 6.4 migration
// ──────────────────────────────────────────────────────────────────

function mockHeader(overrides: Partial<HandshakeDraftHeader> = {}): HandshakeDraftHeader {
  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:     'reciprocal',
    service:      'airtable',
    resource:     'record',
    operation:    'create',
    serviceSchemaSnapshot: emptyServiceSchemaSnapshot('airtable'),
    ...overrides,
  };
}

describe('legacyToHandshakeDraftValue', () => {
  it('migrates a fully-empty body using the header', () => {
    const out = legacyToHandshakeDraftValue({}, mockHeader());
    expect(out).toMatchObject({
      actionTypeId: 'at-1',
      workspaceId:  'ws-1',
      objectTypeId: 'ot-1',
      contract:     'reciprocal',
      service:      'airtable',
      resource:     'record',
      operation:    'create',
      identity:  { kind: 'none' },
      outbound:  [],
      inbound:   [],
      policies:  {},
    });
    expect(out.signedAs).toBeUndefined();
  });

  it('coerces null identity to { kind: "none" }', () => {
    const out = legacyToHandshakeDraftValue({ identity: null }, mockHeader());
    expect(out.identity).toEqual({ kind: 'none' });
  });

  it('preserves legacy body fields', () => {
    const out = legacyToHandshakeDraftValue({
      identity: { kind: 'externalId', otProperty: 'id', serviceField: 'recordId' },
      outbound: [{
        id: 'b1', serviceField: 'Name', serviceNativeType: 'airtable:singleLineText',
        required: true, source: { kind: 'property', otProperty: 'name' }, sortOrder: 0,
      }],
      inbound: [{
        id: 'b2', serviceField: 'id', serviceNativeType: 'airtable:singleLineText',
        otProperty: 'externalId', otDataType: 'String', sortOrder: 0,
      }],
      policies: { conflictResolution: 'ot-wins' },
    }, mockHeader());
    expect(out.identity).toEqual({
      kind: 'externalId', otProperty: 'id', serviceField: 'recordId',
    });
    expect(out.outbound).toHaveLength(1);
    expect(out.inbound).toHaveLength(1);
    expect(out.policies).toEqual({ conflictResolution: 'ot-wins' });
  });

  it('body.serviceSchemaSnapshot wins over header.serviceSchemaSnapshot', () => {
    const bodySnap: ReturnType<typeof emptyServiceSchemaSnapshot> = {
      service: 'airtable', version: 'v0',
      discoveredAt: '2026-04-27T15:00:00Z',
      serviceData: { realData: true } as Record<string, unknown>,
    };
    const out = legacyToHandshakeDraftValue(
      { serviceSchemaSnapshot: bodySnap },
      mockHeader(),
    );
    expect(out.serviceSchemaSnapshot).toBe(bodySnap);
  });

  it('header.serviceSchemaSnapshot used when body lacks one', () => {
    const headerSnap = emptyServiceSchemaSnapshot('airtable');
    const out = legacyToHandshakeDraftValue({}, mockHeader({
      serviceSchemaSnapshot: headerSnap,
    }));
    expect(out.serviceSchemaSnapshot).toBe(headerSnap);
  });

  it('preserves signedAs when present in body (round-trip canonical → migrate)', () => {
    const flag = {
      actionTypeVersionId: 'atv-1', versionNumber: 5,
      handshakeHash: 'h', signedAt: 't', signedBy: 'u',
    };
    const out = legacyToHandshakeDraftValue({ signedAs: flag }, mockHeader());
    expect(out.signedAs).toEqual(flag);
  });

  it('idempotent: second migration of same input yields equal value', () => {
    const body = {
      identity: { kind: 'none' as const },
      outbound: [],
      inbound:  [],
      policies: {},
    };
    const out1 = legacyToHandshakeDraftValue(body, mockHeader());
    const out2 = legacyToHandshakeDraftValue(out1, mockHeader());
    expect(out2).toEqual(out1);
  });

  it('does not mutate inputs', () => {
    const body = { outbound: [], inbound: [] };
    const header = mockHeader();
    const headerCopy = { ...header };
    legacyToHandshakeDraftValue(body, header);
    expect(body).toEqual({ outbound: [], inbound: [] });
    expect(header).toEqual(headerCopy);
  });
});

// ──────────────────────────────────────────────────────────────────
// emptyServiceSchemaSnapshot + isPlaceholderSnapshot
// ──────────────────────────────────────────────────────────────────

describe('emptyServiceSchemaSnapshot', () => {
  it('returns a placeholder for the service', () => {
    const snap = emptyServiceSchemaSnapshot('airtable');
    expect(snap.service).toBe('airtable');
    expect(snap.version).toBe('unknown');
    expect(snap.discoveredAt).toBe('1970-01-01T00:00:00Z');
    expect(snap.serviceData).toEqual({});
  });
});

describe('isPlaceholderSnapshot', () => {
  it('true for null/undefined', () => {
    expect(isPlaceholderSnapshot(null)).toBe(true);
    expect(isPlaceholderSnapshot(undefined)).toBe(true);
  });

  it('true for placeholder produced by emptyServiceSchemaSnapshot', () => {
    expect(isPlaceholderSnapshot(emptyServiceSchemaSnapshot('any'))).toBe(true);
  });

  it('false for a real snapshot', () => {
    expect(isPlaceholderSnapshot({
      service: 'airtable', version: 'v0',
      discoveredAt: '2026-04-27T10:00:00Z',
      serviceData: { fields: [] },
    })).toBe(false);
  });

  it('false when only one placeholder marker matches (must be both)', () => {
    expect(isPlaceholderSnapshot({
      service: 'x', version: 'unknown',
      discoveredAt: '2026-04-27T10:00:00Z', serviceData: {},
    })).toBe(false);
  });
});
