// ═══════════════════════════════════════════════════════════════════
// lib/observability/types.ts
//
// Fase 0 — Tipos compartidos para el subsistema de observabilidad.
//
// Aquí viven los shapes canónicos que atraviesan trace-ids, execution
// context, logger y cualquier consumidor. Un solo lugar para:
//   · la taxonomía de eventos (phases)
//   · los enums de level y source
//   · el shape del evento persistible (coincide 1:1 con la tabla
//     action_type_events)
// ═══════════════════════════════════════════════════════════════════

// ── Severidad ──────────────────────────────────────────────────────

export type EventLevel = 'debug' | 'info' | 'warn' | 'error';

// ── Origen del emisor (coincide con el CHECK de la tabla) ─────────

export type EventSource = 'api' | 'worker' | 'canvas' | 'background';

// ── Taxonomía canónica de phases ──────────────────────────────────
//
// Locked-down para Fase 0. Cambiar después implica migración de
// queries y UI, así que se decide por consenso. Nuevos kinds de
// action type o features posteriores pueden añadir entradas, nunca
// renombrar.
//
// Convención: `{dominio}.{verbo}` donde verbo es uno de:
//   started | completed | failed | skipped
//
// Excepciones documentadas:
//   · tier_decision         → evento puntual con payload del tier elegido
//   · delegate.request      → payload del request enviado al servicio
//   · delegate.response     → payload resumido de la respuesta
//   · ot_sync.row.*         → granularidad por fila cuando aplica (adaptativo)
//   · batch.*               → sólo en tier streaming
//   · enqueue.background    → transición API → cola
//   · worker.*              → eventos emitidos desde el proceso worker
//   · legacy.summary        → backfill de ejecuciones pre-observabilidad

export const CANONICAL_PHASES = [
  // Execution envelope (críticos — flush síncrono)
  'execution.started',
  'execution.completed',
  'execution.failed',

  // Load
  'load.started',
  'load.completed',
  'load.failed',

  // Validate
  'validate.started',
  'validate.completed',

  // Input mapping
  'input_mapping.started',
  'input_mapping.completed',

  // Probe size (optional — only when service supports it)
  'probe_size.started',
  'probe_size.completed',
  'probe_size.skipped',

  // Tier decision
  'tier_decision',

  // Delegate to service
  'delegate.request',
  'delegate.response',
  'delegate.failed',
  // Fase 3 — resiliencia operativa
  'delegate.retry_attempt',       // emitido antes de cada sleep de backoff
  'delegate.exhausted',            // agotado retry budget o no-retryable final
  'rate_limit.exceeded',           // bucket local agotado (sin HTTP call)
  'circuit_breaker.blocked',       // circuit open → short-circuit antes de service
  'circuit_breaker.state_changed', // transición closed→open (o al revés en futuro)

  // Batch (streaming tier only)
  'batch.started',
  'batch.completed',
  'batch.failed',

  // Ontology sync (row-level when adaptive sampling triggers)
  'ot_sync.started',
  'ot_sync.completed',
  'ot_sync.row.upserted',
  'ot_sync.row.updated',
  'ot_sync.row.skipped',
  'ot_sync.row.failed',

  // Output mapping
  'output_mapping.started',
  'output_mapping.completed',

  // Background job lifecycle
  'enqueue.background',
  'worker.started',
  'worker.completed',
  'worker.failed',
  // Fase 3.7 — retries a nivel JOB
  'worker.retry_attempt',      // BullMQ reintentando el job
  'worker.retry_recovered',    // retry triunfó donde 1er attempt falló

  // Persist (audit write)
  'persist.started',
  'persist.completed',
  'persist.failed',

  // Fase 4 — submission permissions / authz gate
  'permission.granted',           // gate passed (allowed=true)
  'permission.denied',            // gate rejected (allowed=false) — blocks execution

  // Fase 5 — transformations engine (JSONata sandboxed)
  'expression.validated',         // save-time: parsed + inferred types OK (possibly with warnings)
  'expression.validation_failed', // save-time: rejected on POST/PUT — config no persisted
  'expression.evaluated',         // runtime: eval success, value produced
  'expression.failed',            // runtime: syntax/eval/timeout/coerce error

  // Fase 6 — execution chains / causality graph (Redis Streams event bus)
  'ontology.changed',             // objects row upserted/updated/deleted → emitted to Redis Stream
  'dispatcher.matched',           // chain-dispatcher matched ≥1 trigger for an event
  'dispatcher.fanout',            // dispatcher enqueued N downstream executions for an event (N in payload)
  'chain.triggered',              // downstream execution started as a chain link (emitted by wrapper when upstream_execution_id present)
  'chain.loop_blocked',           // cycle detected in chain (same action_type already in ancestry for same root) — enqueue skipped
  'chain.max_depth',              // depth cap reached → enqueue skipped

  // Backfill sentinel
  'legacy.summary',
] as const;

