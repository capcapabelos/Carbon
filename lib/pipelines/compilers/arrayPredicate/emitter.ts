// lib/pipelines/compilers/arrayPredicate/emitter.ts
// ═══════════════════════════════════════════════════════════════════
// AST → SQL emitter for array lambda predicates. Pairs with `parser.ts`.
//
// Every leaf (literal, identifier path) goes through one of:
//   - `quoteLiteral` for string values + LIKE patterns
//   - `Number()`     coercion for numeric / index literals
//   - JSONB path operators (`->`, `->>`, `#>>`) for paths
// — never raw concatenation. The parser already rejected anything
// outside the grammar, so the emitter only has to traverse a typed
// tree and quote leaves correctly.
//
// JSONB extraction convention (centralised here so the parser doesn't
// have to know):
//
//   • Empty path     (bare `x`)  → `(__e #>> '{}')`        text
//   • Non-empty path             → `(__e -> k1 -> k2 ->> kN)`  text
//     (`->` for intermediates, `->>` on the last segment so the
//      result is SQL text — same propagation rules for NULL the rest
//      of the compiler relies on).
//
// Cast inference for binary comparisons & IN-lists:
//   • If the OTHER side is a numeric literal  → cast path to ::numeric
//   • If the OTHER side is a boolean literal  → cast path to ::boolean
//   • Otherwise (string literal, NULL, another path) → leave as text
// LIKE always operates on text; IS NULL always uses text (so jsonb
// `'null'` and missing-key both surface as SQL NULL).
// ═══════════════════════════════════════════════════════════════════

import { quoteLiteral } from '../_helpers';
import type {
  BinOp,
  Literal,
  Operand,
  PathSegment,
  Predicate,
} from './parser';

/** Element variable Postgres binds inside the lambda. Mirrors the
 *  constant the legacy `arrayLambda.ts` used so the surrounding SQL
 *  (in structured.ts) doesn't need any change. */
export const ARRAY_LAMBDA_ELEMENT_ALIAS = '__e';

/** Emit SQL for a parsed predicate. Minimal-paren style: leaf
 *  predicates (compare / IS NULL / IN / LIKE) emit BARE and are
 *  parenthesised once by their context — the top level here, a NOT, or
 *  an AND/OR group — so nested booleans read unambiguously without
 *  redundant wrapping. The result lives inside `WHERE …`. */
export function emitPredicate(p: Predicate): string {
  // A standalone leaf gets one wrap; AND/OR/NOT already self-parenthesise.
  return isLeaf(p) ? `(${emit(p)})` : emit(p);
}

// ─────────────────────────────────────────────── Internal recursive emit

function isLeaf(p: Predicate): boolean {
  return p.kind === 'compare' || p.kind === 'isNull' || p.kind === 'in'
    || p.kind === 'like' || p.kind === 'bool';
}

/** A child of NOT (or any context that needs its operand grouped): wrap
 *  a leaf in parens; a boolean predicate already parenthesises itself. */
function emitChild(p: Predicate): string {
  return isLeaf(p) ? `(${emit(p)})` : emit(p);
}

function emit(p: Predicate): string {
  switch (p.kind) {
    case 'and':
      // Parenthesise the binary group so `a OR b AND c` (parser made
      // into `a OR (b AND c)`) emits unambiguously.
      return `(${emit(p.left)} AND ${emit(p.right)})`;
    case 'or':
      return `(${emit(p.left)} OR ${emit(p.right)})`;
    case 'not':
      return `(NOT ${emitChild(p.inner)})`;
    case 'compare':
      return emitCompare(p.op, p.left, p.right);
    case 'bool':
      return p.value ? 'TRUE' : 'FALSE';
    case 'isNull':
      return `${emitOperandText(p.operand)} IS ${p.negated ? 'NOT ' : ''}NULL`;
    case 'in':
      return emitIn(p.operand, p.values, p.negated);
    case 'like':
      return `${emitOperandText(p.operand)} ${p.negated ? 'NOT ' : ''}LIKE ${quoteLiteral(p.pattern)}`;
  }
}

// ─────────────────────────────────────────────── Compare / IN

function emitCompare(op: BinOp, left: Operand, right: Operand): string {
  // The cast we apply to a PATH operand depends on what we're
  // comparing it AGAINST. If the other side is a numeric literal,
  // cast to numeric; if boolean, cast to boolean; otherwise leave
  // as text. When both sides are paths (rare but valid: `x.a > x.b`)
  // we fall back to numeric for ordering ops and text for equality.
  const sqlOp = op === '<' || op === '>' || op === '<=' || op === '>=' || op === '=' || op === '!='
    ? op : op;
  const op2 = sqlOp === '!=' ? '<>' : sqlOp; // emit '<>' for portability

  const cast = inferComparisonCast(op, left, right);
  // Bare — the caller (emitPredicate / NOT / AND-OR group) supplies the
  // surrounding parens.
  return `${emitOperand(left, cast)} ${op2} ${emitOperand(right, cast)}`;
}

