// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/expression-collector.ts
//
// Fase 5.5 — Collector de traces de expresiones por ejecución.
//
// El wrapper crea una instancia al empezar la run, la pasa por
// referencia a guard + mapping, cada uno registra sus evals, y al
// final el wrapper serializa el trace completo para persistir en
// `action_type_executions.expression_trace` (migración 20260526).
//
// Patrón
// ──────
// Side-channel por referencia (no serializable, no cross-proc) —
// intencional: la persistencia cross-proc va por la DB al final.
// ═══════════════════════════════════════════════════════════════════

import type { ExpressionScope, EvaluateResult, InferredType } from '@/lib/transformations';

export interface ExpressionTraceEntry {
  rowId:        string;
  scope:        ExpressionScope;
  expression:   string;
  status:       'success' | 'error' | 'timeout';
  evaluationMs: number;
  valuePreview?: any;
  outputType:   InferredType;
  coerced:      boolean;
  error:        string | null;
}

export interface ExpressionTraceDocument {
  capturedAt:    string;
  engine:        'jsonata';
  entries:       ExpressionTraceEntry[];
  totalMs:       number;
  evalCount:     number;
  successCount:  number;
  errorCount:    number;
  timeoutCount:  number;
}

export interface ExpressionCollector {
  readonly size: number;
  record(entry: ExpressionTraceEntry): void;
  recordFromResult(
    rowId: string,
    scope: ExpressionScope,
    expression: string,
    result: EvaluateResult,
  ): void;
  /** Devuelve null si no se registró ninguna eval. */
  finalize(): ExpressionTraceDocument | null;
}

export function createExpressionCollector(): ExpressionCollector {
  const entries: ExpressionTraceEntry[] = [];

  return {
    get size() { return entries.length; },

    record(entry) {
      entries.push(entry);
    },

    recordFromResult(rowId, scope, expression, result) {
      entries.push({
        rowId,
        scope,
        expression,
        status:       result.status,
        evaluationMs: result.evaluationMs,
        valuePreview: result.status === 'success' ? result.valuePreview : undefined,
        outputType:   result.outputType,
        coerced:      result.coerced,
        error:        result.error ?? null,
      });
    },

    finalize() {
      if (entries.length === 0) return null;
      const successCount = entries.filter(e => e.status === 'success').length;
      const errorCount   = entries.filter(e => e.status === 'error').length;
      const timeoutCount = entries.filter(e => e.status === 'timeout').length;
      const totalMs      = entries.reduce((acc, e) => acc + e.evaluationMs, 0);
      return {
        capturedAt: new Date().toISOString(),
        engine:     'jsonata',
        entries,
        totalMs,
        evalCount:    entries.length,
        successCount,
        errorCount,
        timeoutCount,
      };
    },
  };
}
