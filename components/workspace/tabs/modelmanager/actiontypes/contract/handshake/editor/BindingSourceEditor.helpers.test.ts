// ═══════════════════════════════════════════════════════════════════
// editor/BindingSourceEditor.helpers.test.ts — Fase 5.4
//
// Tests profundos de la lógica pura del editor recursivo. Cubre
// los 6 kinds + edge cases sin necesidad de DOM.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  CANONICAL_LITERAL_TYPES,
  CONTEXTUAL_TOKENS,
  TRANSFORM_FNS,
  UI_BINDING_KINDS,
  UI_BINDING_KINDS_WITH_LOOKUP,
  changeKind,
  defaultBindingSourceFor,
  inputKindFor,
  localValidationError,
  parseStaticValue,
  renameComputedInput,
  serializeStaticValue,
  setComputedInput,
  updateComputedSource,
  updatePropertySource,
  updateStaticSource,
  updateTransformSource,
} from './BindingSourceEditor.helpers';
import type { BindingSource } from '@/lib/handshake/types';

// ────────────────────────────────────────────────────────────────────
// UI_BINDING_KINDS — lookup excluded by default v1
// ────────────────────────────────────────────────────────────────────

describe('UI_BINDING_KINDS', () => {
  it('contains 5 kinds (no lookup)', () => {
    expect(UI_BINDING_KINDS).toHaveLength(5);
    expect(UI_BINDING_KINDS).toEqual(['property', 'static', 'contextual', 'transform', 'computed']);
  });

  it('UI_BINDING_KINDS_WITH_LOOKUP includes all 6', () => {
    expect(UI_BINDING_KINDS_WITH_LOOKUP).toHaveLength(6);
    expect(UI_BINDING_KINDS_WITH_LOOKUP).toContain('lookup');
  });

  it('does NOT contain lookup in default UI list', () => {
    expect(UI_BINDING_KINDS).not.toContain('lookup');
  });
});

// ────────────────────────────────────────────────────────────────────
// Listas canónicas
// ────────────────────────────────────────────────────────────────────

describe('canonical lists', () => {
  it('CANONICAL_LITERAL_TYPES has 28 types', () => {
    expect(CANONICAL_LITERAL_TYPES).toHaveLength(28);
    expect(CANONICAL_LITERAL_TYPES).toContain('String');
    expect(CANONICAL_LITERAL_TYPES).toContain('Email');
    expect(CANONICAL_LITERAL_TYPES).toContain('TimeSeries');
    expect(CANONICAL_LITERAL_TYPES).toContain('MediaReference');
  });

  it('CONTEXTUAL_TOKENS has 6 tokens', () => {
    expect(CONTEXTUAL_TOKENS).toHaveLength(6);
    expect(CONTEXTUAL_TOKENS).toEqual([
      'user.id', 'user.email', 'workspace.id', 'now', 'today', 'execution.id',
    ]);
  });

  it('TRANSFORM_FNS has 10 fns', () => {
    expect(TRANSFORM_FNS).toHaveLength(10);
    expect(TRANSFORM_FNS).toContain('lower');
    expect(TRANSFORM_FNS).toContain('json_parse');
  });
});

// ────────────────────────────────────────────────────────────────────
// defaultBindingSourceFor
// ────────────────────────────────────────────────────────────────────

describe('defaultBindingSourceFor', () => {
  it('returns property default with empty otProperty', () => {
    expect(defaultBindingSourceFor('property')).toEqual({
      kind: 'property', otProperty: '',
    });
  });

  it('returns static default with empty value + String type', () => {
    expect(defaultBindingSourceFor('static')).toEqual({
      kind: 'static', value: '', literalType: 'String',
    });
  });

  it('returns contextual default with user.id', () => {
    expect(defaultBindingSourceFor('contextual')).toEqual({
      kind: 'contextual', token: 'user.id',
    });
  });

  it('returns transform default with lower fn + nested property', () => {
    expect(defaultBindingSourceFor('transform')).toEqual({
      kind: 'transform', fn: 'lower',
      input: { kind: 'property', otProperty: '' },
    });
  });

  it('returns computed default with empty expression + empty inputs', () => {
    expect(defaultBindingSourceFor('computed')).toEqual({
      kind: 'computed', expression: '', inputs: {},
    });
  });

  it('returns lookup default (even though UI filters it)', () => {
    const v = defaultBindingSourceFor('lookup');
    expect(v.kind).toBe('lookup');
  });
});

// ────────────────────────────────────────────────────────────────────
// inputKindFor
// ────────────────────────────────────────────────────────────────────

