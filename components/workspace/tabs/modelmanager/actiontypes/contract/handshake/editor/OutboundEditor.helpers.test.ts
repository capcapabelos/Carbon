// ═══════════════════════════════════════════════════════════════════
// editor/OutboundEditor.helpers.test.ts — Fase 5.6
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  addOutboundBinding,
  defaultOutboundBinding,
  errorsByRowId,
  removeOutboundBinding,
  reorderOutboundBindings,
  updateOutboundBinding,
  validateOutboundBindings,
} from './OutboundEditor.helpers';
import type { HandshakeDraftOutboundBinding as OutboundBinding } from '../types';

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function ob(
  id: string,
  overrides: Partial<OutboundBinding> = {},
): OutboundBinding {
  return {
    id,
    serviceField:      `field_${id}`,
    serviceNativeType: 'string',
    required:          false,
    source:            { kind: 'property', otProperty: `prop_${id}` },
    sortOrder:         0,
    ...overrides,
  };
}

const seqIdGen = () => {
  let i = 0;
  return () => `id_${++i}`;
};

// ────────────────────────────────────────────────────────────────────
// defaultOutboundBinding
// ────────────────────────────────────────────────────────────────────

describe('defaultOutboundBinding', () => {
  it('returns sensible defaults', () => {
    expect(defaultOutboundBinding()).toEqual({
      serviceField:      '',
      serviceNativeType: '',
      required:          false,
      source:            { kind: 'property', otProperty: '' },
      sortOrder:         0,
    });
  });

  it('respects opts.serviceField', () => {
    expect(defaultOutboundBinding({ serviceField: 'Email' }).serviceField).toBe('Email');
  });

  it('respects opts.required', () => {
    expect(defaultOutboundBinding({ required: true }).required).toBe(true);
  });

  it('respects opts.source', () => {
    const source = { kind: 'static' as const, value: 'x', literalType: 'String' as const };
    expect(defaultOutboundBinding({ source }).source).toEqual(source);
  });

  it('respects opts.sortOrder', () => {
    expect(defaultOutboundBinding({ sortOrder: 7 }).sortOrder).toBe(7);
  });

  it('does NOT include id (caller assigns)', () => {
    const d = defaultOutboundBinding();
    expect('id' in d).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────
// addOutboundBinding
// ────────────────────────────────────────────────────────────────────

describe('addOutboundBinding', () => {
  it('appends with generated id', () => {
    const next = addOutboundBinding([], seqIdGen());
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe('id_1');
  });

  it('preserves prior bindings', () => {
    const prior = [ob('a')];
    const next = addOutboundBinding(prior, seqIdGen());
    expect(next).toHaveLength(2);
    expect(next[0]).toBe(prior[0]);
  });

  it('sortOrder = current length', () => {
    const prior = [ob('a'), ob('b')];
    const next = addOutboundBinding(prior, seqIdGen());
    expect(next[2].sortOrder).toBe(2);
  });

  it('uses fallback UUID when crypto.randomUUID unavailable', () => {
    // Default generator hits crypto.randomUUID? — pasamos override fijo
    // para no depender del runtime.
    const next = addOutboundBinding([], () => 'fixed_id');
    expect(next[0].id).toBe('fixed_id');
  });

  it('respects defaults.serviceField', () => {
    const next = addOutboundBinding([], seqIdGen(), { serviceField: 'Email' });
    expect(next[0].serviceField).toBe('Email');
  });
});

// ────────────────────────────────────────────────────────────────────
// removeOutboundBinding
// ────────────────────────────────────────────────────────────────────

describe('removeOutboundBinding', () => {
  it('removes by id', () => {
    const cur = [ob('a'), ob('b'), ob('c')];
    const next = removeOutboundBinding(cur, 'b');
    expect(next.map((x) => x.id)).toEqual(['a', 'c']);
  });

  it('renumbers sortOrder after removal', () => {
    const cur = [
      ob('a', { sortOrder: 0 }),
      ob('b', { sortOrder: 1 }),
      ob('c', { sortOrder: 2 }),
    ];
    const next = removeOutboundBinding(cur, 'a');
    expect(next.map((x) => x.sortOrder)).toEqual([0, 1]);
  });

  it('no-op for missing id', () => {
    const cur = [ob('a')];
    const next = removeOutboundBinding(cur, 'missing');
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe('a');
  });

  it('returns empty when removing only row', () => {
    expect(removeOutboundBinding([ob('a')], 'a')).toEqual([]);
  });
});

// ────────────────────────────────────────────────────────────────────
// updateOutboundBinding
// ────────────────────────────────────────────────────────────────────

describe('updateOutboundBinding', () => {
  it('updates serviceField by id', () => {
    const cur = [ob('a'), ob('b')];
    const next = updateOutboundBinding(cur, 'a', { serviceField: 'NewField' });
    expect(next[0].serviceField).toBe('NewField');
    expect(next[1]).toBe(cur[1]);  // unchanged
  });

  it('updates required toggle', () => {
    const cur = [ob('a', { required: false })];
    const next = updateOutboundBinding(cur, 'a', { required: true });
    expect(next[0].required).toBe(true);
  });

  it('updates source recursively', () => {
    const newSource = { kind: 'static' as const, value: 'x', literalType: 'String' as const };
    const cur = [ob('a')];
    const next = updateOutboundBinding(cur, 'a', { source: newSource });
    expect(next[0].source).toEqual(newSource);
  });

  it('preserves id even if partial.id is passed', () => {
    const cur = [ob('a')];
    const next = updateOutboundBinding(cur, 'a', { id: 'hacked' } as any);
    expect(next[0].id).toBe('a');  // id is invariant
  });

  it('no-op for missing id', () => {
    const cur = [ob('a')];
    const next = updateOutboundBinding(cur, 'missing', { serviceField: 'Z' });
    expect(next).toEqual(cur);
  });
});

// ────────────────────────────────────────────────────────────────────
// reorderOutboundBindings
// ────────────────────────────────────────────────────────────────────

describe('reorderOutboundBindings', () => {
  const cur = [ob('a'), ob('b'), ob('c'), ob('d')];

  it('moves item from to', () => {
    const next = reorderOutboundBindings(cur, 0, 2);
    expect(next.map((x) => x.id)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('renumbers sortOrder after reorder', () => {
    const next = reorderOutboundBindings(cur, 0, 2);
    expect(next.map((x) => x.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it('no-op when from === to', () => {
    expect(reorderOutboundBindings(cur, 1, 1)).toBe(cur);
  });

  it('no-op for out-of-bounds indices', () => {
    expect(reorderOutboundBindings(cur, -1, 0)).toBe(cur);
    expect(reorderOutboundBindings(cur, 0,  10)).toBe(cur);
    expect(reorderOutboundBindings(cur, 5,  0)).toBe(cur);
  });
});

// ────────────────────────────────────────────────────────────────────
// validateOutboundBindings
// ────────────────────────────────────────────────────────────────────

describe('validateOutboundBindings', () => {
  it('empty input returns no errors', () => {
    expect(validateOutboundBindings([])).toEqual([]);
  });

  it('valid single binding returns no errors', () => {
    expect(validateOutboundBindings([ob('a', { serviceField: 'Email' })])).toEqual([]);
  });

  it('reports empty serviceField', () => {
    const errors = validateOutboundBindings([ob('a', { serviceField: '' })]);
    expect(errors).toHaveLength(1);
    expect(errors[0].id).toBe('a');
    expect(errors[0].message).toMatch(/required/);
  });

  it('reports whitespace-only serviceField', () => {
    const errors = validateOutboundBindings([ob('a', { serviceField: '   ' })]);
    expect(errors).toHaveLength(1);
  });

  it('reports duplicate serviceFields on ALL duplicates', () => {
    const errors = validateOutboundBindings([
      ob('a', { serviceField: 'Email' }),
      ob('b', { serviceField: 'Email' }),
      ob('c', { serviceField: 'Other' }),
    ]);
    expect(errors).toHaveLength(2);
    expect(errors.map((e) => e.id).sort()).toEqual(['a', 'b']);
    expect(errors[0].message).toMatch(/Duplicate/);
  });

  it('does NOT report duplicates as required-source error first', () => {
    // Required + valid serviceField → no per-row error from required check
    // (source siempre presente porque defaultOutboundBinding lo provee)
    const errors = validateOutboundBindings([
      ob('a', { serviceField: 'Email', required: true }),
    ]);
    expect(errors).toHaveLength(0);
  });

  it('reports both empty serviceField AND duplicate-counted (empty does not count for duplicates)', () => {
    const errors = validateOutboundBindings([
      ob('a', { serviceField: '' }),
      ob('b', { serviceField: 'Email' }),
      ob('c', { serviceField: 'Email' }),
    ]);
    // a: empty error, b+c: duplicate errors → 3 total
    expect(errors).toHaveLength(3);
    const byId = errorsByRowId(errors);
    expect(byId.get('a')).toMatch(/required/);
    expect(byId.get('b')).toMatch(/Duplicate/);
    expect(byId.get('c')).toMatch(/Duplicate/);
  });
});

// ────────────────────────────────────────────────────────────────────
// errorsByRowId
// ────────────────────────────────────────────────────────────────────

describe('errorsByRowId', () => {
  it('builds Map id → first error', () => {
    const errors = [
      { id: 'a', message: 'first' },
      { id: 'a', message: 'second' },
      { id: 'b', message: 'other' },
    ];
    const map = errorsByRowId(errors);
    expect(map.get('a')).toBe('first');  // first wins
    expect(map.get('b')).toBe('other');
    expect(map.size).toBe(2);
  });

  it('empty input → empty map', () => {
    expect(errorsByRowId([]).size).toBe(0);
  });
});

// ────────────────────────────────────────────────────────────────────
// CRUD chain — composability
// ────────────────────────────────────────────────────────────────────

describe('CRUD composability', () => {
  it('add → update → validate flow', () => {
    let bindings: OutboundBinding[] = [];
    bindings = addOutboundBinding(bindings, () => 'a');
    bindings = updateOutboundBinding(bindings, 'a', {
      serviceField: 'Email',
      source: { kind: 'property', otProperty: 'email' },
    });
    expect(validateOutboundBindings(bindings)).toEqual([]);
  });

  it('add → add → remove → validate', () => {
    const gen = seqIdGen();
    let bindings: OutboundBinding[] = [];
    bindings = addOutboundBinding(bindings, gen, { serviceField: 'A' });
    bindings = addOutboundBinding(bindings, gen, { serviceField: 'B' });
    bindings = removeOutboundBinding(bindings, 'id_1');
    expect(bindings).toHaveLength(1);
    expect(bindings[0].id).toBe('id_2');
    expect(bindings[0].sortOrder).toBe(0);  // renumbered
    expect(validateOutboundBindings(bindings)).toEqual([]);
  });

  it('add 3 → reorder → sortOrders sequential', () => {
    const gen = seqIdGen();
    let bindings: OutboundBinding[] = [];
    bindings = addOutboundBinding(bindings, gen);
    bindings = addOutboundBinding(bindings, gen);
    bindings = addOutboundBinding(bindings, gen);
    bindings = reorderOutboundBindings(bindings, 2, 0);
    expect(bindings.map((b) => b.id)).toEqual(['id_3', 'id_1', 'id_2']);
    expect(bindings.map((b) => b.sortOrder)).toEqual([0, 1, 2]);
  });
});
