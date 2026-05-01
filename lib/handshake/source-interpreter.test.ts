// ═══════════════════════════════════════════════════════════════════
// lib/handshake/source-interpreter.test.ts — Fase 3
//
// Tests exhaustivos del BindingSource interpreter. Cubre cada kind
// (property, static, contextual, transform, computed, lookup), cada
// transform fn, cada contextual token, recursividad, errores tipados,
// y sandbox del computed.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  BindingSourceError,
  ComputedError,
  MissingContextError,
  NotImplementedError,
  TransformError,
  UnknownPropertyError,
  makeResolverContext,
  resolveBindingSource,
  resolveBindingSources,
  type ResolverContext,
} from './source-interpreter';
import type { BindingSource } from './types';

// ────────────────────────────────────────────────────────────────────
// Fixtures
// ────────────────────────────────────────────────────────────────────

const FIXED_NOW = new Date('2026-04-27T15:30:00.000Z');

function ctx(overrides: Partial<ResolverContext> = {}): ResolverContext {
  return makeResolverContext({
    otRow:       { name: 'Alice', email: 'ALICE@EXAMPLE.COM ', age: 33, active: true, score: '4.5' },
    user:        { id: 'user_123', email: 'me@example.com' },
    workspace:   { id: 'ws_abc' },
    now:         FIXED_NOW,
    executionId: 'exec_xyz',
    ...overrides,
  });
}

// ────────────────────────────────────────────────────────────────────
// kind: property
// ────────────────────────────────────────────────────────────────────

describe('property kind', () => {
  it('reads a known column from otRow', async () => {
    const src: BindingSource = { kind: 'property', otProperty: 'name' };
    expect((await resolveBindingSource(src, ctx())).value).toBe('Alice');
  });

  it('returns null/undefined values verbatim (not undefined)', async () => {
    const src: BindingSource = { kind: 'property', otProperty: 'middle' };
    const c = ctx({ otRow: { middle: null } });
    expect((await resolveBindingSource(src, c)).value).toBeNull();
  });

  it('throws UnknownPropertyError for missing column', async () => {
    const src: BindingSource = { kind: 'property', otProperty: 'phone' };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(UnknownPropertyError);
  });

  it('throws BindingSourceError when otRow is null', async () => {
    const src: BindingSource = { kind: 'property', otProperty: 'name' };
    const c = ctx({ otRow: null });
    await expect(resolveBindingSource(src, c)).rejects.toBeInstanceOf(BindingSourceError);
  });

  it('does not traverse prototype chain (own properties only)', async () => {
    const proto = { dangerous: 'leaked' };
    const otRow = Object.create(proto);
    otRow.legit = 'ok';
    const c = ctx({ otRow });

    const safe: BindingSource = { kind: 'property', otProperty: 'legit' };
    expect((await resolveBindingSource(safe, c)).value).toBe('ok');

    const proto_attack: BindingSource = { kind: 'property', otProperty: 'dangerous' };
    await expect(resolveBindingSource(proto_attack, c)).rejects.toBeInstanceOf(UnknownPropertyError);
  });
});

// ────────────────────────────────────────────────────────────────────
// kind: static
// ────────────────────────────────────────────────────────────────────

describe('static kind', () => {
  it('returns string literal verbatim', async () => {
    const src: BindingSource = { kind: 'static', value: 'usd', literalType: 'String' };
    expect((await resolveBindingSource(src, ctx())).value).toBe('usd');
  });

  it('returns number literal', async () => {
    const src: BindingSource = { kind: 'static', value: 42, literalType: 'Integer' };
    expect((await resolveBindingSource(src, ctx())).value).toBe(42);
  });

  it('returns object/array literals (deep equal)', async () => {
    const obj = { a: 1, b: [2, 3] };
    const src: BindingSource = { kind: 'static', value: obj, literalType: 'Object' };
    expect((await resolveBindingSource(src, ctx())).value).toEqual(obj);
  });

  it('returns null verbatim', async () => {
    const src: BindingSource = { kind: 'static', value: null, literalType: 'String' };
    expect((await resolveBindingSource(src, ctx())).value).toBeNull();
  });
});

