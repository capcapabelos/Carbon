// ═══════════════════════════════════════════════════════════════════
// editor/InboundEditor.helpers.test.ts — Fase 5.7
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  NORMALIZATION_OPERATORS,
  NORMALIZATION_OPERATOR_LABELS,
  addInboundBinding,
  defaultInboundBinding,
  errorsByRowId,
  inferOtDataType,
  removeInboundBinding,
  reorderInboundBindings,
  setNormalization,
  updateInboundBinding,
  updateServiceFieldWithAutoType,
  validateInboundBindings,
} from './InboundEditor.helpers';
import type { HandshakeDraftInboundBinding as InboundBinding } from '../types';

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

function ib(
  id: string,
  overrides: Partial<InboundBinding> = {},
): InboundBinding {
  return {
    id,
    serviceField:      `field_${id}`,
    serviceNativeType: 'mock:string',
    otProperty:        `prop_${id}`,
    otDataType:        'String',
    sortOrder:         0,
    ...overrides,
  };
}

const seqIdGen = () => {
  let i = 0;
  return () => `id_${++i}`;
};

// ────────────────────────────────────────────────────────────────────
// NORMALIZATION_OPERATORS
// ────────────────────────────────────────────────────────────────────

describe('NORMALIZATION_OPERATORS', () => {
  it('contains 6 operators in canonical order', () => {
    expect(NORMALIZATION_OPERATORS).toEqual([
      'lower', 'upper', 'trim', 'normalize_email', 'normalize_phone', 'parse_date',
    ]);
  });

  it('every operator has a label', () => {
    for (const op of NORMALIZATION_OPERATORS) {
      expect(NORMALIZATION_OPERATOR_LABELS[op]).toBeTruthy();
    }
  });
});

// ────────────────────────────────────────────────────────────────────
// inferOtDataType
// ────────────────────────────────────────────────────────────────────

describe('inferOtDataType', () => {
  it('returns String when nativeType is empty', () => {
    expect(inferOtDataType('')).toBe('String');
  });

  it('uses inferFn callback when provided', () => {
    const fn = (nt: string) => nt === 'airtable:flag' ? 'Boolean' as const : null;
    expect(inferOtDataType('airtable:flag', fn)).toBe('Boolean');
  });

  it('falls back to heuristic when inferFn returns null', () => {
    const fn = () => null;
    expect(inferOtDataType('airtable:checkbox', fn)).toBe('Boolean');
  });

  it.each([
    ['mock:email',      'String'],
    ['mock:url',        'String'],
    ['mock:phoneNumber', 'String'],
    ['mock:checkbox',   'Boolean'],
    ['mock:boolean',    'Boolean'],
    ['mock:number',     'Double'],
    ['mock:integer',    'Integer'],
    ['mock:decimal',    'Decimal'],
    ['mock:currency',   'Decimal'],
    ['mock:dateTime',   'Timestamp'],
    ['mock:timestamp',  'Timestamp'],
    ['mock:date',       'Date'],
    ['mock:time',       'Time'],
    ['mock:attachment', 'Attachment'],
    ['mock:media',      'Attachment'],
    ['mock:singleSelect', 'String'],
    ['mock:json',       'Object'],
    ['mock:object',     'Object'],
    ['mock:array',      'Array'],
    ['mock:list',       'Array'],
    ['mock:singleLineText', 'String'],
    ['mock:unknown',    'String'],
  ])('heuristic infers %s → %s', (nativeType, expected) => {
    expect(inferOtDataType(nativeType)).toBe(expected);
  });
});

// ────────────────────────────────────────────────────────────────────
// defaultInboundBinding
// ────────────────────────────────────────────────────────────────────

describe('defaultInboundBinding', () => {
  it('returns empty defaults', () => {
    expect(defaultInboundBinding()).toEqual({
      serviceField:      '',
      serviceNativeType: '',
      otProperty:        '',
      otDataType:        'String',
      normalization:     undefined,
      sortOrder:         0,
    });
  });

  it('respects opts.serviceField', () => {
    expect(defaultInboundBinding({ serviceField: 'Email' }).serviceField).toBe('Email');
  });

  it('auto-infers otDataType from serviceNativeType', () => {
    expect(defaultInboundBinding({ serviceNativeType: 'mock:email' }).otDataType).toBe('String');
  });

  it('explicit otDataType override beats auto-infer', () => {
    expect(defaultInboundBinding({
      serviceNativeType: 'mock:email',
      otDataType: 'String',
    }).otDataType).toBe('String');
  });

  it('respects opts.normalization', () => {
    expect(defaultInboundBinding({ normalization: { operator: 'lower' } }).normalization)
      .toEqual({ operator: 'lower' });
  });

  it('does NOT include id (caller assigns)', () => {
    expect('id' in defaultInboundBinding()).toBe(false);
  });
});

// ────────────────────────────────────────────────────────────────────
// addInboundBinding
// ────────────────────────────────────────────────────────────────────