describe('inputKindFor', () => {
  it.each([
    ['String', 'text'],     ['Text', 'text'],     ['Enum', 'text'],
    ['Email', 'text'],      ['URL', 'text'],      ['Phone', 'text'],
    ['UUID', 'text'],
    ['Short', 'number'],    ['Integer', 'number'], ['Long', 'number'],
    ['Float', 'number'],    ['Double', 'number'],  ['Decimal', 'number'],
    ['Boolean', 'boolean'],
    ['Date', 'date'],
    ['Time', 'datetime'],   ['Timestamp', 'datetime'],
    ['Object', 'json'],     ['Array', 'json'],     ['Vector', 'json'],
    ['Geometry', 'json'],   ['TimeSeries', 'json'],
    ['Binary', 'json'],     ['Attachment', 'json'], ['Media', 'json'],
  ] as const)('inputKindFor(%s) === %s', (literalType, expected) => {
    expect(inputKindFor(literalType)).toBe(expected);
  });
});

// ────────────────────────────────────────────────────────────────────
// parseStaticValue
// ────────────────────────────────────────────────────────────────────

describe('parseStaticValue', () => {
  it('text: passes through string', () => {
    expect(parseStaticValue('hello', 'String')).toEqual({ ok: true, value: 'hello' });
  });

  it('text: empty string is valid', () => {
    expect(parseStaticValue('', 'String')).toEqual({ ok: true, value: '' });
  });

  it('text: empty for Email returns ""', () => {
    expect(parseStaticValue('', 'Email')).toEqual({ ok: true, value: '' });
  });

  it('number: parses integer', () => {
    expect(parseStaticValue('42', 'Integer')).toEqual({ ok: true, value: 42 });
  });

  it('number: parses float', () => {
    expect(parseStaticValue('3.14', 'Double')).toEqual({ ok: true, value: 3.14 });
  });

  it('number: rejects garbage', () => {
    const r = parseStaticValue('not-a-number', 'Integer');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/not a valid number/);
  });

  it('number: rejects decimals for Integer type', () => {
    const r = parseStaticValue('3.14', 'Integer');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/must be an integer/);
  });

  it('number: empty returns null', () => {
    expect(parseStaticValue('', 'Integer')).toEqual({ ok: true, value: null });
  });

  it('boolean: true variants', () => {
    expect(parseStaticValue('true', 'Boolean')).toEqual({ ok: true, value: true });
    expect(parseStaticValue('1', 'Boolean')).toEqual({ ok: true, value: true });
    expect(parseStaticValue('YES', 'Boolean')).toEqual({ ok: true, value: true });
  });

  it('boolean: false variants', () => {
    expect(parseStaticValue('false', 'Boolean')).toEqual({ ok: true, value: false });
    expect(parseStaticValue('0', 'Boolean')).toEqual({ ok: true, value: false });
    expect(parseStaticValue('No', 'Boolean')).toEqual({ ok: true, value: false });
  });

  it('boolean: rejects unknown', () => {
    const r = parseStaticValue('maybe', 'Boolean');
    expect(r.ok).toBe(false);
  });

  it('date: accepts YYYY-MM-DD', () => {
    expect(parseStaticValue('2026-04-27', 'Date')).toEqual({ ok: true, value: '2026-04-27' });
  });

  it('date: rejects malformed', () => {
    const r = parseStaticValue('27/04/2026', 'Date');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/YYYY-MM-DD/);
  });

  it('datetime: parses ISO and returns canonical ISO', () => {
    const r = parseStaticValue('2026-04-27T10:30:00', 'Timestamp');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toMatch(/^2026-04-27T/);
  });

  it('json: parses object', () => {
    expect(parseStaticValue('{"a":1}', 'Object')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('json: parses array', () => {
    expect(parseStaticValue('[1,2,3]', 'Array')).toEqual({ ok: true, value: [1, 2, 3] });
  });

  it('json: rejects invalid', () => {
    const r = parseStaticValue('{not json}', 'Object');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/invalid JSON/);
  });
});

// ────────────────────────────────────────────────────────────────────
// serializeStaticValue (inverse)
// ────────────────────────────────────────────────────────────────────

