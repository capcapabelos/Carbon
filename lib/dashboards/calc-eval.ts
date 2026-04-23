// lib/dashboards/calc-eval.ts
/**
 * Calculated-field expression evaluator (3.F).
 *
 * Tiny recursive-descent parser + evaluator. No dependencies. Designed for
 * per-row evaluation of dashboard derived columns:
 *
 *   "(revenue - cost) / revenue * 100"
 *   "qty * unit_price"
 *
 * Grammar:
 *   Expr   = Term  (('+' | '-') Term)*
 *   Term   = Unary (('*' | '/' | '%') Unary)*
 *   Unary  = ('-' | '+') Unary | Primary
 *   Primary = NUMBER | IDENTIFIER | '(' Expr ')'
 *
 * NULL semantics:
 *   - Missing field, undefined value, or non-numeric value → null
 *   - NULL propagates through all arithmetic
 *   - Division by zero → null
 *   - Modulo by zero → null
 *
 * The parser throws ExprParseError on syntactic errors. Callers should
 * catch and surface the message to the user (the field editor validates
 * before save). The evaluator never throws — bad data yields null.
 *
 * Identifiers reference column names from the dataset row. Identifiers are
 * case-sensitive and must match the column name exactly. Reserved keywords:
 * none for now (functions are deferred to Fase 4 — server-side mode).
 */

// ============================================================================
// PUBLIC API
// ============================================================================

export class ExprParseError extends Error {
  readonly position: number;
  constructor(message: string, position: number) {
    super(message);
    this.name = 'ExprParseError';
    this.position = position;
  }
}

export type ExprNode =
  | { kind: 'num'; value: number }
  | { kind: 'ident'; name: string }
  | { kind: 'unary'; op: '+' | '-'; child: ExprNode }
  | { kind: 'binop'; op: '+' | '-' | '*' | '/' | '%'; left: ExprNode; right: ExprNode };

export interface CompiledExpression {
  ast: ExprNode;
  /** Identifiers (column names) referenced in the expression. */
  identifiers: string[];
  /** Evaluate against a row. Returns null on missing/invalid data. */
  evaluate(row: Record<string, any>): number | null;
}

/**
 * Parse and compile an expression. Throws ExprParseError on syntactic
 * errors so the editor can surface a precise message + caret position.
 */
export function compileExpression(source: string): CompiledExpression {
  const tokens = tokenize(source);
  const parser = new Parser(tokens, source);
  const ast = parser.parseExpression();
  parser.expectEof();
  const identifiers = collectIdentifiers(ast);
  return {
    ast,
    identifiers,
    evaluate: (row) => evaluateNode(ast, row),
  };
}

/**
 * Validate without compiling. Returns null on success, error message on
 * failure. Useful for inline form validation.
 */
export function validateExpression(source: string): { ok: true } | { ok: false; error: string; position: number } {
  try {
    compileExpression(source);
    return { ok: true };
  } catch (err) {
    if (err instanceof ExprParseError) {
      return { ok: false, error: err.message, position: err.position };
    }
    return { ok: false, error: 'Invalid expression', position: 0 };
  }
}

// ============================================================================
// TOKENIZER
// ============================================================================

type Token =
  | { kind: 'num'; value: number; pos: number }
  | { kind: 'ident'; name: string; pos: number }
  | { kind: 'op'; value: '+' | '-' | '*' | '/' | '%' | '(' | ')'; pos: number }
  | { kind: 'eof'; pos: number };

function tokenize(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // Operators / parens
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%' || ch === '(' || ch === ')') {
      out.push({ kind: 'op', value: ch, pos: i });
      i++;
      continue;
    }

    // Numbers (integer or decimal; no exponent for now)
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < source.length && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      const start = i;
      while (i < source.length && source[i] >= '0' && source[i] <= '9') i++;
      if (source[i] === '.') {
        i++;
        while (i < source.length && source[i] >= '0' && source[i] <= '9') i++;
      }
      const text = source.slice(start, i);
      const value = parseFloat(text);
      if (isNaN(value)) {
        throw new ExprParseError(`Invalid number "${text}"`, start);
      }
      out.push({ kind: 'num', value, pos: start });
      continue;
    }

    // Identifiers — start with letter or underscore, then letters/digits/underscores
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      const start = i;
      while (i < source.length) {
        const c = source[i];
        const isAlpha = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || (c >= '0' && c <= '9');
        if (!isAlpha) break;
        i++;
      }
      out.push({ kind: 'ident', name: source.slice(start, i), pos: start });
      continue;
    }

    throw new ExprParseError(`Unexpected character "${ch}"`, i);
  }
  out.push({ kind: 'eof', pos: source.length });
  return out;
}

// ============================================================================
// PARSER (recursive descent)
// ============================================================================

class Parser {
  private idx = 0;

  constructor(private tokens: Token[], private source: string) {}

  private peek(): Token { return this.tokens[this.idx]; }

  private consume(): Token { return this.tokens[this.idx++]; }

  private match(op: string): boolean {
    const t = this.peek();
    if (t.kind === 'op' && t.value === op) { this.consume(); return true; }
    return false;
  }

