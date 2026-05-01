// ═══════════════════════════════════════════════════════════════════
// editor/IdentityEditor.helpers.test.ts — Fase 5.5
//
// Tests profundos de la lógica pura del IdentityEditor.
// Cubre los 5 kinds (compound filtrado del UI v1).
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  UI_IDENTITY_KINDS,
  UI_IDENTITY_KINDS_WITH_COMPOUND,
  addMergeKey,
  availableMergeFields,
  buildFieldToOutboundIdMap,
  buildOutboundIdToFieldMap,
  changeIdentityKind,
  defaultIdentityFor,
  localIdentityError,
  removeMergeKey,
  resolveMergeKeysForDisplay,
  updateExternalIdIdentity,
  updateFieldMatchIdentity,
} from './IdentityEditor.helpers';
import type { HandshakeDraftOutboundBinding, Identity, MergeKey } from '../types';

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function ob(id: string, serviceField: string): HandshakeDraftOutboundBinding {
  return {
    id, serviceField,
    serviceNativeType: 'string',
    required: false,
    source: { kind: 'property', otProperty: serviceField },
    sortOrder: 0,
  };
}

// ────────────────────────────────────────────────────────────────────
// UI_IDENTITY_KINDS — compound filtered by default
// ────────────────────────────────────────────────────────────────────

describe('UI_IDENTITY_KINDS', () => {
  it('contains 4 kinds (no compound)', () => {
    expect(UI_IDENTITY_KINDS).toHaveLength(4);
    expect(UI_IDENTITY_KINDS).toEqual(['none', 'externalId', 'fieldMatch', 'insertOnly']);
  });

  it('does NOT contain compound by default', () => {
    expect(UI_IDENTITY_KINDS).not.toContain('compound');
  });

  it('UI_IDENTITY_KINDS_WITH_COMPOUND adds compound', () => {
    expect(UI_IDENTITY_KINDS_WITH_COMPOUND).toContain('compound');
    expect(UI_IDENTITY_KINDS_WITH_COMPOUND).toHaveLength(5);
  });
});

// ────────────────────────────────────────────────────────────────────
// defaultIdentityFor
// ────────────────────────────────────────────────────────────────────

describe('defaultIdentityFor', () => {
  it('none → { kind: "none" }', () => {
    expect(defaultIdentityFor('none')).toEqual({ kind: 'none' });
  });

  it('externalId → empty otProperty + serviceField "id"', () => {
    expect(defaultIdentityFor('externalId')).toEqual({
      kind: 'externalId', otProperty: '', serviceField: 'id',
    });
  });

  it('fieldMatch → empty mergeKeys array', () => {
    expect(defaultIdentityFor('fieldMatch')).toEqual({
      kind: 'fieldMatch', mergeKeys: [],
    });
  });

  it('compound → empty expression', () => {
    expect(defaultIdentityFor('compound')).toEqual({
      kind: 'compound', expression: '',
    });
  });

  it('insertOnly → no extra fields', () => {
    expect(defaultIdentityFor('insertOnly')).toEqual({ kind: 'insertOnly' });
  });
});

// ────────────────────────────────────────────────────────────────────
// changeIdentityKind
// ────────────────────────────────────────────────────────────────────

describe('changeIdentityKind', () => {
  it('preserves current when kind matches', () => {
    const cur: Identity = { kind: 'externalId', otProperty: 'rec', serviceField: 'id' };
    expect(changeIdentityKind(cur, 'externalId')).toBe(cur);
  });

  it('resets to default when kind changes', () => {
    const cur: Identity = { kind: 'externalId', otProperty: 'rec', serviceField: 'id' };
    expect(changeIdentityKind(cur, 'fieldMatch')).toEqual({
      kind: 'fieldMatch', mergeKeys: [],
    });
  });

  it('handles null current', () => {
    expect(changeIdentityKind(null, 'externalId')).toEqual({
      kind: 'externalId', otProperty: '', serviceField: 'id',
    });
  });

  it('handles undefined current', () => {
    expect(changeIdentityKind(undefined, 'insertOnly')).toEqual({ kind: 'insertOnly' });
  });
});

// ────────────────────────────────────────────────────────────────────
// localIdentityError
// ────────────────────────────────────────────────────────────────────

