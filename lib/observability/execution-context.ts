// ═══════════════════════════════════════════════════════════════════
// lib/observability/execution-context.ts
//
// Fase 0 — Creación, derivación y transporte del ExecutionContext.
//
// El ExecutionContext es el "DNA" que cada ejecución lleva encima:
// su trace, su span actual, su identidad (workspace/user/actionType),
// y su origen. Toda emisión de evento y toda persistencia se ancla a él.
//
// Diseño
// ──────
// 1) Inmutabilidad: los helpers nunca mutan el contexto; devuelven
//    copias shallow con los campos alterados. Evita bugs cuando el
//    mismo ctx se pasa a varias fases en paralelo.
//
// 2) Serialización: `serializeContext` / `deserializeContext` usan
//    JSON plano y validan con los guards de trace-ids. Así viajan
//    por BullMQ, HTTP headers, o cualquier transporte textual.
//
// 3) Hostname resolution: opcional, cached en module scope. Null en
//    runtimes que no lo exponen (edge functions). No crítico.
//
// 4) Sin dependencias de framework: puro TS + node:os. Reusable en
//    cualquier entorno.
// ═══════════════════════════════════════════════════════════════════

import { hostname as osHostname } from 'node:os';
import {
  generateTraceId,
  generateSpanId,
  isValidTraceId,
  isValidSpanId,
} from './trace-ids';
import type { EventSource, ExecutionContext } from './types';

// ── Hostname cache ─────────────────────────────────────────────────

let cachedHostname: string | null | undefined;

function resolveHostname(): string | null {
  if (cachedHostname !== undefined) return cachedHostname;
  try {
    cachedHostname = osHostname() || null;
  } catch {
    cachedHostname = null;
  }
  return cachedHostname;
}

// ── Seed types ─────────────────────────────────────────────────────

/**
 * Campos mínimos para crear un contexto raíz. Todos los identificadores
 * de correlación (trace/span/root) se generan aquí.
 */
export interface RootContextSeed {
  executionId: string;
  workspaceId: string;
  userId: string;
  actionTypeId: string;
  /** Fase 1 — versión snapshotted. Null si aún no resuelta. */
  actionTypeVersionId?: string | null;
  /** Fase 2 — idempotency key. Null si no aplica dedupe. */
  idempotencyKey?: string | null;
  source: EventSource;

  /** Override opcional de hostname (útil en tests). */
  hostname?: string | null;

  /** Payload upstream del workflow si existe. */
  upstreamItem?: Record<string, any>;
}

// ── Factory: root context ──────────────────────────────────────────

/**
 * Crea un ExecutionContext raíz. Genera trace-id y span-id nuevos;
 * rootTraceId = traceId por definición en el root.
 */
export function createRootContext(seed: RootContextSeed): ExecutionContext {
  const traceId = generateTraceId();
  return Object.freeze({
    traceId,
    spanId:              generateSpanId(),
    parentSpanId:        null,
    rootTraceId:         traceId,

    executionId:         seed.executionId,
    workspaceId:         seed.workspaceId,
    userId:              seed.userId,
    actionTypeId:        seed.actionTypeId,
    actionTypeVersionId: seed.actionTypeVersionId ?? null,
    idempotencyKey:      seed.idempotencyKey ?? null,

    source:              seed.source,
    hostname:            seed.hostname ?? resolveHostname(),

    upstreamItem:        seed.upstreamItem,
  });
}

/**
 * Fase 1 — devuelve un contexto inmutable con la versión asignada.
 * Útil para el patrón "creo ctx antes de tener la versión, rehidrato
 * cuando la resuelvo" del wrapper.
 */
export function withActionTypeVersion(
  ctx: ExecutionContext,
  actionTypeVersionId: string | null,
): ExecutionContext {
  return Object.freeze({ ...ctx, actionTypeVersionId });
}

/**
 * Fase 2 — rehidrata el contexto con el idempotency key tras computarlo.
 */
