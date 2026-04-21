// ═══════════════════════════════════════════════════════════════════
// lib/transformations/compiler.ts
//
// Fase 5.3 — Parser + validator + compile-cache de expresiones JSONata.
//
// Responsabilidades
// ─────────────────
// 1. Parsear la expresión (jsonata() throws sync on syntax error).
// 2. Analizar el AST: computeComplexity, extractPaths, extractFunctions.
// 3. Rechazar si complejidad > MAX_COMPLEXITY (defense contra DoS).
// 4. Inferir output type vs SourceSchema (soft warnings en mismatch).
// 5. Cachear la Expression compilada por (scope + expression) — el pipeline
//    re-evalúa por-item sin re-parsear.
//
// Cache
// ─────
// In-memory Map<string, CompiledExpression>. Cleared en `invalidateCompilerCache()`
// (útil en tests). En un worker long-lived, la cache crece con el número
// de expresiones distintas — aceptable ya que cada action_type version
// tiene O(10) expressions máx.
//
// Contract
// ────────
// compile(input) → CompileResult:
//   · status='valid' → incluye `_compiled` (runtime artifact).
//   · status='broken' → incluye `error` humano-legible.
//   · Nunca throws — todos los errores son valores de retorno.
// ═══════════════════════════════════════════════════════════════════

import jsonata from 'jsonata';
import type {
  CompileInput,
  CompileResult,
  CompiledExpression,
} from './types';
import {
  computeComplexity,
  extractFunctions,
  extractPaths,
  inferType,
} from './type-inference';

/** Cap defensivo. ~500 nodos ≈ expresiones muy complejas pero legítimas. */
export const MAX_COMPLEXITY = 500;

const cache = new Map<string, CompiledExpression>();

// ── Public API ─────────────────────────────────────────────────────

export function compile(input: CompileInput): CompileResult {
  const { expression, scope, sourceSchema } = input;
  const trimmed = (expression ?? '').trim();

  // Early: empty expression → broken.
  if (!trimmed) {
    return {
      status: 'broken',
      expression,
      scope,
      error: 'Empty expression',
    };
  }

  const cacheKey = `${scope}::${trimmed}`;
  const cached   = cache.get(cacheKey);
  if (cached) {
    return {
      status:          'valid',
      expression:      trimmed,
      scope,
      inferredType:    cached.inferredType,
      referencedPaths: cached.referencedPaths,
      usedFunctions:   cached.usedFunctions,
      complexity:      cached.complexity,
      _compiled:       cached,
    };
  }

  // 1. Parse — JSONata throws sync on syntax error.
  let expr: any;
  try {
    expr = jsonata(trimmed);
  } catch (err: any) {
    return {
      status:     'broken',
      expression: trimmed,
      scope,
      error:      formatParseError(err),
    };
  }

  // 2. Extract AST. En jsonata 2.x es `expr.ast()`; puede cambiar shape
  //    across minors — si falla, aún podemos evaluar pero perdemos
  //    inference (fallback a 'unknown').
  let ast: any = null;
  try {
    if (typeof expr.ast === 'function') ast = expr.ast();
  } catch {
    // Ignore — ast() no es API oficialmente estable.
  }

  // 3. Complexity check.
  const complexity = ast ? computeComplexity(ast) : 0;
  if (complexity > MAX_COMPLEXITY) {
    return {
      status:     'broken',
      expression: trimmed,
      scope,
      error:      `Expression too complex (${complexity} AST nodes, max ${MAX_COMPLEXITY})`,
    };
  }

  // 4. Extract metadata (paths + built-ins usados).
  const referencedPaths = ast ? extractPaths(ast) : [];
  const usedFunctions   = ast ? extractFunctions(ast) : [];

  // 5. Inferir output type.
  const inferredType = ast ? inferType(ast, sourceSchema) : 'unknown';

  // 6. Compute warnings.
  const warnings: string[] = [];
  if (
    sourceSchema?.targetType &&
    inferredType !== 'unknown' &&
    inferredType !== sourceSchema.targetType &&
    !isCompatibleType(inferredType, sourceSchema.targetType)
  ) {
    warnings.push(
      `Inferred output type '${inferredType}' differs from target '${sourceSchema.targetType}'. Runtime will coerce or fail.`,
    );
  }
  if (!ast) {
    warnings.push('AST introspection unavailable — type inference skipped.');
  }

  const compiled: CompiledExpression = {
    expression: trimmed,
    scope,
    inferredType,
    referencedPaths,
    usedFunctions,
    complexity,
    _ast:  ast,
    _expr: expr,
  };

  cache.set(cacheKey, compiled);

  return {
    status:          'valid',
    expression:      trimmed,
    scope,
    inferredType,
    referencedPaths,
    usedFunctions,
    complexity,
    warnings:        warnings.length > 0 ? warnings : undefined,
    _compiled:       compiled,
  };
}

/** Limpia la caché — útil en tests o tras hot-reload. */
export function invalidateCompilerCache(): void {
  cache.clear();
}

/** Observable — usado por health endpoint. */
export function getCompilerCacheSize(): number {
  return cache.size;
}

// ── Helpers ────────────────────────────────────────────────────────

function formatParseError(err: any): string {
  if (!err) return 'parse error';
  const msg  = err.message ?? String(err);
  const pos  = typeof err.position === 'number' ? ` (position ${err.position})` : '';
  const tok  = typeof err.token === 'string' && err.token.length > 0 ? ` at '${err.token}'` : '';
  return `${msg}${tok}${pos}`;
}

/**
 * Pares de tipos que son implícitamente compatibles (coerción razonable):
 *   · number ↔ string (formato)
 *   · date ↔ string/number (epoch)
 */
function isCompatibleType(a: string, b: string): boolean {
  const pairs: Array<[string, string]> = [
    ['number', 'string'],
    ['string', 'number'],
    ['date',   'string'],
    ['date',   'number'],
    ['string', 'date'],
    ['number', 'date'],
  ];
  return pairs.some(([x, y]) => x === a && y === b);
}