describe('addInboundBinding', () => {
  it('appends with generated id', () => {
    const next = addInboundBinding([], seqIdGen());
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe('id_1');
  });

  it('preserves prior bindings + sortOrder', () => {
    const prior = [ib('a')];
    const next = addInboundBinding(prior, seqIdGen());
    expect(next).toHaveLength(2);
    expect(next[1].sortOrder).toBe(1);
  });

  it('respects defaults.serviceField + auto-infers otDataType', () => {
    const next = addInboundBinding([], seqIdGen(), {
      serviceField: 'Email',
      serviceNativeType: 'mock:email',
    });
    expect(next[0].serviceField).toBe('Email');
    expect(next[0].otDataType).toBe('String');
  });
});

// ────────────────────────────────────────────────────────────────────
// removeInboundBinding
// ────────────────────────────────────────────────────────────────────

describe('removeInboundBinding', () => {
  it('removes by id and renumbers sortOrder', () => {
    const cur = [
      ib('a', { sortOrder: 0 }),
      ib('b', { sortOrder: 1 }),
      ib('c', { sortOrder: 2 }),
    ];
    const next = removeInboundBinding(cur, 'b');
    expect(next.map((x) => x.id)).toEqual(['a', 'c']);
    expect(next.map((x) => x.sortOrder)).toEqual([0, 1]);
  });

  it('no-op for missing id', () => {
    const cur = [ib('a')];
    expect(removeInboundBinding(cur, 'missing')).toEqual(cur);
  });

  it('returns empty when removing only row', () => {
    expect(removeInboundBinding([ib('a')], 'a')).toEqual([]);
  });
});

// ────────────────────────────────────────────────────────────────────
// updateInboundBinding
// ────────────────────────────────────────────────────────────────────

describe('updateInboundBinding', () => {
  it('updates serviceField by id', () => {
    const cur = [ib('a')];
    const next = updateInboundBinding(cur, 'a', { serviceField: 'New' });
    expect(next[0].serviceField).toBe('New');
  });

  it('preserves id even if partial.id is passed', () => {
    const cur = [ib('a')];
    const next = updateInboundBinding(cur, 'a', { id: 'hacked' } as any);
    expect(next[0].id).toBe('a');
  });

  it('no-op for missing id', () => {
    const cur = [ib('a')];
    expect(updateInboundBinding(cur, 'missing', { otProperty: 'x' })).toEqual(cur);
  });
});

// ────────────────────────────────────────────────────────────────────
// updateServiceFieldWithAutoType
// ────────────────────────────────────────────────────────────────────

describe('updateServiceFieldWithAutoType', () => {
  it('auto-recalculates otDataType when current is the inferred from old nativeType', () => {
    // Initial binding had nativeType='mock:string' → inferred 'String'.
    // User picked something user did NOT override otDataType.
    const cur = [ib('a', {
      serviceField: 'OldField',
      serviceNativeType: 'mock:string',
      otDataType: 'String',
    })];
    const next = updateServiceFieldWithAutoType(cur, 'a', 'NewField', 'mock:email');
    expect(next[0].serviceField).toBe('NewField');
    expect(next[0].serviceNativeType).toBe('mock:email');
    expect(next[0].otDataType).toBe('String');  // auto-inferred from new nativeType (email → String)
  });

  it('preserves user-overridden otDataType', () => {
    // User had nativeType='mock:string' (would infer String) but explicitly
    // chose 'Integer' — user override.
    const cur = [ib('a', {
      serviceField: 'OldField',
      serviceNativeType: 'mock:string',
      otDataType: 'Integer',  // user override
    })];
    const next = updateServiceFieldWithAutoType(cur, 'a', 'NewField', 'mock:url');
    expect(next[0].otDataType).toBe('Integer');  // preserved
  });

  it('no-op for missing id', () => {
    const cur = [ib('a')];
    const next = updateServiceFieldWithAutoType(cur, 'missing', 'X', 'mock:email');
    expect(next).toEqual(cur);
  });
});

// ────────────────────────────────────────────────────────────────────
// reorderInboundBindings
// ────────────────────────────────────────────────────────────────────

describe('reorderInboundBindings', () => {
  const cur = [ib('a'), ib('b'), ib('c'), ib('d')];

  it('moves item from→to and renumbers', () => {
    const next = reorderInboundBindings(cur, 0, 2);
    expect(next.map((x) => x.id)).toEqual(['b', 'c', 'a', 'd']);
    expect(next.map((x) => x.sortOrder)).toEqual([0, 1, 2, 3]);
  });

  it('no-op for from===to', () => {
    expect(reorderInboundBindings(cur, 1, 1)).toBe(cur);
  });

  it('no-op for out-of-bounds', () => {
    expect(reorderInboundBindings(cur, -1, 0)).toBe(cur);
    expect(reorderInboundBindings(cur, 0, 10)).toBe(cur);
  });
});

