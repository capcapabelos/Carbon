// ═══════════════════════════════════════════════════════════════════
// lib/observability/logger.ts
//
// Fase 0 — Emisor de eventos del subsistema de observabilidad.
//
// API pública
// ───────────
//   logEvent(ctx, phase, level?, payload?, durationMs?)  → append a buffer / flush crítico
//   measureSpan(ctx, phase, fn)                           → wrapper que emite start/end + duration
//   flushPending(traceId?)                                → vaciar buffer (bloquea hasta DB ack)
//   flushAll()                                            → vaciar TODO lo pendiente
//
// Garantías
// ─────────
// · Eventos CRÍTICOS (execution.started/completed/failed y worker.started/
//   completed/failed) se flushean síncronos. Si el insert falla, se
//   reintenta una vez; si vuelve a fallar, se loguea vía pino y se
//   pierde el evento (mejor que perder la ejecución entera).
//
// · Eventos NO CRÍTICOS se bufferean en memoria y se flushean por:
//     - tamaño:  cuando el buffer llega a BATCH_SIZE
//     - tiempo:  cada FLUSH_INTERVAL_MS tras el primer evento en buffer
//     - manual:  flushPending() al final de cada request/job
//
// · Fail-safe: el logger NUNCA lanza excepciones al caller. Cualquier
//   error en el pipeline de observabilidad se captura y se emite a
//   pino como fallback.
//
// · Runtime-agnóstico: funciona en API routes (serverless) y en
//   workers BullMQ (long-lived). En serverless, llamar flushPending()
//   antes de responder es OBLIGATORIO para no perder el buffer.
//
// Sink
// ────
// Escribe a `action_type_events` usando supabaseAdmin (service_role),
// que bypassea RLS. Esto es deliberado: el logger es infraestructura
// interna y ya validó el workspaceId a través del ExecutionContext.
// Dejar RLS enforzado aquí obligaría a propagar JWT por BullMQ, lo
// cual es tóxico.
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { logger as pino } from '@/lib/logger';
import { childSpan } from './execution-context';
import type {
  EventLevel,
  EventPhase,
  ExecutionContext,
  ExecutionEvent,
} from './types';

// ── Configuración ──────────────────────────────────────────────────

const BATCH_SIZE          = 100;
const FLUSH_INTERVAL_MS   = 100;
const MAX_BUFFER_EVENTS   = 10_000;   // hard cap en memoria (cap de seguridad)
const DB_RETRY_ATTEMPTS   = 2;        // 1 intento + 1 retry

// Phases críticas — se flushean síncronas, nunca pasan por buffer.
const CRITICAL_PHASES = new Set<EventPhase>([
  'execution.started',
  'execution.completed',
  'execution.failed',
  'worker.started',
  'worker.completed',
  'worker.failed',
]);

// ── Buffer global ──────────────────────────────────────────────────
//
// Un solo buffer de proceso (no por trace) porque el flush batch es
// más eficiente insertando masivamente. El orden se preserva con
// push+splice.

const buffer: ExecutionEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let inFlightFlush: Promise<void> | null = null;

// Contador de eventos perdidos para diagnóstico (opcional export)
let lostEvents = 0;

// ── API pública ────────────────────────────────────────────────────

/**
 * Emite un evento asociado al contexto actual.
 *
 * - Si la phase es crítica, se inserta síncrono (await el caller si quiere garantía).
 * - Si no, se mete al buffer y se programa un flush.
 *
 * NUNCA lanza. El peor caso es que se incremente `lostEvents` y se emita
 * un warning por pino.
 */
export async function logEvent(
  ctx: ExecutionContext,
  phase: EventPhase,
  level: EventLevel = 'info',
  payload: Record<string, any> = {},
  durationMs?: number | null,
): Promise<void> {
  try {
    const event = buildEvent(ctx, phase, level, payload, durationMs ?? null);

    if (CRITICAL_PHASES.has(phase)) {
      await flushEvents([event]);
      return;
    }

    pushToBuffer(event);
  } catch (err: any) {
    lostEvents += 1;
    pino.warn({ err: err?.message, phase }, '[observability] logEvent unexpected error');
  }
}

/**
 * Envuelve una operación en un span hijo, emitiendo:
 *   · `${phase}.started`    al entrar
 *   · `${phase}.completed`  al salir (con duration_ms)
 *   · `${phase}.failed`     si throws (con duration_ms + error en payload)
 *
 * Re-lanza el error original para que el caller maneje el flujo.
 * La emisión de eventos NUNCA enmascara el error de la operación.
 */
export async function measureSpan<T>(
  ctx: ExecutionContext,
  phase: string,
  fn: (childCtx: ExecutionContext) => Promise<T>,
): Promise<T> {
  const child = childSpan(ctx);
  const t0 = Date.now();

  await logEvent(child, `${phase}.started`);

  try {
    const value = await fn(child);
    const durationMs = Date.now() - t0;
    await logEvent(child, `${phase}.completed`, 'info', {}, durationMs);
    return value;
  } catch (err: any) {
    const durationMs = Date.now() - t0;
    await logEvent(
      child,
      `${phase}.failed`,
      'error',
      {
        error:   err?.message ?? String(err),
        stack:   typeof err?.stack === 'string' ? truncate(err.stack, 2000) : undefined,
        name:    err?.name,
      },
      durationMs,
    );
    throw err;
  }
}

/**
 * Fuerza el flush del buffer pendiente. Llamar ANTES de que el
 * proceso/request termine para garantizar que no se pierden eventos.
 *
 * - En API routes serverless: `await flushPending()` antes del return.
 * - En workers long-lived: opcional (el timer se encarga), pero
 *   `flushPending()` al final de cada job da garantía punto-a-punto.
 *
 * No distingue por traceId en Fase 0 — el buffer es global. Añadir
 * filtrado por trace sería prematuro.
 */