export function withIdempotencyKey(
  ctx: ExecutionContext,
  idempotencyKey: string | null,
): ExecutionContext {
  return Object.freeze({ ...ctx, idempotencyKey });
}

// ── Derivación: child span ─────────────────────────────────────────

/**
 * Crea un hijo del span actual: mismo trace, nuevo span-id, parent =
 * span anterior. El contexto devuelto es inmutable.
 *
 * Úsalo al entrar en una subfase que quieres trazar como span
 * propio (load, validate, delegate, etc.).
 */
export function childSpan(ctx: ExecutionContext): ExecutionContext {
  return Object.freeze({
    ...ctx,
    spanId:       generateSpanId(),
    parentSpanId: ctx.spanId,
  });
}

// ── Derivación: upstream item ──────────────────────────────────────

/**
 * Devuelve un contexto con upstreamItem nuevo, manteniendo correlación.
 */
export function withUpstream(
  ctx: ExecutionContext,
  upstreamItem: Record<string, any> | undefined,
): ExecutionContext {
  return Object.freeze({ ...ctx, upstreamItem });
}

// ── Transporte: serialización ──────────────────────────────────────

/**
 * Convierte un ExecutionContext en un string seguro para viajar por
 * BullMQ, HTTP headers, Redis, logs estructurados. NO incluye
 * upstreamItem (puede ser grande; se transporta por el payload del
 * job, no por el context).
 */
export function serializeContext(ctx: ExecutionContext): string {
  return JSON.stringify({
    v:    1,
    trc:  ctx.traceId,
    spn:  ctx.spanId,
    psp:  ctx.parentSpanId,
    rtr:  ctx.rootTraceId,
    eid:  ctx.executionId,
    wid:  ctx.workspaceId,
    uid:  ctx.userId,
    atid: ctx.actionTypeId,
    avid: ctx.actionTypeVersionId,  // Fase 1 — opcional backward-compat
    ik:   ctx.idempotencyKey,        // Fase 2 — opcional backward-compat
    src:  ctx.source,
    host: ctx.hostname,
  });
}

/**
 * Reconstruye un ExecutionContext desde su forma serializada.
 * Lanza si el shape es inválido — el caller debe manejar el catch,
 * típicamente creando un contexto raíz nuevo como fallback.
 */
export function deserializeContext(serialized: string): ExecutionContext {
  let parsed: any;
  try {
    parsed = JSON.parse(serialized);
  } catch (err) {
    throw new Error(`deserializeContext: invalid JSON: ${(err as Error).message}`);
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('deserializeContext: payload is not an object');
  }
  if (parsed.v !== 1) {
    throw new Error(`deserializeContext: unsupported version (${parsed.v})`);
  }

  // Validar shape crítico
  if (!isValidTraceId(parsed.trc)) throw new Error('deserializeContext: invalid traceId');
  if (!isValidSpanId(parsed.spn))  throw new Error('deserializeContext: invalid spanId');
  if (parsed.psp !== null && !isValidSpanId(parsed.psp)) {
    throw new Error('deserializeContext: invalid parentSpanId');
  }
  if (!isValidTraceId(parsed.rtr)) throw new Error('deserializeContext: invalid rootTraceId');

  if (typeof parsed.eid !== 'string' || !parsed.eid) {
    throw new Error('deserializeContext: invalid executionId');
  }
  if (typeof parsed.wid !== 'string' || !parsed.wid) {
    throw new Error('deserializeContext: invalid workspaceId');
  }
  if (typeof parsed.uid !== 'string') {
    throw new Error('deserializeContext: invalid userId');
  }
  if (typeof parsed.atid !== 'string' || !parsed.atid) {
    throw new Error('deserializeContext: invalid actionTypeId');
  }

  const validSources: EventSource[] = ['api', 'worker', 'canvas', 'background'];
  if (!validSources.includes(parsed.src)) {
    throw new Error(`deserializeContext: invalid source (${parsed.src})`);
  }

  // `avid` e `ik` son opcionales para compat con contextos pre-Fase 1/2
  // que todavía puedan estar encolados en BullMQ. Fallback a null.
  return Object.freeze({
    traceId:             parsed.trc,
    spanId:              parsed.spn,
    parentSpanId:        parsed.psp,
    rootTraceId:         parsed.rtr,
    executionId:         parsed.eid,
    workspaceId:         parsed.wid,
    userId:              parsed.uid,
    actionTypeId:        parsed.atid,
    actionTypeVersionId: typeof parsed.avid === 'string' || parsed.avid === null ? parsed.avid : null,
    idempotencyKey:      typeof parsed.ik   === 'string' || parsed.ik   === null ? parsed.ik   : null,
    source:              parsed.src,
    hostname:            parsed.host ?? null,
  });
}