// ────────────────────────────────────────────────────────────────────
// validateInboundBindings
// ────────────────────────────────────────────────────────────────────

describe('validateInboundBindings', () => {
  it('empty → no errors', () => {
    expect(validateInboundBindings([])).toEqual([]);
  });

  it('valid binding → no errors', () => {
    expect(validateInboundBindings([ib('a')])).toEqual([]);
  });

  it('reports empty serviceField', () => {
    const errs = validateInboundBindings([ib('a', { serviceField: '' })]);
    expect(errs).toHaveLength(1);
    expect(errs[0].message).toMatch(/Service field/);
  });

  it('reports empty otProperty', () => {
    const errs = validateInboundBindings([ib('a', { otProperty: '' })]);
    expect(errs).toHaveLength(1);
    expect(errs[0].message).toMatch(/OT property/);
  });

  it('skips otProperty check when serviceField missing (one error per row)', () => {
    const errs = validateInboundBindings([ib('a', { serviceField: '', otProperty: '' })]);
    expect(errs).toHaveLength(1);  // solo serviceField error
  });

  it('reports duplicate otProperty on ALL duplicates', () => {
    const errs = validateInboundBindings([
      ib('a', { otProperty: 'name' }),
      ib('b', { otProperty: 'name' }),
      ib('c', { otProperty: 'other' }),
    ]);
    expect(errs).toHaveLength(2);
    expect(errs.map((e) => e.id).sort()).toEqual(['a', 'b']);
    expect(errs[0].message).toMatch(/Duplicate/);
  });

  it('reports both empty + duplicates separately', () => {
    const errs = validateInboundBindings([
      ib('a', { serviceField: '' }),
      ib('b', { otProperty: 'X' }),
      ib('c', { otProperty: 'X' }),
    ]);
    // a: empty serviceField, b+c: duplicate otProperty → 3 total
    expect(errs).toHaveLength(3);
  });
});

// ────────────────────────────────────────────────────────────────────
// errorsByRowId
// ────────────────────────────────────────────────────────────────────

describe('errorsByRowId', () => {
  it('first error wins when multiple', () => {
    const map = errorsByRowId([
      { id: 'a', message: 'first' },
      { id: 'a', message: 'second' },
    ]);
    expect(map.get('a')).toBe('first');
  });
});

// ────────────────────────────────────────────────────────────────────
// setNormalization
// ────────────────────────────────────────────────────────────────────

describe('setNormalization', () => {
  it('adds normalization with operator', () => {
    const cur = ib('a');
    const next = setNormalization(cur, 'lower');
    expect(next.normalization).toEqual({ operator: 'lower' });
  });

  it('replaces existing normalization', () => {
    const cur = ib('a', { normalization: { operator: 'upper' } });
    const next = setNormalization(cur, 'lower');
    expect(next.normalization).toEqual({ operator: 'lower' });
  });

  it('removes normalization when null', () => {
    const cur = ib('a', { normalization: { operator: 'upper' } });
    const next = setNormalization(cur, null);
    expect(next.normalization).toBeUndefined();
  });

  it('preserves rest of binding', () => {
    const cur = ib('a', {
      otProperty: 'x',
      otDataType: 'String',
      serviceNativeType: 'mock:email',
    });
    const next = setNormalization(cur, 'normalize_email');
    expect(next.otProperty).toBe('x');
    expect(next.otDataType).toBe('String');
    expect(next.serviceNativeType).toBe('mock:email');
  });
});

// ────────────────────────────────────────────────────────────────────
// CRUD chain — composability
// ────────────────────────────────────────────────────────────────────

describe('CRUD composability', () => {
  it('add → update → setNormalization → validate', () => {
    let bindings: InboundBinding[] = [];
    bindings = addInboundBinding(bindings, () => 'a', {
      serviceField: 'Email', serviceNativeType: 'mock:email',
    });
    bindings = updateInboundBinding(bindings, 'a', { otProperty: 'email' });
    bindings = bindings.map((b) =>
      b.id === 'a' ? setNormalization(b, 'lower') : b,
    );
    expect(bindings[0].normalization).toEqual({ operator: 'lower' });
    expect(bindings[0].otDataType).toBe('String');  // auto-inferred (email → String)
    expect(validateInboundBindings(bindings)).toEqual([]);
  });

  it('add 3 → reorder → validate stays clean', () => {
    const gen = seqIdGen();
    let bindings: InboundBinding[] = [];
    bindings = addInboundBinding(bindings, gen, { serviceField: 'A', otProperty: 'a' });
    bindings = addInboundBinding(bindings, gen, { serviceField: 'B', otProperty: 'b' });
    bindings = addInboundBinding(bindings, gen, { serviceField: 'C', otProperty: 'c' });
    bindings = reorderInboundBindings(bindings, 2, 0);
    expect(validateInboundBindings(bindings)).toEqual([]);
    expect(bindings[0].serviceField).toBe('C');
  });
});
