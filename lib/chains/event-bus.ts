// ═══════════════════════════════════════════════════════════════════
// lib/chains/event-bus.ts
//
// Fase 6.3 — Wrapper sobre Redis Streams (XADD / XREADGROUP / XACK /
// XPENDING / XCLAIM) usando ioredis.
//
// Nunca throws — errores se retornan como valores. Lo crítico es no
// bloquear el write path si el stream tiene un outage puntual.
//
// Conexión por op
// ────────────────
// · emitEvent()     → singleton `getRedisConnection()` (pipelined XADD cheap).
// · createConsumer() → conexión AISLADA vía `createRedisConnection()`
//                      porque XREADGROUP BLOCK es bloqueante.
//
// Stream naming
// ─────────────
// `storely:ontology:{workspaceId}` — tenant isolation estructural.
// MAXLEN ~ 10K events por stream (~10MB avg por workspace).
//
// Consumer group
// ──────────────
// Caller provee nombre del group. Por defecto Fase 6 usa 'chain-dispatcher'.
// MKSTREAM en la primera creación — stream se auto-crea si no existe.
// ═══════════════════════════════════════════════════════════════════

import {
  getRedisConnection,
  createRedisConnection,
} from '@/lib/queues/redis';
import { logger as pino } from '@/lib/logger';
import type {
  OntologyEvent,
  ConsumerHandle,
  ConsumedEvent,
  EventBusConfig,
} from './types';

const busLogger = pino.child({ component: 'chains-event-bus' });

// ── Defaults ────────────────────────────────────────────────────────

export const DEFAULT_MAX_LEN      = 10_000;
export const DEFAULT_BLOCK_MS     = 5_000;
export const DEFAULT_READ_COUNT   = 10;
export const DEFAULT_CLAIM_IDLE_MS = 30_000;

// ── Stream naming ───────────────────────────────────────────────────

export function streamKey(workspaceId: string): string {
  return `storely:ontology:${workspaceId}`;
}

// ────────────────────────────────────────────────────────────────────
// EMIT
// ────────────────────────────────────────────────────────────────────

export interface EmitResult {
  emitted: boolean;
  streamId?: string;
  error?: string;
}

/**
 * Publica un evento al stream del workspace. Best-effort — si Redis
 * falla, log warn + return {emitted:false}. Caller NO debe abortar el
 * write path por un fallo de emit.
 */
export async function emitEvent(
  event: OntologyEvent,
  config: EventBusConfig = {},
): Promise<EmitResult> {
  const maxLen = config.maxLen ?? DEFAULT_MAX_LEN;
  try {
    const redis  = getRedisConnection();
    const stream = streamKey(event.workspaceId);
    const id = await redis.xadd(
      stream,
      'MAXLEN', '~', String(maxLen),
      '*',
      'data', JSON.stringify(event),
    );
    return { emitted: true, streamId: typeof id === 'string' ? id : undefined };
  } catch (err: any) {
    busLogger.warn(
      { err: err?.message, workspaceId: event.workspaceId, eventType: event.eventType },
      'event-bus: XADD failed — continuing (best-effort)',
    );
    return { emitted: false, error: err?.message ?? String(err) };
  }
}

// ────────────────────────────────────────────────────────────────────
// CONSUMER (XREADGROUP + XACK + XCLAIM)
// ────────────────────────────────────────────────────────────────────

/**
 * Crea un handle de consumer con su propia conexión Redis aislada
 * (XREADGROUP BLOCK requiere conexión dedicada — no compartir con el
 * pool de queue ops).
 *
 * Idempotente: garantiza que el consumer group exista (XGROUP CREATE
 * MKSTREAM). Ignora BUSYGROUP si ya existe.
 */
