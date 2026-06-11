// lib/pipelines/compilers/arrayPredicate/arrayPredicate.test.ts
// ═══════════════════════════════════════════════════════════════════
// Coverage matrix:
//   1. Happy-path grammar — every production at least once.
//   2. Cast inference     — numeric / boolean / text per literal type.
//   3. Path shapes        — bare var, single key, deep keys, indices, mixed.
//   4. Rejections         — every grammar boundary throws ParseError.
//   5. Injection guards   — explicit payloads that the legacy rewriter
//                           let through must now ParseError.
// ═══════════════════════════════════════════════════════════════════

import { describe, it, expect } from 'vitest';
import { compileArrayPredicate, ParseError } from './index';

// ─────────────────────────────────────────────── 1. Happy-path grammar

describe('compileArrayPredicate — grammar', () => {
  it('emits a bare-variable equality against a string literal', () => {
    expect(compileArrayPredicate(`x = 'foo'`)).toBe(
      `((__e #>> '{}'::text[]) = 'foo')`,
    );
  });

  it('emits a single-key path equality', () => {
    expect(compileArrayPredicate(`x.status = 'active'`)).toBe(
      `((__e->>'status') = 'active')`,
    );
  });

  it('emits a deep-key path equality', () => {
    expect(compileArrayPredicate(`x.profile.email = 'a@b.com'`)).toBe(
      `((__e->'profile'->>'email') = 'a@b.com')`,
    );
  });

  it('emits an array-index access', () => {
    expect(compileArrayPredicate(`x[0] = 'admin'`)).toBe(
      `((__e->>0) = 'admin')`,
    );
  });

  it('mixes key + index segments', () => {
    expect(compileArrayPredicate(`x.tags[0] = 'admin'`)).toBe(
      `((__e->'tags'->>0) = 'admin')`,
    );
  });

  it('normalises "<>" to SQL "<>" (kept) and "!=" to "<>" for portability', () => {
    expect(compileArrayPredicate(`x.a <> 'b'`)).toBe(`((__e->>'a') <> 'b')`);
    expect(compileArrayPredicate(`x.a != 'b'`)).toBe(`((__e->>'a') <> 'b')`);
  });

  it('supports AND and OR with explicit grouping', () => {
    expect(
      compileArrayPredicate(`x.a = 'x' AND x.b = 'y' OR x.c = 'z'`),
    ).toBe(
      // Parser is left-associative: (A AND B) OR C
      `(((__e->>'a') = 'x' AND (__e->>'b') = 'y') OR (__e->>'c') = 'z')`,
    );
  });

  it('honours parentheses to override precedence', () => {
    expect(
      compileArrayPredicate(`x.a = 'x' AND (x.b = 'y' OR x.c = 'z')`),
    ).toBe(
      `((__e->>'a') = 'x' AND ((__e->>'b') = 'y' OR (__e->>'c') = 'z'))`,
    );
  });

  it('emits NOT around the wrapped subtree', () => {
    expect(compileArrayPredicate(`NOT x.archived = true`)).toBe(
      `(NOT ((__e->>'archived')::boolean = TRUE))`,
    );
  });

  it('emits IS NULL / IS NOT NULL against the text projection', () => {
    expect(compileArrayPredicate(`x.email IS NULL`)).toBe(
      `((__e->>'email') IS NULL)`,
    );
    expect(compileArrayPredicate(`x.email IS NOT NULL`)).toBe(
      `((__e->>'email') IS NOT NULL)`,
    );
  });

  it('emits IN with text values (no cast)', () => {
    expect(compileArrayPredicate(`x.country IN ('ES', 'FR')`)).toBe(
      `((__e->>'country') IN ('ES', 'FR'))`,
    );
  });

  it('emits IN with numeric values (numeric cast)', () => {
    expect(compileArrayPredicate(`x.code IN (1, 2, 3)`)).toBe(
      `((__e->>'code')::numeric IN (1, 2, 3))`,
    );
  });

  it('emits NOT IN', () => {
    expect(compileArrayPredicate(`x.country NOT IN ('US', 'UK')`)).toBe(
      `((__e->>'country') NOT IN ('US', 'UK'))`,
    );
  });

  it('emits LIKE against the text projection', () => {
    expect(compileArrayPredicate(`x.name LIKE 'A%'`)).toBe(
      `((__e->>'name') LIKE 'A%')`,
    );
  });

  it('emits NOT LIKE', () => {
    expect(compileArrayPredicate(`x.name NOT LIKE 'B%'`)).toBe(
      `((__e->>'name') NOT LIKE 'B%')`,
    );
  });

  it('accepts a bare boolean literal as a standalone predicate (keep all / none)', () => {
    expect(compileArrayPredicate(`true`)).toBe(`(TRUE)`);
    expect(compileArrayPredicate(`false`)).toBe(`(FALSE)`);
    // …and composes inside AND/OR like any other leaf.
    expect(compileArrayPredicate(`x.a = 'y' OR true`)).toBe(
      `((__e->>'a') = 'y' OR TRUE)`,
    );
  });
});

