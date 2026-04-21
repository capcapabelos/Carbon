// ═══════════════════════════════════════════════════════════════════
// lib/observability/index.ts
//
// Fase 0 — Barrel export del subsistema de observabilidad.
//
// Consumo típico:
//
//   import {
//     createRootContext, childSpan, logEvent, measureSpan,
//     flushPending, serializeContext, deserializeContext,
//   } from '@/lib/observability';
//
// No exportamos internos (buffer, timers, DB sink) — son detalles de
// implementación del logger.
// ═══════════════════════════════════════════════════════════════════

// Types
export type {
  EventLevel,
  EventSource,
  EventPhase,
  CanonicalPhase,
  ExecutionContext,
  ExecutionEvent,
  SpanResult,
} from './types';

export { CANONICAL_PHASES } from './types';

// Trace id primitives
export {
  generateTraceId,
  generateSpanId,
  isValidTraceId,
  isValidSpanId,
  traceIdFromUuid,
  spanIdFromUuid,
  TRACE_ID_LENGTH,
  SPAN_ID_LENGTH,
} from './trace-ids';

// Execution context
export {
  createRootContext,
  childSpan,
  withUpstream,
  withActionTypeVersion,
  withIdempotencyKey,
  serializeContext,
  deserializeContext,
  deserializeOrCreateRoot,
  adoptParentContext,
} from './execution-context';

export type { RootContextSeed } from './execution-context';

// Logger
export {
  logEvent,
  measureSpan,
  flushPending,
  flushAll,
  getLostEventCount,
} from './logger';