  parseExpression(): ExprNode {
    let left = this.parseTerm();
    while (true) {
      const t = this.peek();
      if (t.kind === 'op' && (t.value === '+' || t.value === '-')) {
        this.consume();
        const right = this.parseTerm();
        left = { kind: 'binop', op: t.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseTerm(): ExprNode {
    let left = this.parseUnary();
    while (true) {
      const t = this.peek();
      if (t.kind === 'op' && (t.value === '*' || t.value === '/' || t.value === '%')) {
        this.consume();
        const right = this.parseUnary();
        left = { kind: 'binop', op: t.value, left, right };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): ExprNode {
    const t = this.peek();
    if (t.kind === 'op' && (t.value === '+' || t.value === '-')) {
      this.consume();
      const child = this.parseUnary();
      return { kind: 'unary', op: t.value, child };
    }
    return this.parsePrimary();
  }

  private parsePrimary(): ExprNode {
    const t = this.peek();
    if (t.kind === 'num') {
      this.consume();
      return { kind: 'num', value: t.value };
    }
    if (t.kind === 'ident') {
      this.consume();
      return { kind: 'ident', name: t.name };
    }
    if (t.kind === 'op' && t.value === '(') {
      this.consume();
      const inner = this.parseExpression();
      const close = this.peek();
      if (close.kind !== 'op' || close.value !== ')') {
        throw new ExprParseError(`Expected ")"`, close.pos);
      }
      this.consume();
      return inner;
    }
    if (t.kind === 'eof') {
      throw new ExprParseError('Unexpected end of expression', t.pos);
    }
    throw new ExprParseError(`Unexpected token`, t.pos);
  }

  expectEof(): void {
    const t = this.peek();
    if (t.kind !== 'eof') {
      throw new ExprParseError(`Unexpected trailing input`, t.pos);
    }
  }
}

// ============================================================================
// EVALUATOR
// ============================================================================

function toNumber(v: any): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return isNaN(n) || !isFinite(n) ? null : n;
}

function evaluateNode(node: ExprNode, row: Record<string, any>): number | null {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'ident':
      return toNumber(row[node.name]);
    case 'unary': {
      const inner = evaluateNode(node.child, row);
      if (inner === null) return null;
      return node.op === '-' ? -inner : inner;
    }
    case 'binop': {
      const l = evaluateNode(node.left, row);
      if (l === null) return null;
      const r = evaluateNode(node.right, row);
      if (r === null) return null;
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return r === 0 ? null : l / r;
        case '%': return r === 0 ? null : l % r;
      }
    }
  }
}

// ============================================================================
// HELPERS
// ============================================================================

function collectIdentifiers(node: ExprNode): string[] {
  const seen = new Set<string>();
  const walk = (n: ExprNode) => {
    if (n.kind === 'ident') seen.add(n.name);
    else if (n.kind === 'unary') walk(n.child);
    else if (n.kind === 'binop') { walk(n.left); walk(n.right); }
  };
  walk(node);
  return Array.from(seen);
}

/**
 * Validate a calculated field name. Identifiers must be alphanumeric +
 * underscore, must not start with a digit, and must not collide with
 * existing column names (caller's responsibility for collision check).
 */
export function validateFieldName(name: string): { ok: true } | { ok: false; error: string } {
  if (!name) return { ok: false, error: 'Name is required' };
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    return { ok: false, error: 'Name must start with a letter or underscore and contain only letters, digits, underscores' };
  }
  return { ok: true };
}

// ============================================================================
// AUGMENTATION HELPERS — used by WidgetChart and WidgetConfigPanel
// ============================================================================

interface CalcFieldLike {
  name: string;
  expression: string;
}

/**
 * Compile each calculated field once. Returns a map keyed by field name.
 * Bad expressions are silently skipped (errors are caught upstream by the
 * editor's validate-on-save).
 */
function compileCalcFields(calcFields: CalcFieldLike[] | undefined): Map<string, CompiledExpression> {
  const out = new Map<string, CompiledExpression>();
  if (!calcFields) return out;
  for (const cf of calcFields) {
    if (!cf.name || !cf.expression) continue;
    try {
      out.set(cf.name, compileExpression(cf.expression));
    } catch {
      // Bad expression — skip silently; the editor surfaces the error.
    }
  }
  return out;
}

/**
 * Augment rows in place by adding a column per calculated field. Existing
 * column names are NOT overwritten — calculated fields with colliding names
 * are skipped (defensive: the editor blocks this on save). NULL on bad eval.
 */
export function augmentRowsWithCalcFields(
  rows: Record<string, any>[],
  calcFields: CalcFieldLike[] | undefined,
): Record<string, any>[] {
  if (!calcFields?.length || !rows?.length) return rows;
  const compiled = compileCalcFields(calcFields);
  if (compiled.size === 0) return rows;

  // Don't mutate the caller's rows — useWidgetData hands us references the
  // SWR cache may keep alive.
  return rows.map(row => {
    const out = { ...row };
    for (const [name, expr] of compiled) {
      if (name in row) continue; // collision: don't shadow an existing column
      out[name] = expr.evaluate(row);
    }
    return out;
  });
}
