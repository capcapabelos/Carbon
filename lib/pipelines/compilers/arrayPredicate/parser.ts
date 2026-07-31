// lib/pipelines/compilers/arrayPredicate/parser.ts
// ═══════════════════════════════════════════════════════════════════
// Restricted-grammar parser for JSONB array lambda predicates.
//
// Replaces the legacy token-aware rewriter in `arrayLambda.ts`. That
// rewriter passed unknown tokens verbatim into the WHERE clause,
// which let an adversary smuggle subqueries / function calls / casts
// through (p.ej. `x.price > 0 OR EXISTS (SELECT … FROM <otra tabla> …)`).
// The pipeline runtime executes under a service-role pool that
// bypasses RLS, so the rewriter's permissiveness was a cross-workspace
// exfiltration vector.
//
// This parser ONLY accepts a small, well-typed grammar. Anything
// outside it — function calls, casts, subqueries, arithmetic between
// paths, identifiers other than the lambda variable — produces a
// structured ParseError pointing at the offending column. The emitter
// (`./emitter.ts`) walks the AST and SQL-izes every leaf through
// quoteIdent / quoteLiteral; no user token reaches the SQL surface
// unwashed.
//
// Grammar (intersection of "Foundry-style array predicates" and "the
// subset that's safe to lift into SQL"):
//
//   predicate  := orExpr
//   orExpr     := andExpr ( 'OR'  andExpr )*
//   andExpr    := notExpr ( 'AND' notExpr )*
//   notExpr    := 'NOT'? primary
//   primary    := comparison | '(' predicate ')'
//   comparison := operand binOp operand
//               | operand 'IS' 'NOT'? 'NULL'
//               | operand 'NOT'? 'IN'  '(' literalList ')'
//               | operand 'NOT'? 'LIKE' stringLit
//   operand    := varPath | literal
//   varPath    := IDENT ( '.' IDENT | '[' int ']' )*   -- IDENT == varName
//   literal    := number | stringLit | boolean | 'NULL'
//   binOp      := '=' | '!=' | '<>' | '<' | '>' | '<=' | '>='
//
// Case-insensitivity: keywords (AND OR NOT IS NULL IN LIKE TRUE FALSE)
// match case-insensitively. Identifiers (the lambda variable) match
// case-sensitively — same convention the SQL JSONB extraction layer
// uses for keys.
// ═══════════════════════════════════════════════════════════════════

// ─────────────────────────────────────────────────────── AST types

export type BinOp = '=' | '!=' | '<' | '>' | '<=' | '>=';

/** Single segment of a JSONB path off the lambda variable.
 *  `x.field` → { kind: 'key', name: 'field' }
 *  `x[0]`    → { kind: 'index', idx: 0 } */
export type PathSegment =
  | { kind: 'key';   name: string }
  | { kind: 'index'; idx: number };

export type Literal =
  | { kind: 'number';  value: number }
  | { kind: 'string';  value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'null' };

export type Operand =
  | { kind: 'path';    segments: PathSegment[] }
  | { kind: 'literal'; literal: Literal };

export type Predicate =
  | { kind: 'and';     left: Predicate;  right: Predicate }
  | { kind: 'or';      left: Predicate;  right: Predicate }
  | { kind: 'not';     inner: Predicate }
  | { kind: 'compare'; op: BinOp;        left: Operand;   right: Operand }
  | { kind: 'bool';    value: boolean }
  | { kind: 'isNull';  operand: Operand; negated: boolean }
  | { kind: 'in';      operand: Operand; values: Literal[]; negated: boolean }
  | { kind: 'like';    operand: Operand; pattern: string;   negated: boolean };

// ─────────────────────────────────────────────────────── Error

export class ParseError extends Error {
  readonly column: number;
  constructor(message: string, column: number) {
    super(`Array predicate: ${message} (column ${column + 1}).`);
    this.column = column;
  }
}

// ─────────────────────────────────────────────────────── Tokeniser

type TokenKind =
  | 'IDENT'  | 'NUMBER' | 'STRING'
  | 'OP'     | 'DOT'    | 'COMMA'
  | 'LBRACK' | 'RBRACK' | 'LPAREN' | 'RPAREN'
  | 'KEYWORD'
  | 'EOF';