function emitIn(operand: Operand, values: Literal[], negated: boolean): string {
  // IN cast inference: if all literals are numeric → numeric;
  // if all booleans → boolean; else text.
  let cast: CastKind = 'text';
  if (values.every((v) => v.kind === 'number')) cast = 'numeric';
  else if (values.every((v) => v.kind === 'boolean')) cast = 'boolean';

  const left  = emitOperand(operand, cast);
  const items = values.map((v) => emitLiteralFor(v, cast)).join(', ');
  // Bare — wrapped once by the caller (see emitPredicate).
  return `${left} ${negated ? 'NOT IN' : 'IN'} (${items})`;
}

// ─────────────────────────────────────────────── Operands

type CastKind = 'text' | 'numeric' | 'boolean';

function inferComparisonCast(op: BinOp, left: Operand, right: Operand): CastKind {
  // If exactly one side is a literal, the literal dictates the type.
  const leftLit  = left.kind  === 'literal' ? left.literal  : null;
  const rightLit = right.kind === 'literal' ? right.literal : null;
  const lit = leftLit ?? rightLit;

  if (lit) {
    if (lit.kind === 'number')  return 'numeric';
    if (lit.kind === 'boolean') return 'boolean';
    // string / null literal → text comparison
    return 'text';
  }

  // Both sides are paths. Pick numeric for ordering operators, text
  // for equality / inequality (most common case for "match this key").
  if (op === '<' || op === '>' || op === '<=' || op === '>=') return 'numeric';
  return 'text';
}

/** Emit an operand with the requested cast. For paths, this changes
 *  the JSONB extraction's outer cast; for literals, it picks the SQL
 *  literal form (typed). */
function emitOperand(operand: Operand, cast: CastKind): string {
  if (operand.kind === 'literal') {
    return emitLiteralFor(operand.literal, cast);
  }
  return emitPathWithCast(operand.segments, cast);
}

/** Same as emitOperand but forces text — used by IS NULL / LIKE which
 *  always evaluate against the text projection. */
function emitOperandText(operand: Operand): string {
  if (operand.kind === 'literal') return emitLiteralFor(operand.literal, 'text');
  return emitPathWithCast(operand.segments, 'text');
}

// ─────────────────────────────────────────────── Path → JSONB extraction

function emitPathWithCast(segments: PathSegment[], cast: CastKind): string {
  // `emitPathText` already parenthesises the extraction, so the cast
  // attaches directly — no extra wrap (which produced `((…))::numeric`).
  const textExtraction = emitPathText(segments);
  if (cast === 'numeric') return `${textExtraction}::numeric`;
  if (cast === 'boolean') return `${textExtraction}::boolean`;
  return textExtraction;
}

function emitPathText(segments: PathSegment[]): string {
  if (segments.length === 0) {
    // Bare `x` — extract the whole element as text. `#>> '{}'` with an
    // empty text array returns the original jsonb cast to text in the
    // textual sense (string → unquoted, null → SQL NULL, etc.).
    return `(${ARRAY_LAMBDA_ELEMENT_ALIAS} #>> '{}'::text[])`;
  }
  // Build: __e -> seg1 -> seg2 ->> segN
  // Intermediate steps use `->` (jsonb), terminal uses `->>` (text).
  let out = ARRAY_LAMBDA_ELEMENT_ALIAS;
  for (let i = 0; i < segments.length; i++) {
    const isLast = i === segments.length - 1;
    const op = isLast ? '->>' : '->';
    out += `${op}${emitSegmentOperand(segments[i])}`;
  }
  return `(${out})`;
}

function emitSegmentOperand(seg: PathSegment): string {
  if (seg.kind === 'key') {
    // Key is parsed as IDENT → already validated as [A-Za-z_][A-Za-z0-9_]*.
    // We still quote it via quoteLiteral as a defense-in-depth single
    // source of escaping for SQL string literals.
    return quoteLiteral(seg.name);
  }
  // Numeric index — `seg.idx` was validated as a non-negative integer
  // at parse time. Numbers can't introduce injection vectors.
  return String(seg.idx);
}

// ─────────────────────────────────────────────── Literal SQL forms

function emitLiteralFor(lit: Literal, cast: CastKind): string {
  switch (lit.kind) {
    case 'null':
      // NULL has no type; PG figures it out from context.
      return 'NULL';

    case 'boolean':
      return lit.value ? 'TRUE' : 'FALSE';

    case 'number':
      // Numbers don't need quoting; we trust JS Number serialisation
      // since the parser already accepted only digits + one dot.
      return String(lit.value);

    case 'string':
      // Strings are always quoted. If the target cast is non-text,
      // the literal is wrapped in the cast — PG will reject at runtime
      // if the string isn't coercible, which is the right error.
      if (cast === 'numeric') return `${quoteLiteral(lit.value)}::numeric`;
      if (cast === 'boolean') return `${quoteLiteral(lit.value)}::boolean`;
      return quoteLiteral(lit.value);
  }
}