// ── Adopción: linkear contexto hijo a un padre serializado ────────

/**
 * Crea un ExecutionContext que CONTINÚA el trace de un padre
 * serializado. Útil cuando una ejecución entra desde otro proceso
 * (canvas worker → action type, parent API → sub-action, etc.): el
 * hijo hereda traceId y rootTraceId, pero tiene su propia identidad
 * (executionId, actionTypeId, source).
 *
 * El span-id del hijo es NUEVO; parentSpanId = span-id del padre.
 * Esto produce un árbol de spans consistente cuando se visualiza en
 * un timeline W3C-compatible.
 *
 * Si `parentSerialized` es inválido, cae a `createRootContext` con
 * el childIdentity como seed y retorna `error` para observabilidad
 * del caller.
 */
export function adoptParentContext(
  parentSerialized: string,
  childIdentity: {
    executionId: string;
    workspaceId: string;
    userId: string;
    actionTypeId: string;
    /** Fase 1 — la versión es propia del hijo, no heredada del padre. */
    actionTypeVersionId?: string | null;
    /** Fase 2 — idempotency key es propio del hijo. */
    idempotencyKey?: string | null;
    source: EventSource;
    upstreamItem?: Record<string, any>;
  },
): { context: ExecutionContext; error?: string } {
  let parent: ExecutionContext;
  try {
    parent = deserializeContext(parentSerialized);
  } catch (err: any) {
    return {
      context: createRootContext(childIdentity),
      error:   err?.message ?? 'deserialization_failed',
    };
  }

  return {
    context: Object.freeze({
      traceId:             parent.traceId,
      spanId:              generateSpanId(),
      parentSpanId:        parent.spanId,
      rootTraceId:         parent.rootTraceId,
      executionId:         childIdentity.executionId,
      workspaceId:         childIdentity.workspaceId,
      userId:              childIdentity.userId,
      actionTypeId:        childIdentity.actionTypeId,
      actionTypeVersionId: childIdentity.actionTypeVersionId ?? null,
      idempotencyKey:      childIdentity.idempotencyKey     ?? null,
      source:              childIdentity.source,
      hostname:            parent.hostname,
      upstreamItem:        childIdentity.upstreamItem,
    }),
  };
}

// ── Convenience: deserialize con fallback a root ──────────────────

/**
 * Deserializa un contexto o crea uno nuevo si el input está ausente
 * o corrupto. Útil en workers donde queremos seguir ejecutando aún
 * si la propagación falló, pero dejando traza de que pasó.
 *
 * Retorna `[context, wasReconstructed]`. El flag permite al caller
 * emitir un `context.reconstructed` event con el seed original.
 */
export function deserializeOrCreateRoot(
  serialized: string | null | undefined,
  fallbackSeed: RootContextSeed,
): { context: ExecutionContext; reconstructed: boolean; error?: string } {
  if (!serialized) {
    return { context: createRootContext(fallbackSeed), reconstructed: true, error: 'absent' };
  }
  try {
    return { context: deserializeContext(serialized), reconstructed: false };
  } catch (err: any) {
    return {
      context:       createRootContext(fallbackSeed),
      reconstructed: true,
      error:         err?.message ?? 'deserialization_failed',
    };
  }
}