// ────────────────────────────────────────────────────────────────────
// kind: contextual
// ────────────────────────────────────────────────────────────────────

describe('contextual kind', () => {
  it.each([
    ['user.id',      'user_123'],
    ['user.email',   'me@example.com'],
    ['workspace.id', 'ws_abc'],
    ['execution.id', 'exec_xyz'],
  ] as const)('resolves %s', async (token, expected) => {
    const src: BindingSource = { kind: 'contextual', token };
    expect((await resolveBindingSource(src, ctx())).value).toBe(expected);
  });

  it('resolves now to ISO string with milliseconds', async () => {
    const src: BindingSource = { kind: 'contextual', token: 'now' };
    expect((await resolveBindingSource(src, ctx())).value).toBe('2026-04-27T15:30:00.000Z');
  });

  it('resolves today to YYYY-MM-DD', async () => {
    const src: BindingSource = { kind: 'contextual', token: 'today' };
    expect((await resolveBindingSource(src, ctx())).value).toBe('2026-04-27');
  });

  it('throws MissingContextError when user.email absent', async () => {
    const src: BindingSource = { kind: 'contextual', token: 'user.email' };
    const c = ctx({ user: { id: 'u1' } });
    await expect(resolveBindingSource(src, c)).rejects.toBeInstanceOf(MissingContextError);
  });

  it('throws MissingContextError when user.id absent', async () => {
    const src: BindingSource = { kind: 'contextual', token: 'user.id' };
    const c = ctx({ user: { id: '' } });
    await expect(resolveBindingSource(src, c)).rejects.toBeInstanceOf(MissingContextError);
  });

  it('is determinístic: same ctx → same now', async () => {
    const src: BindingSource = { kind: 'contextual', token: 'now' };
    const c = ctx();
    const a = await resolveBindingSource(src, c);
    const b = await resolveBindingSource(src, c);
    expect(a.value).toBe(b.value);
  });
});

// ────────────────────────────────────────────────────────────────────
// kind: transform — cada fn
// ────────────────────────────────────────────────────────────────────

