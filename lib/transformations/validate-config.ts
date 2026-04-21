// ═══════════════════════════════════════════════════════════════════
// lib/transformations/validate-config.ts
//
// Fase 5.4 — Bulk validator invocado desde POST/PUT /api/actiontypes.
//
// Recorre:
//   · config.mapping.rows[]           — busca `strategy === 'computed'`
//   · submission.conditions[]         — cada item es una JSONata expr
//
// Por cada expresión llama `compile()` de Fase 5.3 y agrega el resultado
// en un payload plano `expression_cache` listo para persistir en
// `action_types.expression_cache` (migración 20260525).
//
// Contract
// ────────
// validateActionTypeExpressions(input) → VReport:
//   · status='valid'  → expressionCache listo (o null si no hay exprs)
//   · status='broken' → brokenExpressions detalla qué falló
//
// Nunca throws. Endpoints HTTP deciden si el status.broken → 400.
// ═══════════════════════════════════════════════════════════════════

import { compile } from './compiler';
import type { ExpressionScope, InferredType, SourceSchema } from './types';

// Namespaces declarados por scope — útil para type inference incluso
// sin conocer los tipos concretos. JSONata inferer ve que `upstream` es
// un namespace válido aunque sus propiedades sean 'unknown'.
const SCOPE_NAMESPACES: Record<ExpressionScope, string[]> = {
  input:     ['upstream', 'params', 'user', 'workspace', 'now'],
  output:    ['item', 'response', 'user', 'workspace', 'now'],
  condition: ['user', 'workspace', 'params', 'upstream', 'now'],
};

// ── Input / Output types ───────────────────────────────────────────

export interface ValidateInput {
  config?:     Record<string, any> | null;   // action_types.config
  submission?: Record<string, any> | null;   // action_types.submission
  /**
   * Opcional — tipos conocidos de los namespaces fuente para hints de
   * inferencia. Si no se pasa, los paths retornan 'unknown' (no bloquea).
   *
   * Ejemplo: { upstream: { price: 'number', name: 'string' }, ... }
   */
  sourceNamespaces?: Record<string, Record<string, InferredType>>;
  /**
   * Opcional — mapa columna → tipo para validar outputs computed que
   * van contra properties del OT (warnings en mismatch).
   */
  targetPropertyTypes?: Record<string, InferredType>;
}

export interface BrokenEntry {
  rowId:       string;
  scope:       ExpressionScope;
  expression:  string;
  error:       string;
  /** Path en el config/submission donde vive (útil para UI). */
  location:    string;
}

export interface ExpressionCacheEntry {
  rowId:           string;
  scope:           ExpressionScope;
  expression:      string;
  status:          'valid' | 'broken';
  error:           string | null;
  inferredType:    InferredType | null;
  referencedPaths: string[];
  usedFunctions:   string[];
  warnings:        string[];
  location:        string;
}

export interface ExpressionCache {
  cachedAt:      string;       // ISO
  engine:        'jsonata';
  engineVersion: string;       // e.g. "2.0.7"
  entries:       ExpressionCacheEntry[];
  validCount:    number;
  brokenCount:   number;
  warningCount:  number;
}

export interface ValidateReport {
  status:             'valid' | 'broken';
  /** Null si el action_type no contiene NINGUNA expresión. */
  expressionCache:    ExpressionCache | null;
  /** Solo populated si status='broken'. */
  brokenExpressions:  BrokenEntry[];
  validCount:         number;
  brokenCount:        number;
  warningCount:       number;
}

// ── Public API ─────────────────────────────────────────────────────