export type CanonicalPhase = typeof CANONICAL_PHASES[number];

/**
 * Phase aceptada por el logger. Preferimos CanonicalPhase para
 * autocompletado y análisis, pero aceptamos strings arbitrarios en
 * runtime (útil para eventos puntuales de adapters: e.g.
 * 'stripe.rate_limited'). El analizador de eventos las trata como
 * first-class citizens si respetan `{dominio}.{verbo}`.
 */
export type EventPhase = CanonicalPhase | (string & {});

// ── Execution context (trace + identidad) ─────────────────────────

/**
 * Contexto que atraviesa toda la ejecución de un action type. Se
 * propaga por:
 *   · referencia (in-proc): pasándolo como parámetro a cada fase
 *   · valor (cross-proc):   via serializeContext/deserializeContext
 *     al enqueuear jobs BullMQ
 *
 * Una vez creado con `createRootContext`, NUNCA se muta. Los helpers
 * (`childSpan`, etc.) devuelven copias inmutables.
 */
export interface ExecutionContext {
  // ── W3C Trace Context correlation ───────────────────────────────
  /** 32 hex chars. Identifica toda la run. */
  traceId: string;
  /** 16 hex chars. Identifica un span específico dentro de la run. */
  spanId: string;
  /** 16 hex chars. Null en root. */
  parentSpanId: string | null;
  /** 32 hex chars. Igual a traceId en root; distinto en chained (Fase 6). */
  rootTraceId: string;

  // ── Identidad de la ejecución ────────────────────────────────────
  /** UUID — fila en action_type_executions. */
  executionId: string;
  workspaceId: string;
  userId: string;
  actionTypeId: string;

  /**
   * Fase 1 — versión snapshotted del action_type con la que corre
   * esta ejecución. Base del idempotency_key en Fase 2.
   *
   * Null sólo en ejecuciones raíz previas a la resolución de la
   * versión (p.ej. durante el pre-context del wrapper) o en fallback
   * defensivo. Una vez asignada nunca muta.
   */
  actionTypeVersionId: string | null;

  /**
   * Fase 2 — idempotency key determinista (SHA-256 hex de 64 chars).
   * Compuesto por version_id + canonical_payload + optional_user_key.
   * Dos ejecuciones con el mismo key son la MISMA ejecución lógica.
   *
   * Null en ejecuciones que no participan de dedupe (legacy backfill,
   * failover donde la RPC de cómputo falló, etc).
   */
  idempotencyKey: string | null;

  // ── Metadata del emisor ──────────────────────────────────────────
  source: EventSource;
  hostname: string | null;

  // ── Dataflow opcional ────────────────────────────────────────────
  /** Row upstream en workflows (Fase 6 lo propagará formalmente). */
  upstreamItem?: Record<string, any>;
}

// ── Forma persistible del evento (espejo exacto de la tabla) ──────

export interface ExecutionEvent {
  workspaceId: string;

  traceId: string;
  spanId: string;
  parentSpanId: string | null;
  rootTraceId: string;

  executionId: string;
  actionTypeId: string;

  phase: EventPhase;
  level: EventLevel;
  ts: Date;
  durationMs: number | null;
  payload: Record<string, any>;

  source: EventSource;
  hostname: string | null;
}

// ── Resultado de medición ─────────────────────────────────────────

export interface SpanResult<T> {
  value: T;
  durationMs: number;
}