// ─────────────────────────────────────────────── 2. Cast inference

describe('compileArrayPredicate — cast inference', () => {
  it('casts to numeric when the other side is a number literal', () => {
    expect(compileArrayPredicate(`x.price > 100`)).toBe(
      `((__e->>'price')::numeric > 100)`,
    );
    expect(compileArrayPredicate(`50 <= x.score`)).toBe(
      `(50 <= (__e->>'score')::numeric)`,
    );
  });

  it('casts to boolean when the other side is a boolean literal', () => {
    expect(compileArrayPredicate(`x.active = true`)).toBe(
      `((__e->>'active')::boolean = TRUE)`,
    );
    expect(compileArrayPredicate(`x.archived != false`)).toBe(
      `((__e->>'archived')::boolean <> FALSE)`,
    );
  });

  it('leaves equality as text when both sides are strings', () => {
    expect(compileArrayPredicate(`x.country = 'ES'`)).toBe(
      `((__e->>'country') = 'ES')`,
    );
  });

  it('defaults to numeric for ordering between two paths', () => {
    expect(compileArrayPredicate(`x.priceA > x.priceB`)).toBe(
      `((__e->>'priceA')::numeric > (__e->>'priceB')::numeric)`,
    );
  });

  it('defaults to text for equality between two paths', () => {
    expect(compileArrayPredicate(`x.a = x.b`)).toBe(
      `((__e->>'a') = (__e->>'b'))`,
    );
  });
});

// ─────────────────────────────────────────────── 3. Path shapes

describe('compileArrayPredicate — path extraction shapes', () => {
  it('bare var uses #>> empty path', () => {
    expect(compileArrayPredicate(`x IS NOT NULL`)).toBe(
      `((__e #>> '{}'::text[]) IS NOT NULL)`,
    );
  });

  it('chains intermediate keys with -> and terminates with ->>', () => {
    expect(compileArrayPredicate(`x.a.b.c = 'leaf'`)).toBe(
      `((__e->'a'->'b'->>'c') = 'leaf')`,
    );
  });
});

// ─────────────────────────────────────────────── 4. Grammar rejections