interface Token {
  kind: TokenKind;
  /** Raw matched text — used for identifiers / numbers / strings. */
  text: string;
  /** Normalised value: for KEYWORD, upper-cased; for STRING, unescaped
   *  payload (the surrounding quotes are stripped); for NUMBER, the
   *  parsed JS number. Other kinds reuse `text`. */
  value: string | number;
  /** 0-based column of the first character — surfaced in ParseError. */
  col: number;
}

const KEYWORDS = new Set([
  'AND', 'OR', 'NOT', 'IS', 'NULL', 'IN', 'LIKE', 'TRUE', 'FALSE',
]);

function tokenise(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const c = input[i];

    // Whitespace
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { i++; continue; }

    const start = i;

    // Multi-char operators FIRST (>=, <=, !=, <>)
    if (c === '>' && input[i + 1] === '=') { tokens.push({ kind: 'OP', text: '>=', value: '>=', col: start }); i += 2; continue; }
    if (c === '<' && input[i + 1] === '=') { tokens.push({ kind: 'OP', text: '<=', value: '<=', col: start }); i += 2; continue; }
    if (c === '!' && input[i + 1] === '=') { tokens.push({ kind: 'OP', text: '!=', value: '!=', col: start }); i += 2; continue; }
    if (c === '<' && input[i + 1] === '>') { tokens.push({ kind: 'OP', text: '<>', value: '<>', col: start }); i += 2; continue; }

    // Single-char operators
    if (c === '=' || c === '<' || c === '>') {
      tokens.push({ kind: 'OP', text: c, value: c, col: start }); i++; continue;
    }

    // Punctuation
    if (c === '.') { tokens.push({ kind: 'DOT',    text: '.', value: '.', col: start }); i++; continue; }
    if (c === ',') { tokens.push({ kind: 'COMMA',  text: ',', value: ',', col: start }); i++; continue; }
    if (c === '[') { tokens.push({ kind: 'LBRACK', text: '[', value: '[', col: start }); i++; continue; }
    if (c === ']') { tokens.push({ kind: 'RBRACK', text: ']', value: ']', col: start }); i++; continue; }
    if (c === '(') { tokens.push({ kind: 'LPAREN', text: '(', value: '(', col: start }); i++; continue; }
    if (c === ')') { tokens.push({ kind: 'RPAREN', text: ')', value: ')', col: start }); i++; continue; }

    // String literal — single-quoted, '' escapes a literal single quote
    if (c === "'") {
      i++;
      let buf = '';
      while (i < n) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") { buf += "'"; i += 2; continue; }
          i++; // closing quote
          tokens.push({ kind: 'STRING', text: input.slice(start, i), value: buf, col: start });
          break;
        }
        buf += input[i];
        i++;
      }
      if (tokens[tokens.length - 1]?.col !== start) {
        // Hit EOF mid-string → never pushed a token
        throw new ParseError('unterminated string literal', start);
      }
      continue;
    }

    // Double-quoted strings — explicitly rejected. PG uses them for
    // identifiers; we don't want a user smuggling a column reference
    // through a string-looking token.
    if (c === '"') {
      throw new ParseError('double-quoted tokens are not supported (use single quotes for strings)', start);
    }

    // Number — integer or decimal. No exponents, no sign (unary
    // minus is rejected — the grammar is positive literals only;
    // negatives can be expressed as `0 - x` if absolutely needed,
    // but we don't accept unary minus to keep the parser minimal).
    if (c >= '0' && c <= '9') {
      let j = i;
      while (j < n && input[j] >= '0' && input[j] <= '9') j++;
      if (input[j] === '.') {
        j++;
        while (j < n && input[j] >= '0' && input[j] <= '9') j++;
      }
      const raw = input.slice(i, j);
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        throw new ParseError(`invalid number "${raw}"`, start);
      }
      tokens.push({ kind: 'NUMBER', text: raw, value, col: start });
      i = j;
      continue;
    }

    // Identifier OR keyword
    if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_') {
      let j = i + 1;
      while (j < n) {
        const ch = input[j];
        if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
            (ch >= '0' && ch <= '9') || ch === '_') { j++; }
        else break;
      }
      const raw = input.slice(i, j);
      const upper = raw.toUpperCase();
      if (KEYWORDS.has(upper)) {
        tokens.push({ kind: 'KEYWORD', text: raw, value: upper, col: start });
      } else {
        tokens.push({ kind: 'IDENT', text: raw, value: raw, col: start });
      }
      i = j;
      continue;
    }

    throw new ParseError(`unexpected character "${c}"`, start);
  }

  tokens.push({ kind: 'EOF', text: '', value: '', col: input.length });
  return tokens;
}