describe('localIdentityError', () => {
  const ctxNoNeed = { outbound: [], needsIdentity: false };
  const ctxNeed   = { outbound: [], needsIdentity: true };

  it('null treated as none kind', () => {
    expect(localIdentityError(null, ctxNoNeed)).toBeNull();
    expect(localIdentityError(null, ctxNeed)).toMatch(/required/);
  });

  it('none with needsIdentity=true → error', () => {
    expect(localIdentityError({ kind: 'none' }, ctxNeed)).toMatch(/required/);
  });

  it('none with needsIdentity=false → null', () => {
    expect(localIdentityError({ kind: 'none' }, ctxNoNeed)).toBeNull();
  });

  it('externalId valid → null', () => {
    expect(localIdentityError(
      { kind: 'externalId', otProperty: 'rec', serviceField: 'id' },
      ctxNeed,
    )).toBeNull();
  });

  it('externalId missing otProperty → error', () => {
    expect(localIdentityError(
      { kind: 'externalId', otProperty: '', serviceField: 'id' },
      ctxNeed,
    )).toMatch(/OT property/);
  });

  it('externalId missing serviceField → error', () => {
    expect(localIdentityError(
      { kind: 'externalId', otProperty: 'rec', serviceField: '' },
      ctxNeed,
    )).toMatch(/service field/);
  });

  it('fieldMatch empty mergeKeys → error', () => {
    expect(localIdentityError(
      { kind: 'fieldMatch', mergeKeys: [] },
      ctxNeed,
    )).toMatch(/at least one match field/);
  });

  it('fieldMatch with valid mergeKeys → null', () => {
    const outbound = [ob('ob1', 'Email')];
    expect(localIdentityError(
      { kind: 'fieldMatch', mergeKeys: [{ outboundBindingId: 'ob1', priority: 0 }] },
      { outbound, needsIdentity: true },
    )).toBeNull();
  });

  it('fieldMatch with orphan mergeKey → error', () => {
    expect(localIdentityError(
      { kind: 'fieldMatch', mergeKeys: [{ outboundBindingId: 'orphan', priority: 0 }] },
      { outbound: [], needsIdentity: true },
    )).toMatch(/orphan/);
  });

  it('compound always errors (UI v1 not supported)', () => {
    expect(localIdentityError(
      { kind: 'compound', expression: '$x' },
      ctxNeed,
    )).toMatch(/not supported/);
  });

  it('insertOnly → null (always valid)', () => {
    expect(localIdentityError({ kind: 'insertOnly' }, ctxNeed)).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────
// outbound id/field maps
// ────────────────────────────────────────────────────────────────────

describe('outbound id/field maps', () => {
  it('buildOutboundIdToFieldMap maps id → serviceField', () => {
    const outbound = [ob('a', 'Email'), ob('b', 'Name')];
    const map = buildOutboundIdToFieldMap(outbound);
    expect(map.get('a')).toBe('Email');
    expect(map.get('b')).toBe('Name');
    expect(map.size).toBe(2);
  });

  it('buildFieldToOutboundIdMap maps serviceField → id', () => {
    const outbound = [ob('a', 'Email'), ob('b', 'Name')];
    const map = buildFieldToOutboundIdMap(outbound);
    expect(map.get('Email')).toBe('a');
    expect(map.get('Name')).toBe('b');
  });

  it('skips bindings without id or serviceField', () => {
    const outbound: HandshakeDraftOutboundBinding[] = [
      { ...ob('a', 'X'), id: undefined as any },
      { ...ob('b', '') },
    ];
    expect(buildOutboundIdToFieldMap(outbound).size).toBe(0);
  });
});

// ────────────────────────────────────────────────────────────────────
// resolveMergeKeysForDisplay
// ────────────────────────────────────────────────────────────────────

describe('resolveMergeKeysForDisplay', () => {
  it('resolves valid mergeKeys with serviceField names', () => {
    const outbound = [ob('a', 'Email'), ob('b', 'Name')];
    const mergeKeys: MergeKey[] = [
      { outboundBindingId: 'a', priority: 0 },
      { outboundBindingId: 'b', priority: 1 },
    ];
    const display = resolveMergeKeysForDisplay(mergeKeys, outbound);
    expect(display).toEqual([
      { outboundBindingId: 'a', serviceField: 'Email', priority: 0 },
      { outboundBindingId: 'b', serviceField: 'Name',  priority: 1 },
    ]);
  });

  it('filters orphan mergeKeys (id not in outbound)', () => {
    const outbound = [ob('a', 'Email')];
    const mergeKeys: MergeKey[] = [
      { outboundBindingId: 'a', priority: 0 },
      { outboundBindingId: 'orphan', priority: 1 },
    ];
    const display = resolveMergeKeysForDisplay(mergeKeys, outbound);
    expect(display).toHaveLength(1);
    expect(display[0].serviceField).toBe('Email');
  });

  it('returns empty when no mergeKeys', () => {
    expect(resolveMergeKeysForDisplay([], [ob('a', 'Email')])).toEqual([]);
  });
});

// ────────────────────────────────────────────────────────────────────
// availableMergeFields
// ────────────────────────────────────────────────────────────────────

describe('availableMergeFields', () => {
  it('returns outbound bindings not yet selected', () => {
    const outbound = [ob('a', 'Email'), ob('b', 'Name'), ob('c', 'Phone')];
    const selected: MergeKey[] = [{ outboundBindingId: 'a', priority: 0 }];
    expect(availableMergeFields(selected, outbound)).toEqual([
      { id: 'b', serviceField: 'Name' },
      { id: 'c', serviceField: 'Phone' },
    ]);
  });

  it('returns empty when all are selected', () => {
    const outbound = [ob('a', 'Email')];
    const selected: MergeKey[] = [{ outboundBindingId: 'a', priority: 0 }];
    expect(availableMergeFields(selected, outbound)).toEqual([]);
  });

  it('skips bindings without id or serviceField', () => {
    const outbound: HandshakeDraftOutboundBinding[] = [
      { ...ob('a', '') },                  // sin field
      { ...ob('b', 'Email') },
    ];
    expect(availableMergeFields([], outbound)).toEqual([{ id: 'b', serviceField: 'Email' }]);
  });
});

// ────────────────────────────────────────────────────────────────────
// addMergeKey / removeMergeKey
// ────────────────────────────────────────────────────────────────────

describe('addMergeKey', () => {
  it('appends new key with priority = length', () => {
    const cur: MergeKey[] = [{ outboundBindingId: 'a', priority: 0 }];
    expect(addMergeKey(cur, 'b')).toEqual([
      { outboundBindingId: 'a', priority: 0 },
      { outboundBindingId: 'b', priority: 1 },
    ]);
  });

  it('is no-op when id already present (anti-duplicate)', () => {
    const cur: MergeKey[] = [{ outboundBindingId: 'a', priority: 0 }];
    expect(addMergeKey(cur, 'a')).toBe(cur);
  });

  it('first add gets priority=0', () => {
    expect(addMergeKey([], 'x')).toEqual([{ outboundBindingId: 'x', priority: 0 }]);
  });
});

describe('removeMergeKey', () => {
  it('removes by id and renumbers priorities', () => {
    const cur: MergeKey[] = [
      { outboundBindingId: 'a', priority: 0 },
      { outboundBindingId: 'b', priority: 1 },
      { outboundBindingId: 'c', priority: 2 },
    ];
    expect(removeMergeKey(cur, 'b')).toEqual([
      { outboundBindingId: 'a', priority: 0 },
      { outboundBindingId: 'c', priority: 1 },  // renumbered from 2 → 1
    ]);
  });

  it('no-op for missing id (filter returns same shape)', () => {
    const cur: MergeKey[] = [{ outboundBindingId: 'a', priority: 0 }];
    const next = removeMergeKey(cur, 'missing');
    expect(next).toEqual(cur);
  });

  it('returns empty when removing only key', () => {
    expect(removeMergeKey([{ outboundBindingId: 'a', priority: 0 }], 'a')).toEqual([]);
  });
});

// ────────────────────────────────────────────────────────────────────
// Update helpers (immutable)
// ────────────────────────────────────────────────────────────────────

describe('update helpers', () => {
  it('updateExternalIdIdentity preserves kind invariant', () => {
    const cur = { kind: 'externalId' as const, otProperty: 'a', serviceField: 'id' };
    const next = updateExternalIdIdentity(cur, { otProperty: 'b' });
    expect(next).toEqual({ kind: 'externalId', otProperty: 'b', serviceField: 'id' });
    expect(next).not.toBe(cur);
  });

  it('updateExternalIdIdentity allows changing serviceField', () => {
    const cur = { kind: 'externalId' as const, otProperty: 'a', serviceField: 'id' };
    const next = updateExternalIdIdentity(cur, { serviceField: 'recordId' });
    expect(next.serviceField).toBe('recordId');
    expect(next.otProperty).toBe('a');
  });

  it('updateFieldMatchIdentity replaces mergeKeys', () => {
    const cur = { kind: 'fieldMatch' as const, mergeKeys: [{ outboundBindingId: 'a', priority: 0 }] };
    const next = updateFieldMatchIdentity(cur, {
      mergeKeys: [{ outboundBindingId: 'b', priority: 0 }],
    });
    expect(next.mergeKeys).toEqual([{ outboundBindingId: 'b', priority: 0 }]);
  });
});
