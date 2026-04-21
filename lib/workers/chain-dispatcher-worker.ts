// ═══════════════════════════════════════════════════════════════════
// lib/workers/chain-dispatcher-worker.ts
//
// Fase 6.5 — Orchestrator del event bus → dispatch pipeline.
//
// Responsabilidad
// ───────────────
// 1. Descubre workspaces con triggers activos.
// 2. Por workspace: crea un consumer de `storely:ontology:{ws}`
//    (grupo `chain-dispatcher`).
// 3. Loop de `consume → per evento: matchEvent → per match: loop-guard
//    → enqueue CHAIN_DISPATCH → ack`.
// 4. Periodic refresh (60s) del universo de workspaces + claimStale
//    (cada 30s) para recovery de events huérfanos.
//
// Patrón
// ──────
// Un proceso worker = N consumers (uno por workspace activo). Escala
// horizontal: múltiples replicas del worker comparten el grupo
// `chain-dispatcher` — consumer names únicos via hostname+pid.
//
// Nunca throws al consumer loop — errores se contabilizan + loggean.
// ═══════════════════════════════════════════════════════════════════

import { hostname } from 'os';
import { supabaseAdmin } from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { getChainDispatchQueue } from '@/lib/queues/definitions';
import { isEnabled } from '@/lib/config/feature-flags';
import {
  createConsumer,
  matchEvent,
  runLoopGuard,
  buildChildChainContext,
  type ConsumerHandle,
  type OntologyEvent,
  type ChainSeed,
} from '@/lib/chains';
import type { ChainDispatchJobData } from './chain-dispatch-worker';

const LOG_PREFIX    = '[CHAIN-DISPATCHER]';
const GROUP_NAME    = 'chain-dispatcher';
const REFRESH_MS    = 60_000;
const CLAIM_EVERY   = 30_000;
const CONSUMER_NAME = `${hostname()}-${process.pid}`;

// ── Fase 7.1 — backpressure ─────────────────────────────────────────
// Si la queue de dispatch acumula más de MAX_WAITING jobs pending,
// empezamos a shed events (sin ack, XPENDING los recoverá cuando el
// shed cese). Umbral configurable via env.
const CHAIN_DISPATCH_MAX_WAITING = (() => {
  const raw = process.env.CHAIN_DISPATCH_MAX_WAITING;
  const n = raw ? Number(raw) : 5_000;
  return Number.isFinite(n) && n > 0 ? n : 5_000;
})();
let lastWaitingCheck    = 0;
let lastWaitingValue    = 0;
const WAITING_SAMPLE_MS = 2_000;

async function isQueueOverloaded(): Promise<boolean> {
  const now = Date.now();
  if (now - lastWaitingCheck < WAITING_SAMPLE_MS) {
    return lastWaitingValue >= CHAIN_DISPATCH_MAX_WAITING;
  }
  try {
    const queue = getChainDispatchQueue();
    const waiting = await queue.getWaitingCount();
    lastWaitingValue = waiting;
    lastWaitingCheck = now;
    return waiting >= CHAIN_DISPATCH_MAX_WAITING;
  } catch (err: any) {
    workerLogger.warn({ err: err?.message }, `${LOG_PREFIX} getWaitingCount failed`);
    return false;   // fail-open: preferimos despachar a bloquear por error de métrica
  }
}

// ── State ───────────────────────────────────────────────────────────

interface ConsumerState {
  workspaceId: string;
  handle:      ConsumerHandle;
  running:     boolean;
  loopPromise: Promise<void> | null;
}

const consumers = new Map<string, ConsumerState>();
let   refreshTimer: ReturnType<typeof setInterval> | null = null;
let   stopping = false;

// ────────────────────────────────────────────────────────────────────
// BOOTSTRAP
// ────────────────────────────────────────────────────────────────────

export async function startChainDispatcherWorker(): Promise<void> {
  workerLogger.info({ consumerName: CONSUMER_NAME }, `${LOG_PREFIX} booting`);

  await refreshWorkspaces();
  refreshTimer = setInterval(() => {
    refreshWorkspaces().catch((err) => {
      workerLogger.error({ err: err?.message }, `${LOG_PREFIX} refresh failed`);
    });
  }, REFRESH_MS);
}