export function validateActionTypeExpressions(
  input: ValidateInput,
): ValidateReport {
  const entries: ExpressionCacheEntry[] = [];
  const broken:  BrokenEntry[]          = [];
  let warningCount = 0;

  // ── 1. Escanear config.mapping.rows[] buscando `computed` ─────────
  const rows = safeArray(input.config?.mapping?.rows);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] as any;
    const strategy = row?.mapping?.strategy;
    if (strategy !== 'computed') continue;

    const expression = String(row?.mapping?.expression ?? '');
    const rowId      = String(row?.id ?? `row_${i}`);
    const direction  = String(row?.field?.direction ?? 'input');
    const scope: ExpressionScope =
      direction === 'output' ? 'output' : 'input';

    // Target type para inference — si el row apunta a una property del OT,
    // podemos warningear cuando inferredType no encaja.
    const fieldKey    = String(row?.field?.key ?? '');
    const targetType  = input.targetPropertyTypes?.[fieldKey];

    const schema: SourceSchema = {
      namespaces: buildNamespaces(scope, input.sourceNamespaces),
      targetType,
    };

    const result = compile({ expression, scope, sourceSchema: schema });

    const location = `config.mapping.rows[${i}]`;
    if (result.status === 'broken') {
      const err = result.error ?? 'parse error';
      broken.push({ rowId, scope, expression, error: err, location });
      entries.push({
        rowId, scope, expression,
        status:          'broken',
        error:           err,
        inferredType:    null,
        referencedPaths: [],
        usedFunctions:   [],
        warnings:        [],
        location,
      });
    } else {
      const w = result.warnings ?? [];
      warningCount += w.length;
      entries.push({
        rowId, scope, expression,
        status:          'valid',
        error:           null,
        inferredType:    result.inferredType ?? null,
        referencedPaths: result.referencedPaths ?? [],
        usedFunctions:   result.usedFunctions   ?? [],
        warnings:        w,
        location,
      });
    }
  }

  // ── 2. Escanear submission.conditions[] ───────────────────────────
  const conditions = safeArray(input.submission?.conditions);
  for (let i = 0; i < conditions.length; i++) {
    const raw = conditions[i];
    // Conditions pueden ser strings crudas o objetos `{expression: '...'}`.
    const expression =
      typeof raw === 'string'
        ? raw
        : raw && typeof raw === 'object' && typeof (raw as { expression?: unknown }).expression === 'string'
          ? (raw as { expression: string }).expression
          : '';
    if (!expression) continue;

    const rowId = `condition_${i}`;
    const scope: ExpressionScope = 'condition';
    const schema: SourceSchema = {
      namespaces: buildNamespaces(scope, input.sourceNamespaces),
      targetType: 'boolean',    // conditions deben evaluar truthy/falsy
    };

    const result = compile({ expression, scope, sourceSchema: schema });
    const location = `submission.conditions[${i}]`;

    if (result.status === 'broken') {
      const err = result.error ?? 'parse error';
      broken.push({ rowId, scope, expression, error: err, location });
      entries.push({
        rowId, scope, expression,
        status:          'broken',
        error:           err,
        inferredType:    null,
        referencedPaths: [],
        usedFunctions:   [],
        warnings:        [],
        location,
      });
    } else {
      const w = result.warnings ?? [];
      warningCount += w.length;
      entries.push({
        rowId, scope, expression,
        status:          'valid',
        error:           null,
        inferredType:    result.inferredType ?? null,
        referencedPaths: result.referencedPaths ?? [],
        usedFunctions:   result.usedFunctions   ?? [],
        warnings:        w,
        location,
      });
    }
  }

  // ── 3. Build cache si hay al menos una expresión ──────────────────
  if (entries.length === 0) {
    return {
      status:            'valid',
      expressionCache:   null,
      brokenExpressions: [],
      validCount:        0,
      brokenCount:       0,
      warningCount:      0,
    };
  }

  const validCount  = entries.filter(e => e.status === 'valid').length;
  const brokenCount = entries.length - validCount;

  const cache: ExpressionCache = {
    cachedAt:      new Date().toISOString(),
    engine:        'jsonata',
    engineVersion: getJsonataVersion(),
    entries,
    validCount,
    brokenCount,
    warningCount,
  };

  return {
    status:            brokenCount > 0 ? 'broken' : 'valid',
    expressionCache:   cache,
    brokenExpressions: broken,
    validCount,
    brokenCount,
    warningCount,
  };
}

// ── Helpers ────────────────────────────────────────────────────────

function buildNamespaces(
  scope: ExpressionScope,
  hints?: Record<string, Record<string, InferredType>>,
): Record<string, Record<string, InferredType>> {
  const ns: Record<string, Record<string, InferredType>> = {};
  for (const name of SCOPE_NAMESPACES[scope]) {
    ns[name] = { ...(hints?.[name] ?? {}) };
  }
  return ns;
}

function safeArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function getJsonataVersion(): string {
  try {
    // Intentamos leer del package.json al vuelo. Si falla, fallback.
    // (Solo se llama una vez al guardar — cost irrelevante).
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const pkg = require('jsonata/package.json');
    return String(pkg.version ?? 'unknown');
  } catch {
    return 'unknown';
  }
}
