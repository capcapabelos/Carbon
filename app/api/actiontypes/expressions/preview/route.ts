// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/expressions/preview/route.ts
//
// Fase 5.8 — Eval sandboxed contra sample input. Sin persistencia.
// Useado por la UI del editor de expressions (Fase 5.7) para el botón
// "Run against sample" — zero side effects, zero persist, zero events.
//
// Contract
// ────────
// POST /api/actiontypes/expressions/preview
//   body: {
//     expression:  string,                                         // required
//     scope:       'input' | 'output' | 'condition',               // required
//     context:     Record<string, any>,                            // required — el input context whitelist
//     namespaces?: { [ns]: { [field]: InferredType } },            // hint de inference
//     targetType?: InferredType,                                   // soft warning
//     opts?: {
//       timeoutMs?: number,        // cap 1000ms para preview (más permisivo que los 100ms runtime)
//       outputSizeCapKB?: number   // default 256
//     }
//   }
//
// response (200 siempre salvo bad-request):
//   {
//     status:       'success' | 'error' | 'timeout' | 'compile_error',
//     value?:       any,             // solo status='success'
//     valuePreview?: any,            // truncado por el engine
//     outputType:   string,
//     coerced:      boolean,
//     evaluationMs: number,
//     inferredType?: string,         // del compile step
//     referencedPaths?: string[],
//     usedFunctions?: string[],
//     warnings?:    string[],
//     error?:       string
//   }
//
// Caps de seguridad
// ──────────────────
// · Expression cap 10KB
// · Context cap 256KB (explícito aquí + el sandbox rechaza >1MB)
// · Timeout cap 1000ms (más holgado que runtime para dar confort en la UI)
// · Complexity cap 500 nodos (enforced por compile)
// · Output cap 256KB (enforced por sandbox)
//
// Auth
// ────
// requirePermission('view') — ejecutar contra sample NO persiste nada
// y NO llama a servicios externos (es eval puro JSONata).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { compile, evaluate } from '@/lib/transformations';
import type { ExpressionScope, InferredType } from '@/lib/transformations';

const MAX_EXPRESSION_BYTES = 10 * 1024;          // 10KB
const MAX_CONTEXT_BYTES    = 256 * 1024;         // 256KB
const MAX_TIMEOUT_MS       = 1000;               // 1s — preview es más permisivo que runtime 100ms
const VALID_SCOPES: ReadonlySet<string> = new Set(['input', 'output', 'condition']);

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid JSON body' }, { status: 400 });
  }

  // ── 1. Validar shape ─────────────────────────────────────────────
  const expression = typeof body?.expression === 'string' ? body.expression : null;
  if (!expression || !expression.trim()) {
    return NextResponse.json(
      { error: 'bad_request', message: '`expression` is required.' },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(expression, 'utf8') > MAX_EXPRESSION_BYTES) {
    return NextResponse.json(
      { error: 'expression_too_large', message: `Expression exceeds ${MAX_EXPRESSION_BYTES} bytes.` },
      { status: 413 },
    );
  }

  const scopeRaw = typeof body?.scope === 'string' ? body.scope : '';
  if (!VALID_SCOPES.has(scopeRaw)) {
    return NextResponse.json(
      { error: 'bad_request', message: '`scope` must be one of input|output|condition.' },
      { status: 400 },
    );
  }
  const scope = scopeRaw as ExpressionScope;

  const context = body?.context;
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    return NextResponse.json(
      { error: 'bad_request', message: '`context` must be an object.' },
      { status: 400 },
    );
  }

  // Context size guard explícito (además del que aplica el sandbox).
  let serializedSize: number;
  try {
    serializedSize = Buffer.byteLength(JSON.stringify(context), 'utf8');
  } catch {
    return NextResponse.json(
      { error: 'bad_request', message: 'Context is not JSON-serializable.' },
      { status: 400 },
    );
  }
  if (serializedSize > MAX_CONTEXT_BYTES) {
    return NextResponse.json(
      { error: 'context_too_large', message: `Context exceeds ${MAX_CONTEXT_BYTES} bytes.` },
      { status: 413 },
    );
  }

  const namespaces =
    body?.namespaces && typeof body.namespaces === 'object'
      ? (body.namespaces as Record<string, Record<string, InferredType>>)
      : undefined;
  const targetType =
    typeof body?.targetType === 'string' ? (body.targetType as InferredType) : undefined;

  // ── 2. Compile (misma fuente que save/runtime) ───────────────────
  const sourceSchema =
    namespaces || targetType
      ? { namespaces: namespaces ?? {}, targetType }
      : undefined;

  const compiled = compile({ expression, scope, sourceSchema });

  if (compiled.status === 'broken' || !compiled._compiled) {
    return NextResponse.json({
      status:         'compile_error',
      outputType:     'unknown',
      coerced:        false,
      evaluationMs:   0,
      error:          compiled.error ?? 'compile failed',
      inferredType:   compiled.inferredType,
      referencedPaths: compiled.referencedPaths,
      usedFunctions:  compiled.usedFunctions,
    });
  }

  // ── 3. Evaluate con opts del body (capped) ───────────────────────
  const timeoutMsRaw =
    typeof body?.opts?.timeoutMs === 'number' ? body.opts.timeoutMs : 250;
  const outputSizeCapKBRaw =
    typeof body?.opts?.outputSizeCapKB === 'number' ? body.opts.outputSizeCapKB : 256;

  const timeoutMs       = clamp(timeoutMsRaw, 10, MAX_TIMEOUT_MS);
  const outputSizeCapKB = clamp(outputSizeCapKBRaw, 1, 256);

  const result = await evaluate({
    compiled: compiled._compiled,
    context,
    opts: { timeoutMs, outputSizeCapKB },
  });

  return NextResponse.json({
    status:          result.status,
    value:           result.value,
    valuePreview:    result.valuePreview,
    outputType:      result.outputType,
    coerced:         result.coerced,
    evaluationMs:    result.evaluationMs,
    error:           result.error,
    // Metadata del compile (útil para la UI sin necesidad de llamar al validator).
    inferredType:    compiled.inferredType,
    referencedPaths: compiled.referencedPaths,
    usedFunctions:   compiled.usedFunctions,
    warnings:        compiled.warnings,
  });
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, Math.floor(v)));
}
