// lib/pipelines/compilers/arrayPredicate/index.ts
// ═══════════════════════════════════════════════════════════════════
// Public entry for the safe array lambda predicate compiler.
//
// Replaces `rewriteArrayPredicate` from the legacy `arrayLambda.ts`.
// One call: parse the user expression into a typed AST, then emit
// SQL that quotes every leaf via `quoteIdent`/`quoteLiteral`. The
// parser rejects anything outside the restricted grammar — subqueries,
// function calls, casts, arithmetic between paths, unknown identifiers
// — with a structured ParseError pointing at the offending column.
//
// Drop-in for the three structured.ts widgets (Array filter,
// All array elements satisfy, Any array element satisfies) and the
// `ARRAY_LAMBDA_ELEMENT_ALIAS` constant is re-exported so the
// surrounding SQL framing keeps working unchanged.
// ═══════════════════════════════════════════════════════════════════

import { parsePredicate, type ParseOptions } from './parser';
import { emitPredicate, ARRAY_LAMBDA_ELEMENT_ALIAS } from './emitter';

export { ARRAY_LAMBDA_ELEMENT_ALIAS };
export { ParseError } from './parser';
export type { Predicate, Operand, Literal, PathSegment, BinOp } from './parser';

/** Compile a user-typed array lambda predicate into SQL that lives
 *  inside `WHERE …` of a `jsonb_array_elements(col) AS __e` body.
 *  Throws ParseError on any grammar violation — callers should let
 *  it bubble (it carries a column pointer for the UI to highlight). */
export function compileArrayPredicate(
  expression: string,
  opts: ParseOptions = {},
): string {
  const ast = parsePredicate(expression, opts);
  return emitPredicate(ast);
}