export async function stopChainDispatcherWorker(): Promise<void> {
  stopping = true;
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }

  workerLogger.info({ active: consumers.size }, `${LOG_PREFIX} stopping consumers`);
  const stops: Promise<void>[] = [];
  for (const state of consumers.values()) {
    state.running = false;
    if (state.loopPromise) stops.push(state.loopPromise.catch(() => {}));
    stops.push(state.handle.stop().catch(() => {}));
  }
  await Promise.all(stops);
  consumers.clear();
}

// ────────────────────────────────────────────────────────────────────
// WORKSPACE DISCOVERY
// ────────────────────────────────────────────────────────────────────

async function refreshWorkspaces(): Promise<void> {
  if (stopping) return;

  const { data, error } = await supabaseAdmin
    .from('action_types')
    .select('workspace_id')
    .eq('kind', 'trigger')
    .eq('status', 'active');

  if (error) {
    workerLogger.error({ err: error.message }, `${LOG_PREFIX} workspace discovery failed`);
    return;
  }

  const activeWorkspaces = new Set<string>();
  for (const r of data ?? []) {
    const ws = (r as any).workspace_id as string | undefined;
    if (ws) activeWorkspaces.add(ws);
  }

  // Start consumers para workspaces nuevos.
  for (const ws of activeWorkspaces) {
    if (!consumers.has(ws)) await startConsumerForWorkspace(ws);
  }

  // Stop consumers de workspaces que ya no tienen triggers.
  for (const [ws, state] of consumers) {
    if (!activeWorkspaces.has(ws)) {
      workerLogger.info({ workspaceId: ws }, `${LOG_PREFIX} stopping consumer (no triggers)`);
      state.running = false;
      await state.handle.stop().catch(() => {});
      consumers.delete(ws);
    }
  }
}

// ────────────────────────────────────────────────────────────────────
// PER-WORKSPACE CONSUMER LOOP
// ────────────────────────────────────────────────────────────────────

async function startConsumerForWorkspace(workspaceId: string): Promise<void> {
  try {
    const handle = await createConsumer({
      workspaceId,
      groupName:    GROUP_NAME,
      consumerName: CONSUMER_NAME,
    });

    const state: ConsumerState = { workspaceId, handle, running: true, loopPromise: null };
    consumers.set(workspaceId, state);

    workerLogger.info({ workspaceId }, `${LOG_PREFIX} consumer started`);
    state.loopPromise = consumerLoop(state);
  } catch (err: any) {
    workerLogger.error(
      { err: err?.message, workspaceId },
      `${LOG_PREFIX} failed to start consumer`,
    );
  }
}

async function consumerLoop(state: ConsumerState): Promise<void> {
  let lastClaim = Date.now();

  while (state.running && !stopping) {
    try {
      // Fase 7.1 — feature flag: si dispatcher está globalmente OFF,
      // ciclamos en idle sin consumir. XPENDING retained by Redis.
      if (!(await isEnabled('dispatcher_enabled'))) {
        await sleep(2_000);
        continue;
      }

      // Claim stale (PEL recovery) cada CLAIM_EVERY.
      if (Date.now() - lastClaim > CLAIM_EVERY) {
        const stale = await state.handle.claimStale();
        for (const ce of stale) await processEvent(state.workspaceId, ce.event, ce.streamId, state.handle);
        lastClaim = Date.now();
      }

      const events = await state.handle.consume();
      for (const ce of events) {
        if (!state.running || stopping) break;
        await processEvent(state.workspaceId, ce.event, ce.streamId, state.handle);
      }
    } catch (err: any) {
      workerLogger.error(
        { err: err?.message, workspaceId: state.workspaceId },
        `${LOG_PREFIX} consumer loop error — continuing`,
      );
      await sleep(1000);   // breathing room tras error
    }
  }
}

// ────────────────────────────────────────────────────────────────────
// EVENT PROCESSING
// ────────────────────────────────────────────────────────────────────