describe('serializeStaticValue', () => {
  it('text: stringifies', () => {
    expect(serializeStaticValue('hello', 'String')).toBe('hello');
    expect(serializeStaticValue(42, 'String')).toBe('42');
  });

  it('text: null/undefined → empty string', () => {
    expect(serializeStaticValue(null, 'String')).toBe('');
    expect(serializeStaticValue(undefined, 'String')).toBe('');
  });

  it('number: stringifies number', () => {
    expect(serializeStaticValue(42, 'Integer')).toBe('42');
  });

  it('boolean: true/false → "true"/"false"', () => {
    expect(serializeStaticValue(true, 'Boolean')).toBe('true');
    expect(serializeStaticValue(false, 'Boolean')).toBe('false');
  });

  it('boolean: null → empty string', () => {
    expect(serializeStaticValue(null, 'Boolean')).toBe('');
  });

  it('date: trims to YYYY-MM-DD', () => {
    expect(serializeStaticValue('2026-04-27T10:00:00.000Z', 'Date')).toBe('2026-04-27');
  });

  it('datetime: strips Z for input compatibility', () => {
    const out = serializeStaticValue('2026-04-27T10:00:00.000Z', 'Timestamp');
    expect(out).not.toMatch(/Z$/);
    expect(out).toMatch(/^2026-04-27T/);
  });

  it('json: pretty-stringifies', () => {
    expect(serializeStaticValue({ a: 1 }, 'Object')).toBe('{\n  "a": 1\n}');
  });

  it('round-trip text → parse → serialize', () => {
    const r = parseStaticValue('hello', 'String');
    if (r.ok) expect(serializeStaticValue(r.value, 'String')).toBe('hello');
  });

  it('round-trip number → parse → serialize', () => {
    const r = parseStaticValue('3.14', 'Double');
    if (r.ok) expect(serializeStaticValue(r.value, 'Double')).toBe('3.14');
  });

  it('round-trip json → parse → serialize → parse', () => {
    const r1 = parseStaticValue('{"a":1,"b":[2]}', 'Object');
    if (r1.ok) {
      const ser = serializeStaticValue(r1.value, 'Object');
      const r2 = parseStaticValue(ser, 'Object');
      if (r2.ok) expect(r2.value).toEqual({ a: 1, b: [2] });
    }
  });
});

// ────────────────────────────────────────────────────────────────────
// localValidationError
// ────────────────────────────────────────────────────────────────────

describe('localValidationError', () => {
  it('property: returns null when otProperty set', () => {
    expect(localValidationError({ kind: 'property', otProperty: 'name' })).toBeNull();
  });

  it('property: returns error when otProperty empty', () => {
    expect(localValidationError({ kind: 'property', otProperty: '' })).toBe('Pick an OT property.');
  });

  it('static: always null (empty value is legitimate)', () => {
    expect(localValidationError({ kind: 'static', value: '', literalType: 'String' })).toBeNull();
    expect(localValidationError({ kind: 'static', value: 42, literalType: 'Integer' })).toBeNull();
  });

  it('contextual: returns null when token set', () => {
    expect(localValidationError({ kind: 'contextual', token: 'user.id' })).toBeNull();
  });

  it('transform: returns null when fn + nested input valid', () => {
    expect(localValidationError({
      kind: 'transform', fn: 'lower',
      input: { kind: 'property', otProperty: 'email' },
    })).toBeNull();
  });

  it('transform: returns nested error when input invalid', () => {
    expect(localValidationError({
      kind: 'transform', fn: 'lower',
      input: { kind: 'property', otProperty: '' },
    })).toBe('Pick an OT property.');
  });

  it('transform: deeply nested error propagates', () => {
    expect(localValidationError({
      kind: 'transform', fn: 'upper',
      input: {
        kind: 'transform', fn: 'lower',
        input: { kind: 'property', otProperty: '' },
      },
    })).toBe('Pick an OT property.');
  });

  it('computed: returns null when expression set', () => {
    expect(localValidationError({
      kind: 'computed', expression: '$x', inputs: {},
    })).toBeNull();
  });

  it('computed: returns error when expression empty/whitespace', () => {
    expect(localValidationError({
      kind: 'computed', expression: '   ', inputs: {},
    })).toBe('Provide a JSONata expression.');
  });

  it('lookup: always returns not-supported error', () => {
    expect(localValidationError({
      kind: 'lookup', fromObjectType: 'X', key: { kind: 'property', otProperty: 'y' },
    })).toMatch(/not supported/);
  });
});

// ────────────────────────────────────────────────────────────────────
// changeKind
// ────────────────────────────────────────────────────────────────────

describe('changeKind', () => {
  it('preserves current when kind matches', () => {
    const cur: BindingSource = { kind: 'property', otProperty: 'name' };
    expect(changeKind(cur, 'property')).toBe(cur);  // same reference
  });

  it('resets to default when kind changes', () => {
    const cur: BindingSource = { kind: 'property', otProperty: 'name' };
    expect(changeKind(cur, 'static')).toEqual({
      kind: 'static', value: '', literalType: 'String',
    });
  });

  it('handles undefined current', () => {
    expect(changeKind(undefined, 'contextual')).toEqual({
      kind: 'contextual', token: 'user.id',
    });
  });
});

// ────────────────────────────────────────────────────────────────────
// Update helpers (immutable mutations)
// ────────────────────────────────────────────────────────────────────