export async function createConsumer(params: {
  workspaceId:  string;
  groupName:    string;
  consumerName: string;
  config?:      EventBusConfig;
}): Promise<ConsumerHandle> {
  const { workspaceId, groupName, consumerName } = params;
  const config = params.config ?? {};
  const stream = streamKey(workspaceId);

  const redis = createRedisConnection();

  // ── Asegurar grupo + stream (idempotente) ───────────────────────
  try {
    await redis.xgroup('CREATE', stream, groupName, '$', 'MKSTREAM');
    busLogger.info({ stream, groupName }, 'event-bus: consumer group created');
  } catch (err: any) {
    // BUSYGROUP = ya existe, OK.
    if (!/BUSYGROUP/i.test(err?.message ?? '')) {
      busLogger.error(
        { err: err?.message, stream, groupName },
        'event-bus: XGROUP CREATE failed',
      );
      // No abortamos — consume puede seguir intentándolo.
    }
  }

  const defaultCount   = config.readCount   ?? DEFAULT_READ_COUNT;
  const defaultBlock   = config.blockMs     ?? DEFAULT_BLOCK_MS;
  const defaultIdleMs  = config.claimIdleMs ?? DEFAULT_CLAIM_IDLE_MS;

  const handle: ConsumerHandle = {
    workspaceId,
    groupName,
    consumerName,

    async consume(opts) {
      const count   = opts?.count   ?? defaultCount;
      const blockMs = opts?.blockMs ?? defaultBlock;
      try {
        // XREADGROUP GROUP group consumer COUNT n BLOCK ms STREAMS stream >
        const result = await redis.xreadgroup(
          'GROUP', groupName, consumerName,
          'COUNT', count,
          'BLOCK', blockMs,
          'STREAMS', stream, '>',
        );
        return parseReadResult(result);
      } catch (err: any) {
        busLogger.error(
          { err: err?.message, stream, groupName, consumerName },
          'event-bus: XREADGROUP failed',
        );
        return [];
      }
    },

    async ack(streamId) {
      try {
        await redis.xack(stream, groupName, streamId);
      } catch (err: any) {
        busLogger.warn(
          { err: err?.message, streamId },
          'event-bus: XACK failed — event may be redelivered',
        );
      }
    },

    async claimStale(opts) {
      const minIdleMs = opts?.minIdleMs ?? defaultIdleMs;
      const count     = opts?.count     ?? defaultCount;
      try {
        // Paso 1: XPENDING con IDLE filter para listar stale entries.
        // Formato: XPENDING stream group IDLE min-idle-ms - + count [consumer]
        const pending = await redis.xpending(
          stream, groupName,
          'IDLE', minIdleMs,
          '-', '+', count,
        );
        if (!Array.isArray(pending) || pending.length === 0) return [];

        const ids = pending
          .map((entry: any) => Array.isArray(entry) ? entry[0] : null)
          .filter((id: any): id is string => typeof id === 'string');
        if (ids.length === 0) return [];

        // Paso 2: XCLAIM los IDs para este consumer.
        const claimed = await redis.xclaim(
          stream, groupName, consumerName,
          minIdleMs,
          ...ids,
        );
        return parseClaimResult(claimed, stream);
      } catch (err: any) {
        busLogger.warn(
          { err: err?.message, stream, groupName },
          'event-bus: XPENDING/XCLAIM failed',
        );
        return [];
      }
    },

    async stop() {
      try {
        await redis.quit();
      } catch {
        // ignore — conn ya puede estar cerrada
      }
    },
  };

  return handle;
}

// ────────────────────────────────────────────────────────────────────
// PARSERS (ioredis responses → ConsumedEvent[])
// ────────────────────────────────────────────────────────────────────

/**
 * XREADGROUP devuelve:
 *   [ [streamName, [ [id, [k1, v1, k2, v2, ...]], ... ] ] ]
 * o null si timeout sin eventos.
 */
function parseReadResult(raw: any): ConsumedEvent[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const entries: ConsumedEvent[] = [];
  for (const stream of raw) {
    if (!Array.isArray(stream) || stream.length < 2) continue;
    const items = stream[1];
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      const parsed = parseStreamEntry(item);
      if (parsed) entries.push(parsed);
    }
  }
  return entries;
}

/**
 * XCLAIM devuelve simplemente [ [id, [k,v,...]], ... ].
 */
function parseClaimResult(raw: any, _stream: string): ConsumedEvent[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const entries: ConsumedEvent[] = [];
  for (const item of raw) {
    const parsed = parseStreamEntry(item);
    if (parsed) entries.push(parsed);
  }
  return entries;
}

/** Parsea `[id, [k1,v1,k2,v2,...]]` → ConsumedEvent. */
function parseStreamEntry(item: any): ConsumedEvent | null {
  if (!Array.isArray(item) || item.length < 2) return null;
  const streamId = item[0];
  const fields   = item[1];
  if (typeof streamId !== 'string' || !Array.isArray(fields)) return null;

  // El entry puede tener múltiples fields; nosotros solo usamos `data`.
  let data: string | null = null;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === 'data' && typeof fields[i + 1] === 'string') {
      data = fields[i + 1];
      break;
    }
  }
  if (!data) return null;

  let event: OntologyEvent;
  try {
    event = JSON.parse(data) as OntologyEvent;
  } catch {
    busLogger.warn({ streamId }, 'event-bus: entry data is not valid JSON — skipping');
    return null;
  }

  return { streamId, event, deliveryCount: 1 };
}