describe('transform kind', () => {
  const propRef = (otProperty: string): BindingSource => ({ kind: 'property', otProperty });
  const staticRef = (value: unknown): BindingSource =>
    ({ kind: 'static', value, literalType: 'String' });

  it('lower over property', async () => {
    const src: BindingSource = { kind: 'transform', fn: 'lower', input: propRef('email') };
    expect((await resolveBindingSource(src, ctx())).value).toBe('alice@example.com ');
  });

  it('upper', async () => {
    const src: BindingSource = { kind: 'transform', fn: 'upper', input: propRef('name') };
    expect((await resolveBindingSource(src, ctx())).value).toBe('ALICE');
  });

  it('trim', async () => {
    const src: BindingSource = { kind: 'transform', fn: 'trim', input: propRef('email') };
    expect((await resolveBindingSource(src, ctx())).value).toBe('ALICE@EXAMPLE.COM');
  });

  it('chained: trim → lower (composability)', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'lower',
      input: { kind: 'transform', fn: 'trim', input: propRef('email') },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('alice@example.com');
  });

  it('parse_date from ISO string', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'parse_date',
      input: staticRef('2026-04-27T10:00:00Z'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('2026-04-27T10:00:00.000Z');
  });

  it('parse_date from epoch ms (number)', async () => {
    const epochMs = Date.UTC(2024, 3, 27, 12, 30, 45); // 2024-04-27T12:30:45Z
    const src: BindingSource = {
      kind: 'transform', fn: 'parse_date',
      input: { kind: 'static', value: epochMs, literalType: 'Long' },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('2024-04-27T12:30:45.000Z');
  });

  it('parse_date throws on garbage input', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'parse_date', input: staticRef('not-a-date'),
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it('format_date with format=date', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'format_date',
      params: { format: 'date' },
      input: staticRef('2026-04-27T10:00:00Z'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('2026-04-27');
  });

  it('format_date defaults to iso', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'format_date',
      input: staticRef('2026-04-27T10:00:00Z'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('2026-04-27T10:00:00.000Z');
  });

  it('format_date throws on unsupported format', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'format_date',
      params: { format: 'rfc822' },
      input: staticRef('2026-04-27T10:00:00Z'),
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it('to_string coerces number', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_string', input: propRef('age'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('33');
  });

  it('to_string handles null → empty string', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_string',
      input: { kind: 'static', value: null, literalType: 'String' },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('');
  });

  it('to_string serializes objects', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_string',
      input: { kind: 'static', value: { a: 1 }, literalType: 'Object' },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('{"a":1}');
  });

  it('to_number coerces string to number', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_number', input: propRef('score'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe(4.5);
  });

  it('to_number throws on garbage', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_number', input: staticRef('NaN-y'),
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it('to_number throws on null', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_number',
      input: { kind: 'static', value: null, literalType: 'String' },
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it.each([
    ['true',  true],
    ['false', false],
    ['1',     true],
    ['0',     false],
    ['yes',   true],
    ['no',    false],
    ['ON',    true],
    ['OFF',   false],
    ['',      false],
  ])('to_boolean(%s) → %s', async (input, expected) => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_boolean', input: staticRef(input),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe(expected);
  });

  it('to_boolean passthrough for boolean', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_boolean', input: propRef('active'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe(true);
  });

  it('to_boolean throws on unrecognized string', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'to_boolean', input: staticRef('maybe'),
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it('json_parse parses valid JSON string', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'json_parse',
      input: staticRef('{"k":"v"}'),
    };
    expect((await resolveBindingSource(src, ctx())).value).toEqual({ k: 'v' });
  });

  it('json_parse throws on invalid JSON', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'json_parse', input: staticRef('not json'),
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it('json_parse throws on non-string input', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'json_parse',
      input: { kind: 'static', value: 42, literalType: 'Integer' },
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });

  it('json_stringify serializes object', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'json_stringify',
      input: { kind: 'static', value: { a: 1 }, literalType: 'Object' },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('{"a":1}');
  });

  it('lower over non-string throws TransformError', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'lower', input: propRef('age'),
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(TransformError);
  });
});

// ────────────────────────────────────────────────────────────────────
// kind: computed (JSONata)
// ────────────────────────────────────────────────────────────────────

describe('computed kind', () => {
  it('evaluates a simple expression with one bound input', async () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: '$name & " " & "Smith"',
      inputs: { name: { kind: 'property', otProperty: 'name' } },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('Alice Smith');
  });

  it('evaluates with multiple inputs', async () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: '$age + $bonus',
      inputs: {
        age:   { kind: 'property', otProperty: 'age' },
        bonus: { kind: 'static', value: 7, literalType: 'Integer' },
      },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe(40);
  });

  it('evaluates with a contextual input', async () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: '"user:" & $uid',
      inputs: { uid: { kind: 'contextual', token: 'user.id' } },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('user:user_123');
  });

  it('returns object/array results', async () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: '{"count": $count, "items": [1,2,3]}',
      inputs: { count: { kind: 'static', value: 3, literalType: 'Integer' } },
    };
    expect((await resolveBindingSource(src, ctx())).value).toEqual({ count: 3, items: [1, 2, 3] });
  });

  it('throws ComputedError on syntax error', async () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: 'this is not jsonata !!!@@',
      inputs: {},
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(ComputedError);
  });

  it('throws ComputedError on runtime error', async () => {
    // jsonata throws T2002 on cannot-cast string * number
    const src: BindingSource = {
      kind: 'computed',
      expression: '$str * 2',
      inputs: { str: { kind: 'static', value: 'abc', literalType: 'String' } },
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(ComputedError);
  });

  it('enforces input size cap (sandbox wiring)', async () => {
    // runWithTimeout es cooperativo (sync compute en JSONata no preempta),
    // así que el smoke-test del sandbox se hace via input cap, que es
    // determinístico. Big input + cap pequeño → ComputedError.
    const big = 'x'.repeat(2000);
    const src: BindingSource = {
      kind: 'computed',
      expression: '$str',
      inputs: { str: { kind: 'static', value: big, literalType: 'String' } },
    };
    await expect(
      resolveBindingSource(src, ctx(), { computedInputCapBytes: 256 }),
    ).rejects.toBeInstanceOf(ComputedError);
  });

  it('input failure propagates with path', async () => {
    const src: BindingSource = {
      kind: 'computed',
      expression: '$x',
      inputs: { x: { kind: 'property', otProperty: 'nonexistent' } },
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(UnknownPropertyError);
  });
});