export async function flushPending(): Promise<void> {
  // Si ya hay un flush en vuelo, espera a que termine (captura lo nuestro)
  if (inFlightFlush) await inFlightFlush.catch(() => {});

  if (buffer.length === 0) return;

  const toFlush = buffer.splice(0, buffer.length);
  clearFlushTimer();

  inFlightFlush = flushEvents(toFlush);
  try {
    await inFlightFlush;
  } finally {
    inFlightFlush = null;
  }
}

/**
 * Alias descriptivo — mismo comportamiento que `flushPending`.
 * Expuesto como API explícita para graceful shutdown de workers.
 */
export async function flushAll(): Promise<void> {
  await flushPending();
}

/**
 * Diagnóstico: número de eventos perdidos (DB nunca aceptó) desde
 * que el proceso arrancó. Útil para dashboards internos.
 */
export function getLostEventCount(): number {
  return lostEvents;
}

// ══════════════════════════════════════════════════════════════════
// Internals
// ══════════════════════════════════════════════════════════════════

function buildEvent(
  ctx: ExecutionContext,
  phase: EventPhase,
  level: EventLevel,
  payload: Record<string, any>,
  durationMs: number | null,
): ExecutionEvent {
  return {
    workspaceId:   ctx.workspaceId,
    traceId:       ctx.traceId,
    spanId:        ctx.spanId,
    parentSpanId:  ctx.parentSpanId,
    rootTraceId:   ctx.rootTraceId,
    executionId:   ctx.executionId,
    actionTypeId:  ctx.actionTypeId,
    phase,
    level,
    ts:            new Date(),
    durationMs,
    payload,
    source:        ctx.source,
    hostname:      ctx.hostname,
  };
}

function pushToBuffer(event: ExecutionEvent): void {
  if (buffer.length >= MAX_BUFFER_EVENTS) {
    // Hard cap: droppear el más antiguo + log warning.
    const dropped = buffer.shift();
    lostEvents += 1;
    pino.warn(
      { dropped_phase: dropped?.phase, buffer_size: MAX_BUFFER_EVENTS },
      '[observability] buffer at capacity, dropping oldest event',
    );
  }

  buffer.push(event);

  if (buffer.length >= BATCH_SIZE) {
    // Dispara flush inmediato (fire-and-forget — el caller no espera)
    void flushPending();
    return;
  }

  scheduleFlushTimer();
}

function scheduleFlushTimer(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushPending();
  }, FLUSH_INTERVAL_MS);
  // No bloquear el event loop en Node: dejar que el proceso salga
  // si sólo queda el timer. Si hay buffer al salir, el caller debe
  // haber llamado a flushPending() explícitamente.
  if (typeof flushTimer.unref === 'function') flushTimer.unref();
}

function clearFlushTimer(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

// ── DB sink ────────────────────────────────────────────────────────

async function flushEvents(events: ExecutionEvent[]): Promise<void> {
  if (events.length === 0) return;

  const rows = events.map(toRow);

  let lastError: any = null;
  for (let attempt = 1; attempt <= DB_RETRY_ATTEMPTS; attempt++) {
    try {
      const { error } = await supabaseAdmin
        .from('action_type_events')
        .insert(rows);

      if (!error) return; // éxito

      lastError = error;
      if (!isRetryableError(error)) break;
    } catch (err: any) {
      lastError = err;
      if (!isRetryableError(err)) break;
    }
  }

  // Permanent failure: fall back to pino y contabiliza pérdidas.
  lostEvents += events.length;
  pino.error(
    {
      count:       events.length,
      traceIds:    uniqueTraceIds(events),
      firstPhase:  events[0]?.phase,
      lastPhase:   events[events.length - 1]?.phase,
      dbError:     serializeError(lastError),
    },
    '[observability] permanent DB insert failure — events dropped',
  );
}

function toRow(e: ExecutionEvent): Record<string, any> {
  return {
    workspace_id:     e.workspaceId,
    trace_id:         e.traceId,
    span_id:          e.spanId,
    parent_span_id:   e.parentSpanId,
    root_trace_id:    e.rootTraceId,
    execution_id:     e.executionId,
    action_type_id:   e.actionTypeId,
    phase:            e.phase,
    level:            e.level,
    ts:               e.ts.toISOString(),
    duration_ms:      e.durationMs,
    payload:          e.payload,
    source:           e.source,
    hostname:         e.hostname,
    // created_at default = now(); no lo seteamos manualmente
  };
}

// ── Utils ──────────────────────────────────────────────────────────

function isRetryableError(err: any): boolean {
  // Network / timeout heuristics. PostgREST devuelve `code` en errores
  // estructurados; fallamos abierto (retry) en network y códigos 5xx.
  if (!err) return false;
  if (err.code === 'PGRST116') return false; // schema mismatch — no retry
  if (err.code === '23514')    return false; // check constraint — no retry
  if (err.code === '23503')    return false; // FK violation — no retry
  if (typeof err.status === 'number' && err.status >= 500) return true;
  if (err.message && /timeout|network|fetch failed|ECONN/i.test(err.message)) return true;
  // Por defecto reintentamos una vez — el segundo intento suele resolver races cortos.
  return true;
}

function uniqueTraceIds(events: ExecutionEvent[]): string[] {
  const set = new Set<string>();
  for (const e of events) set.add(e.traceId);
  return Array.from(set);
}

function serializeError(err: any): Record<string, any> {
  if (!err) return {};
  return {
    message: err.message,
    code:    err.code,
    status:  err.status,
    details: err.details,
    hint:    err.hint,
  };
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max) + '…';
}