describe('update helpers', () => {
  it('updatePropertySource preserves kind invariant', () => {
    const cur = { kind: 'property' as const, otProperty: 'old' };
    const next = updatePropertySource(cur, { otProperty: 'new' });
    expect(next).toEqual({ kind: 'property', otProperty: 'new' });
    expect(next).not.toBe(cur);
  });

  it('updateStaticSource changes value+type', () => {
    const cur = { kind: 'static' as const, value: '', literalType: 'String' as const };
    const next = updateStaticSource(cur, { value: 42, literalType: 'Integer' });
    expect(next).toEqual({ kind: 'static', value: 42, literalType: 'Integer' });
  });

  it('updateTransformSource preserves nested input', () => {
    const inner: BindingSource = { kind: 'property', otProperty: 'email' };
    const cur = { kind: 'transform' as const, fn: 'lower' as const, input: inner };
    const next = updateTransformSource(cur, { fn: 'upper' });
    expect(next.input).toBe(inner);
    expect(next.fn).toBe('upper');
  });

  it('updateComputedSource preserves inputs', () => {
    const inputs = { x: { kind: 'property' as const, otProperty: 'name' } };
    const cur = { kind: 'computed' as const, expression: '$x', inputs };
    const next = updateComputedSource(cur, { expression: '$x & "!"' });
    expect(next.inputs).toBe(inputs);
    expect(next.expression).toBe('$x & "!"');
  });
});

// ────────────────────────────────────────────────────────────────────
// setComputedInput / renameComputedInput
// ────────────────────────────────────────────────────────────────────

describe('computed inputs map', () => {
  const base: Extract<BindingSource, { kind: 'computed' }> = {
    kind: 'computed', expression: '$x',
    inputs: {
      x: { kind: 'property', otProperty: 'name' },
      y: { kind: 'static', value: 1, literalType: 'Integer' },
    },
  };

  it('setComputedInput adds new input', () => {
    const next = setComputedInput(base, 'z', { kind: 'contextual', token: 'now' });
    expect(Object.keys(next.inputs)).toEqual(['x', 'y', 'z']);
    expect(next.inputs.z.kind).toBe('contextual');
  });

  it('setComputedInput updates existing input', () => {
    const next = setComputedInput(base, 'x', { kind: 'contextual', token: 'user.id' });
    expect(next.inputs.x).toEqual({ kind: 'contextual', token: 'user.id' });
    expect(next.inputs.y).toBe(base.inputs.y);
  });

  it('setComputedInput with null removes input', () => {
    const next = setComputedInput(base, 'x', null);
    expect(Object.keys(next.inputs)).toEqual(['y']);
  });

  it('renameComputedInput renames key preserving order', () => {
    const next = renameComputedInput(base, 'x', 'name');
    expect(Object.keys(next.inputs)).toEqual(['name', 'y']);
    expect(next.inputs.name).toEqual(base.inputs.x);
  });

  it('renameComputedInput is no-op when oldName missing', () => {
    const next = renameComputedInput(base, 'missing', 'whatever');
    expect(next).toBe(base);
  });

  it('renameComputedInput is no-op on collision', () => {
    const next = renameComputedInput(base, 'x', 'y');
    expect(next).toBe(base);
  });

  it('renameComputedInput is no-op when oldName === newName', () => {
    const next = renameComputedInput(base, 'x', 'x');
    expect(next).toBe(base);
  });
});

// ────────────────────────────────────────────────────────────────────
// Recursive composability — chains profundas
// ────────────────────────────────────────────────────────────────────

describe('recursive composability', () => {
  it('transform of transform of property is valid', () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'lower',
      input: {
        kind: 'transform', fn: 'trim',
        input: { kind: 'property', otProperty: 'email' },
      },
    };
    expect(localValidationError(src)).toBeNull();
  });

  it('computed with multiple BindingSource inputs is valid', () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: '$first & " " & $last',
      inputs: {
        first: { kind: 'property', otProperty: 'firstName' },
        last:  { kind: 'property', otProperty: 'lastName' },
      },
    };
    expect(localValidationError(src)).toBeNull();
  });

  it('transform wrapping computed wrapping transform — deep chain valid', () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'upper',
      input: {
        kind: 'computed',
        expression: '$x & "_X"',
        inputs: {
          x: {
            kind: 'transform', fn: 'lower',
            input: { kind: 'property', otProperty: 'name' },
          },
        },
      },
    };
    // Validation outer-only — el componente valida nested separadamente
    expect(localValidationError(src)).toBeNull();
  });

  it('changeKind from deep nested transform → static loses nested data', () => {
    const cur: BindingSource = {
      kind: 'transform', fn: 'lower',
      input: { kind: 'property', otProperty: 'name' },
    };
    const next = changeKind(cur, 'static');
    expect(next.kind).toBe('static');
    if (next.kind === 'static') {
      expect(next.value).toBe('');
      expect(next.literalType).toBe('String');
    }
  });
});
