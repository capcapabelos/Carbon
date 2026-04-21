// ═══════════════════════════════════════════════════════════════════
// lib/observability/trace-ids.ts
//
// Fase 0 — Generación y validación de identificadores W3C Trace
// Context-compatible.
//
// Spec de referencia:
//   https://www.w3.org/TR/trace-context/#traceparent-header-field-values
//
// Resumen del spec:
//   · trace-id:  16 bytes (128 bits) → 32 hex lowercase chars.
//   · parent-id: 8 bytes  (64 bits)  → 16 hex lowercase chars.
//   · Invalid ids (all-zero) están prohibidos.
//
// Elegimos crypto.randomBytes (CSPRNG del OS) porque:
//   · calidad de aleatoriedad suficiente para traceo distribuido
//   · no requiere dependencias externas
//   · disponible en Node en API routes, workers y edge
//
// ═══════════════════════════════════════════════════════════════════

import { randomBytes } from 'node:crypto';

// ── Constantes de spec ─────────────────────────────────────────────

const TRACE_ID_BYTES = 16;
const SPAN_ID_BYTES  = 8;

const TRACE_ID_HEX_LEN = 32;
const SPAN_ID_HEX_LEN  = 16;

// Valores inválidos por spec (all-zero). Los generadores garantizan
// que nunca producen estos.
const INVALID_TRACE_ID = '0'.repeat(TRACE_ID_HEX_LEN);
const INVALID_SPAN_ID  = '0'.repeat(SPAN_ID_HEX_LEN);

const HEX_LOWERCASE = /^[0-9a-f]+$/;

// ── Generadores ────────────────────────────────────────────────────

/**
 * Genera un trace-id W3C válido (32 hex lowercase chars).
 * CSPRNG-backed. Retry automático en el caso imposible de obtener
 * all-zero (probabilidad ≈ 2⁻¹²⁸).
 */
export function generateTraceId(): string {
  for (;;) {
    const id = randomBytes(TRACE_ID_BYTES).toString('hex');
    if (id !== INVALID_TRACE_ID) return id;
  }
}

/**
 * Genera un span-id W3C válido (16 hex lowercase chars).
 * CSPRNG-backed. Retry automático en el caso imposible de obtener
 * all-zero (probabilidad ≈ 2⁻⁶⁴).
 */
export function generateSpanId(): string {
  for (;;) {
    const id = randomBytes(SPAN_ID_BYTES).toString('hex');
    if (id !== INVALID_SPAN_ID) return id;
  }
}

// ── Validadores (puros, sin side effects) ──────────────────────────

export function isValidTraceId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length === TRACE_ID_HEX_LEN &&
    id !== INVALID_TRACE_ID &&
    HEX_LOWERCASE.test(id)
  );
}

export function isValidSpanId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length === SPAN_ID_HEX_LEN &&
    id !== INVALID_SPAN_ID &&
    HEX_LOWERCASE.test(id)
  );
}

// ── Backfill helper ────────────────────────────────────────────────

/**
 * Convierte un UUID v4 (con o sin dashes) en un trace-id W3C válido.
 * Uso principal: backfill de ejecuciones históricas donde el trace-id
 * se deriva determinísticamente del execution.id. Coincide 1:1 con la
 * lógica SQL de la migración 20260514.
 *
 * Lanza si el input no es un UUID válido.
 */
export function traceIdFromUuid(uuid: string): string {
  const stripped = uuid.replace(/-/g, '').toLowerCase();
  if (stripped.length !== TRACE_ID_HEX_LEN || !HEX_LOWERCASE.test(stripped)) {
    throw new Error(`traceIdFromUuid: input is not a valid UUID ("${uuid}")`);
  }
  if (stripped === INVALID_TRACE_ID) {
    throw new Error('traceIdFromUuid: refuses to produce all-zero trace-id');
  }
  return stripped;
}

/**
 * Versión determinista para span-id derivado de UUID: primeros 16 hex
 * chars. Úsalo SÓLO cuando necesites span-ids reproducibles (p.ej.
 * backfill); en ejecuciones live usa `generateSpanId`.
 */
export function spanIdFromUuid(uuid: string): string {
  const stripped = uuid.replace(/-/g, '').toLowerCase();
  if (stripped.length < SPAN_ID_HEX_LEN || !HEX_LOWERCASE.test(stripped)) {
    throw new Error(`spanIdFromUuid: input is not a valid UUID ("${uuid}")`);
  }
  const slice = stripped.slice(0, SPAN_ID_HEX_LEN);
  if (slice === INVALID_SPAN_ID) {
    throw new Error('spanIdFromUuid: refuses to produce all-zero span-id');
  }
  return slice;
}

// ── Exportar constantes útiles para tests y consumidores ──────────

export const TRACE_ID_LENGTH = TRACE_ID_HEX_LEN;
export const SPAN_ID_LENGTH  = SPAN_ID_HEX_LEN;