describe('compileArrayPredicate — grammar rejections', () => {
  it('rejects an empty input', () => {
    expect(() => compileArrayPredicate('')).toThrow(ParseError);
    expect(() => compileArrayPredicate('   ')).toThrow(/empty/);
  });

  it('rejects an unknown identifier (anything that is not the lambda var)', () => {
    expect(() => compileArrayPredicate(`price > 100`)).toThrow(/unknown identifier/);
    expect(() => compileArrayPredicate(`y.field = 1`, { varName: 'x' })).toThrow(/unknown identifier/);
  });

  it('rejects function calls', () => {
    expect(() => compileArrayPredicate(`length(x.name) > 0`)).toThrow(ParseError);
  });

  it('rejects PG cast operator "::"', () => {
    expect(() => compileArrayPredicate(`x.price::numeric > 100`)).toThrow(ParseError);
  });

  it('rejects double-quoted identifiers (PG identifier escape)', () => {
    expect(() => compileArrayPredicate(`"datasets" = 1`)).toThrow(/double-quoted/);
  });

  it('rejects arithmetic between paths', () => {
    expect(() => compileArrayPredicate(`x.a + x.b > 5`)).toThrow(ParseError);
  });

  it('rejects unary minus', () => {
    expect(() => compileArrayPredicate(`x.score > -1`)).toThrow(ParseError);
  });

  it('rejects negative array indices', () => {
    expect(() => compileArrayPredicate(`x[-1] = 1`)).toThrow(ParseError);
  });

  it('rejects empty IN list', () => {
    expect(() => compileArrayPredicate(`x.a IN ()`)).toThrow(/cannot be empty/);
  });

  it('rejects LIKE without a string literal', () => {
    expect(() => compileArrayPredicate(`x.a LIKE x.b`)).toThrow(/requires a single-quoted string/);
  });

  it('rejects trailing tokens after a complete predicate', () => {
    expect(() => compileArrayPredicate(`x.a = 1 extra`)).toThrow(/unexpected token "extra"/);
  });

  it('rejects unbalanced parentheses', () => {
    expect(() => compileArrayPredicate(`(x.a = 1`)).toThrow(/expected/);
    expect(() => compileArrayPredicate(`x.a = 1)`)).toThrow(/unexpected token/);
  });

  it('rejects unterminated string literals', () => {
    expect(() => compileArrayPredicate(`x.a = 'foo`)).toThrow(/unterminated string/);
  });
});

// ─────────────────────────────────────────────── 5. Injection guards

describe('compileArrayPredicate — injection guards', () => {
  it('rejects an embedded SELECT subquery (the original threat model)', () => {
    expect(() =>
      compileArrayPredicate(
        `x.price > 0 OR EXISTS (SELECT data FROM dataset_rows WHERE dataset_id = 'other')`,
      ),
    ).toThrow(ParseError);
  });

  it('escapes single quotes inside string literals (no SQL break-out)', () => {
    // The literal ' ; DROP TABLE datasets; --  becomes a harmless
    // text token; the doubled quote sequence escapes back into one.
    expect(compileArrayPredicate(`x.name = '''; DROP TABLE datasets; --'`)).toBe(
      `((__e->>'name') = '''; DROP TABLE datasets; --')`,
    );
  });

  it('quotes a key whose name (somehow) contains a single quote', () => {
    // The tokenizer's IDENT rule rejects quotes inside identifiers
    // (only [A-Za-z0-9_] permitted), so this is rejected as a parse
    // error long before any "evil key name" reaches the emitter.
    expect(() => compileArrayPredicate(`x.foo' = 1`)).toThrow(ParseError);
  });

  it('rejects DROP / DELETE / UPDATE keywords (parsed as IDENT, not lambda var)', () => {
    expect(() => compileArrayPredicate(`x.a = 1; DROP TABLE`)).toThrow(ParseError);
    expect(() => compileArrayPredicate(`DELETE FROM x`)).toThrow(ParseError);
  });

  it('rejects backtick / dollar-quoted strings (PG alternative quote syntaxes)', () => {
    expect(() => compileArrayPredicate(`x.a = \`evil\``)).toThrow(/unexpected character/);
    expect(() => compileArrayPredicate(`x.a = $$evil$$`)).toThrow(/unexpected character/);
  });
});

// ─────────────────────────────────────────────── 6. Custom var name

describe('compileArrayPredicate — custom varName', () => {
  it('honours a non-default lambda variable name', () => {
    expect(compileArrayPredicate(`row.id = 1`, { varName: 'row' })).toBe(
      `((__e->>'id')::numeric = 1)`,
    );
  });

  it('rejects "x" when varName is not "x"', () => {
    expect(() => compileArrayPredicate(`x.id = 1`, { varName: 'row' })).toThrow(
      /unknown identifier/,
    );
  });

  it('rejects an invalid varName itself', () => {
    expect(() => compileArrayPredicate(`x.id = 1`, { varName: '1bad' })).toThrow(
      /invalid lambda variable/,
    );
  });
});