// ─────────────────────────────────────────────────────── Parser

export interface ParseOptions {
  /** Element variable identifier the user references (default 'x'). */
  varName?: string;
}

/** Parse a user-typed array lambda predicate into a typed AST.
 *  Throws ParseError with a column pointer on any deviation from the
 *  grammar (subqueries, function calls, casts, arithmetic, unknown
 *  identifiers, …). The emitter never sees an unsanitised string. */
export function parsePredicate(
  source: string,
  opts: ParseOptions = {},
): Predicate {
  const varName = opts.varName ?? 'x';
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(varName)) {
    throw new ParseError(`invalid lambda variable name "${varName}"`, 0);
  }
  const trimmed = source.trim();
  if (trimmed.length === 0) {
    throw new ParseError('predicate is empty', 0);
  }

  const tokens = tokenise(source);
  let pos = 0;

  // ── token helpers
  const peek    = (): Token => tokens[pos];
  const consume = (): Token => tokens[pos++];
  const matchKw = (kw: string): boolean => peek().kind === 'KEYWORD' && peek().value === kw;
  const matchOp = (op: string): boolean => peek().kind === 'OP'      && peek().value === op;
  const expect  = (kind: TokenKind, want?: string): Token => {
    const t = peek();
    if (t.kind !== kind || (want != null && t.value !== want)) {
      const wantStr = want != null ? `"${want}"` : kind;
      const gotStr  = t.kind === 'EOF' ? 'end of input' : `"${t.text}"`;
      throw new ParseError(`expected ${wantStr} but got ${gotStr}`, t.col);
    }
    return consume();
  };

  // ── grammar productions
  function parseOr(): Predicate {
    let left = parseAnd();
    while (matchKw('OR')) {
      consume();
      const right = parseAnd();
      left = { kind: 'or', left, right };
    }
    return left;
  }

  function parseAnd(): Predicate {
    let left = parseNot();
    while (matchKw('AND')) {
      consume();
      const right = parseNot();
      left = { kind: 'and', left, right };
    }
    return left;
  }

  function parseNot(): Predicate {
    // Sneaky: 'NOT' here is the prefix unary; the postfix 'NOT IN' /
    // 'NOT LIKE' is consumed inside `parseComparison`. We disambiguate
    // by lookahead: a prefix NOT is followed by a primary (a paren or
    // an operand-starting token), not by another NOT followed by IN.
    if (matchKw('NOT')) {
      consume();
      const inner = parseNot(); // right-associative so `NOT NOT p` works
      return { kind: 'not', inner };
    }
    return parsePrimary();
  }

  function parsePrimary(): Predicate {
    if (matchOp('(') || peek().kind === 'LPAREN') {
      expect('LPAREN');
      const inner = parseOr();
      expect('RPAREN');
      return inner;
    }
    return parseComparison();
  }

  function parseOperand(): Operand {
    const t = peek();
    // varPath
    if (t.kind === 'IDENT') {
      if (t.value !== varName) {
        throw new ParseError(
          `unknown identifier "${t.text}" — only the lambda variable "${varName}" is allowed`,
          t.col,
        );
      }
      consume();
      const segments: PathSegment[] = [];
      while (peek().kind === 'DOT' || peek().kind === 'LBRACK') {
        if (peek().kind === 'DOT') {
          consume();
          const id = expect('IDENT');
          segments.push({ kind: 'key', name: String(id.value) });
        } else {
          consume(); // [
          const idxTok = expect('NUMBER');
          const idx = Number(idxTok.value);
          if (!Number.isInteger(idx) || idx < 0) {
            throw new ParseError(`array index must be a non-negative integer, got ${idxTok.text}`, idxTok.col);
          }
          segments.push({ kind: 'index', idx });
          expect('RBRACK');
        }
      }
      return { kind: 'path', segments };
    }
    // literal
    return { kind: 'literal', literal: parseLiteral() };
  }

  function parseLiteral(): Literal {
    const t = peek();
    if (t.kind === 'NUMBER') {
      consume();
      return { kind: 'number', value: Number(t.value) };
    }
    if (t.kind === 'STRING') {
      consume();
      return { kind: 'string', value: String(t.value) };
    }
    if (t.kind === 'KEYWORD' && (t.value === 'TRUE' || t.value === 'FALSE')) {
      consume();
      return { kind: 'boolean', value: t.value === 'TRUE' };
    }
    if (matchKw('NULL')) {
      consume();
      return { kind: 'null' };
    }
    throw new ParseError(`expected a literal but got "${t.text || 'end of input'}"`, t.col);
  }

  function parseComparison(): Predicate {
    const left = parseOperand();
    const t = peek();

    // operand IS [NOT] NULL
    if (t.kind === 'KEYWORD' && t.value === 'IS') {
      consume();
      let negated = false;
      if (matchKw('NOT')) { consume(); negated = true; }
      expect('KEYWORD', 'NULL');
      return { kind: 'isNull', operand: left, negated };
    }

    // operand NOT IN(…) / NOT LIKE 'x'
    if (t.kind === 'KEYWORD' && t.value === 'NOT') {
      consume();
      if (matchKw('IN'))   return parseInTail(left, true);
      if (matchKw('LIKE')) return parseLikeTail(left, true);
      throw new ParseError(
        `"NOT" after an operand must be followed by IN or LIKE`,
        t.col,
      );
    }

    // operand IN(…) / LIKE 'x'
    if (t.kind === 'KEYWORD' && t.value === 'IN')   return parseInTail(left, false);
    if (t.kind === 'KEYWORD' && t.value === 'LIKE') return parseLikeTail(left, false);

    // binary comparison
    if (t.kind === 'OP') {
      consume();
      const op: BinOp = t.value === '<>' ? '!=' : (t.value as BinOp);
      if (!(op === '=' || op === '!=' || op === '<' || op === '>' || op === '<=' || op === '>=')) {
        throw new ParseError(`unsupported operator "${t.text}"`, t.col);
      }
      const right = parseOperand();
      return { kind: 'compare', op, left, right };
    }

    // Bare boolean literal as a standalone predicate (`true` / `false`)
    // — "keep all" / "keep none". Anything else with no operator is an
    // error (a bare path or string isn't a predicate on its own).
    if (left.kind === 'literal' && left.literal.kind === 'boolean') {
      return { kind: 'bool', value: left.literal.value };
    }

    throw new ParseError(
      `expected a comparison operator but got "${t.text || 'end of input'}"`,
      t.col,
    );
  }

  function parseInTail(operand: Operand, negated: boolean): Predicate {
    expect('KEYWORD', 'IN');
    expect('LPAREN');
    const values: Literal[] = [];
    if (peek().kind !== 'RPAREN') {
      values.push(parseLiteral());
      while (peek().kind === 'COMMA') {
        consume();
        values.push(parseLiteral());
      }
    }
    expect('RPAREN');
    if (values.length === 0) {
      throw new ParseError(`${negated ? 'NOT IN' : 'IN'} list cannot be empty`, peek().col);
    }
    return { kind: 'in', operand, values, negated };
  }

  function parseLikeTail(operand: Operand, negated: boolean): Predicate {
    expect('KEYWORD', 'LIKE');
    const t = peek();
    if (t.kind !== 'STRING') {
      throw new ParseError(`${negated ? 'NOT LIKE' : 'LIKE'} requires a single-quoted string pattern`, t.col);
    }
    consume();
    return { kind: 'like', operand, pattern: String(t.value), negated };
  }

  const tree = parseOr();
  const tail = peek();
  if (tail.kind !== 'EOF') {
    throw new ParseError(
      `unexpected token "${tail.text}" after a complete predicate`,
      tail.col,
    );
  }
  return tree;
}