async function processEvent(
  workspaceId: string,
  event: OntologyEvent,
  streamId: string,
  consumer: ConsumerHandle,
): Promise<void> {
  try {
    // 1. Match triggers contra el evento.
    const { matches, candidates, filteredOut, evalErrors } = await matchEvent(event);
    if (candidates === 0 || matches.length === 0) {
      workerLogger.debug(
        { workspaceId, eventType: event.eventType, streamId, candidates, filteredOut, evalErrors },
        `${LOG_PREFIX} no matches`,
      );
      await consumer.ack(streamId);
      return;
    }

    // Fase 7.1 — backpressure: si CHAIN_DISPATCH está saturada,
    // NO ackeamos para que PEL/XCLAIM recupere el evento más tarde.
    // Deliberate: preferimos retrasar a overflow-ear BullMQ.
    if (await isQueueOverloaded()) {
      workerLogger.warn(
        { workspaceId, eventType: event.eventType, streamId, waiting: lastWaitingValue, threshold: CHAIN_DISPATCH_MAX_WAITING },
        `${LOG_PREFIX} dispatcher.backpressure — skipping ack (event will be reclaimed)`,
      );
      return;
    }

    workerLogger.info(
      {
        workspaceId, eventType: event.eventType, streamId,
        candidates, matched: matches.length, filteredOut, evalErrors,
      },
      `${LOG_PREFIX} dispatcher.matched`,
    );

    // 2. Seed del chain context — si el evento trae upstream execution,
    //    el child es depth+1; sino el child es root (depth=1).
    const chainSeed: ChainSeed = seedFromEvent(event);

    // 3. Per match: loop-guard + enqueue.
    let enqueued   = 0;
    let blocked    = 0;
    let enqueueErr = 0;

    for (const match of matches) {
      const childDepth = chainSeed.depth + 1;

      const guard = await runLoopGuard({
        depth:              childDepth,
        rootExecutionId:    chainSeed.rootExecutionId,
        targetActionTypeId: match.targetActionTypeId,
      });

      if (!guard.allowed) {
        blocked += 1;
        workerLogger.warn(
          {
            workspaceId, triggerId: match.triggerId,
            reason: guard.reason, depth: childDepth,
            rootExecutionId: chainSeed.rootExecutionId,
            targetActionTypeId: match.targetActionTypeId,
            cycleWith: guard.cycleWith,
          },
          `${LOG_PREFIX} ${guard.reason === 'max_depth' ? 'chain.max_depth' : 'chain.loop_blocked'}`,
        );
        continue;
      }

      // Build ChainContext del child.
      const childCtx = buildChildChainContext(chainSeed);

      // Enqueue CHAIN_DISPATCH job.
      try {
        const queue = getChainDispatchQueue();
        const payload: ChainDispatchJobData = {
          workspaceId:        workspaceId,
          userId:             event.executedBy ?? 'system',
          triggerId:          match.triggerId,
          targetActionTypeId: match.targetActionTypeId,
          resolvedParams:     match.resolvedParams,
          chainContext:       childCtx,
          enqueuedAt:         new Date().toISOString(),
        };
        await queue.add(`dispatch-${event.workspaceId}-${Date.now()}`, payload, {
          jobId: `${match.triggerId}-${streamId}`,   // dedupe per event+trigger
        });
        enqueued += 1;
      } catch (err: any) {
        enqueueErr += 1;
        workerLogger.error(
          { err: err?.message, triggerId: match.triggerId },
          `${LOG_PREFIX} enqueue failed`,
        );
      }
    }

    workerLogger.info(
      { workspaceId, eventType: event.eventType, streamId, enqueued, blocked, enqueueErr },
      `${LOG_PREFIX} dispatcher.fanout`,
    );

    // 4. ACK siempre — hayamos enqueueado o no, el evento fue procesado.
    //    Los fails quedan registrados en logs; NO reintentamos eternamente.
    await consumer.ack(streamId);
  } catch (err: any) {
    workerLogger.error(
      { err: err?.message, workspaceId, streamId, eventType: event.eventType },
      `${LOG_PREFIX} processEvent crashed — NOT acking (PEL will recover via XCLAIM)`,
    );
    // Intencional: sin ack → XPENDING + XCLAIM lo recuperará en otra
    // iteración. At-least-once delivery garantizada.
  }
}

/**
 * Construye el seed del chain a partir del evento. Si el evento trae
 * upstream execution, el seed refleja su posición; sino es root
 * sintético (depth=0, rootExecutionId=upstreamExecutionId si está,
 * sino string vacío → será regenerado por el wrapper).
 */
function seedFromEvent(event: OntologyEvent): ChainSeed {
  return {
    id:              event.upstreamExecutionId ?? '',
    actionTypeId:    event.actionTypeId        ?? '',
    workspaceId:     event.workspaceId,
    rootExecutionId: event.rootExecutionId     ?? event.upstreamExecutionId ?? '',
    rootTraceId:     event.rootTraceId,
    depth:           typeof event.depth === 'number' ? event.depth : 0,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
