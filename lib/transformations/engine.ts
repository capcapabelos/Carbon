// ═══════════════════════════════════════════════════════════════════
// lib/transformations/engine.ts
//
// Fase 5.3 — Evaluador sandboxed. Orquesta sandbox + JSONata para
// ejecutar expresiones con timeout + size caps + classification.
//
// Contract
// ────────
// evaluate({ compiled, context, opts }) → EvaluateResult:
//   · status = 'success' | 'error' | 'timeout'
//   · Nunca throws — todos los errores son valores de retorno.
//   · Timeout default 100ms; input cap 1MB; output cap 256KB.
//
// Clasificación canónica
// ──────────────────────
// · success  → value asignado + valuePreview (truncado) + outputType runtime
// · error    → excepción de JSONata runtime, size error, coerción imposible
// · timeout  → excedió timeoutMs (deadline, no complexity — ese se atrapa en compile)
//
// Coerced flag
// ────────────
// true cuando outputType RUNTIME difiere del inferredType COMPILE-TIME.
// Informativo; no bloquea. El caller decide si loggearlo/warningearlo.
// ═══════════════════════════════════════════════════════════════════

import type { EvaluateInput, EvaluateResult, InferredType } from './types';
import {
  assertInputSize,
  assertOutputSize,
  runWithTimeout,
  ExpressionSizeError,
  ExpressionTimeoutError,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_INPUT_CAP_BYTES,
  DEFAULT_OUTPUT_CAP_BYTES,
} from './sandbox';

const VALUE_PREVIEW_STRING_MAX = 256;
const VALUE_PREVIEW_ARRAY_MAX  = 20;
const VALUE_PREVIEW_OBJECT_KEY_MAX = 20;

export async function evaluate(input: EvaluateInput): Promise<EvaluateResult> {
  const { compiled, context, opts = {} } = input;
  const timeoutMs      = opts.timeoutMs      ?? DEFAULT_TIMEOUT_MS;
  const inputCapBytes  = (opts.inputSizeCapMB  ?? 1)   * 1024 * 1024;
  const outputCapBytes = (opts.outputSizeCapKB ?? 256) * 1024;

  const t0 = nowMs();

  // 1. Input size check.
  try {
    assertInputSize(context, inputCapBytes);
  } catch (err: any) {
    return {
      status:       err instanceof ExpressionSizeError ? 'error' : 'error',
      outputType:   'unknown',
      coerced:      false,
      evaluationMs: Math.round(nowMs() - t0),
      error:        err?.message ?? 'input size check failed',
    };
  }

  // 2. Evaluate with timeout.
  let raw: any;
  try {
    raw = await runWithTimeout(
      () => compiled._expr.evaluate(context),
      timeoutMs,
    );
  } catch (err: any) {
    const evaluationMs = Math.round(nowMs() - t0);
    if (err instanceof ExpressionTimeoutError) {
      return {
        status:       'timeout',
        outputType:   compiled.inferredType,
        coerced:      false,
        evaluationMs,
        error:        err.message,
      };
    }
    return {
      status:       'error',
      outputType:   compiled.inferredType,
      coerced:      false,
      evaluationMs,
      error:        formatEvalError(err),
    };
  }

  // 3. Output size check.
  try {
    assertOutputSize(raw, outputCapBytes);
  } catch (err: any) {
    return {
      status:       'error',
      outputType:   'unknown',
      coerced:      false,
      evaluationMs: Math.round(nowMs() - t0),
      error:        err?.message ?? 'output size check failed',
    };
  }

  // 4. Success — runtime type classification + coerced flag.
  const outputType = runtimeTypeOf(raw);
  const coerced    =
    outputType !== compiled.inferredType &&
    compiled.inferredType !== 'unknown' &&
    compiled.inferredType !== 'null';    // null → any is not a coercion

  return {
    status:       'success',
    value:        raw,
    valuePreview: previewValue(raw),
    outputType,
    coerced,
    evaluationMs: Math.round(nowMs() - t0),
  };
}

// ── Helpers ────────────────────────────────────────────────────────

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function runtimeTypeOf(v: unknown): InferredType {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  if (v instanceof Date) return 'date';
  const t = typeof v;
  if (t === 'number' || t === 'bigint') return 'number';
  if (t === 'string')  return 'string';
  if (t === 'boolean') return 'boolean';
  if (t === 'object')  return 'object';
  return 'unknown';
}

/**
 * Versión truncada para persistir en expression_trace.entries[].valuePreview.
 *   · Strings >256 → truncadas con "…"
 *   · Arrays >20 elementos → slice(0,20)
 *   · Objects >20 keys → solo primeras 20 keys
 *   · Primitives → pass-through
 */
function previewValue(v: unknown): any {
  if (v == null) return v;
  if (typeof v === 'string') {
    return v.length > VALUE_PREVIEW_STRING_MAX
      ? v.slice(0, VALUE_PREVIEW_STRING_MAX) + '…'
      : v;
  }
  if (Array.isArray(v)) {
    return v.length > VALUE_PREVIEW_ARRAY_MAX ? v.slice(0, VALUE_PREVIEW_ARRAY_MAX) : v;
  }
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    const keys = Object.keys(v as object);
    if (keys.length <= VALUE_PREVIEW_OBJECT_KEY_MAX) return v;
    const out: Record<string, any> = {};
    for (const k of keys.slice(0, VALUE_PREVIEW_OBJECT_KEY_MAX)) {
      out[k] = (v as any)[k];
    }
    return out;
  }
  return v;
}

function formatEvalError(err: any): string {
  if (!err) return 'evaluation failed';
  const msg = err.message ?? String(err);
  const code = err.code ? ` [${err.code}]` : '';
  return `${msg}${code}`;
}