// ────────────────────────────────────────────────────────────────────
// kind: lookup (out of scope v1)
// ────────────────────────────────────────────────────────────────────

describe('lookup kind', () => {
  it('throws NotImplementedError explicitly', async () => {
    const src: BindingSource = {
      kind: 'lookup',
      fromObjectType: 'customer_id',
      key: { kind: 'property', otProperty: 'name' },
    };
    await expect(resolveBindingSource(src, ctx())).rejects.toBeInstanceOf(NotImplementedError);
  });
});

// ────────────────────────────────────────────────────────────────────
// Recursive composability
// ────────────────────────────────────────────────────────────────────

describe('recursive composition', () => {
  it('transform → computed → transform → property (4 levels deep)', async () => {
    // upper(json_parse('{"k":"hi"}').k via computed using $raw transformed)
    // Simplified: lower(computed({"out": $name & "_X"}).out)
    const src: BindingSource = {
      kind: 'transform', fn: 'lower',
      input: {
        kind: 'computed',
        expression: '$name & "_X"',
        inputs: {
          name: {
            kind: 'transform', fn: 'upper',
            input: { kind: 'property', otProperty: 'name' },
          },
        },
      },
    };
    expect((await resolveBindingSource(src, ctx())).value).toBe('alice_x');
  });

  it('error path is preserved through nested resolution', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'upper',
      input: { kind: 'property', otProperty: 'missing' },
    };
    try {
      await resolveBindingSource(src, ctx());
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(UnknownPropertyError);
      expect((err as UnknownPropertyError).path).toBe('$.input');
    }
  });
});

// ────────────────────────────────────────────────────────────────────
// Determinism + parallel resolveBindingSources
// ────────────────────────────────────────────────────────────────────

describe('determinism and parallel resolution', () => {
  it('same (source, ctx) → same value across runs', async () => {
    const src: BindingSource = {
      kind: 'transform', fn: 'lower',
      input: { kind: 'property', otProperty: 'name' },
    };
    const c = ctx();
    const a = await resolveBindingSource(src, c);
    const b = await resolveBindingSource(src, c);
    expect(a.value).toBe(b.value);
  });

  it('resolveBindingSources runs N sources in parallel', async () => {
    const sources: BindingSource[] = [
      { kind: 'property', otProperty: 'name' },
      { kind: 'contextual', token: 'user.id' },
      { kind: 'static', value: 42, literalType: 'Integer' },
    ];
    const results = await resolveBindingSources(sources, ctx());
    expect(results.map((r) => r.value)).toEqual(['Alice', 'user_123', 42]);
  });

  it('resolveBindingSources rejects on first failure', async () => {
    const sources: BindingSource[] = [
      { kind: 'property', otProperty: 'name' },
      { kind: 'property', otProperty: 'missing' },
    ];
    await expect(resolveBindingSources(sources, ctx())).rejects.toBeInstanceOf(UnknownPropertyError);
  });
});
