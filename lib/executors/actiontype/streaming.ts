// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/streaming.ts
//
// Tier-2 executor for action types that need to process data larger
// than fits in memory.  Consumes the underlying ServiceExecutor's
// `streamBatches` async iterator, processes each batch through the
// pure output-mapping pipeline, upserts to the ontology, and
// accumulates bounded sample + global counters.
//
// Pure orchestration — NO service-specific knowledge, NO DB
// writes beyond OT sync and progress updates.
// ═══════════════════════════════════════════════════════════════════

import type { ExecuteRequest, ServiceExecutor, StreamBatch } from '../types';
import { applyOutputMapping } from './mapping';
import { syncOutputToOntology } from './ot-sync';
import { updateProgress } from './persist';
import { logEvent, childSpan, type ExecutionContext } from '@/lib/observability';
import type {
  ActionTypeContext,
  LoadedActionType,
  OtSyncResult,
  ResolvedOutputItem,
} from './types';

// ── Config ────────────────────────────────────────────────────────

/**
 * Rows fetched per page from the service.
 *
 * 1000 aligns with the default PostgREST `max-rows` setting used by
 * Supabase hosted projects — above this they cap the response, which
 * would truncate batches.  Services with tighter caps (HubSpot: 100,
 * Airtable: 100) should ignore this and honour their own limit in
 * their executor.
 */
export const DEFAULT_PAGE_SIZE = 1000;
/**
 * Upper bound on items emitted downstream to the canvas.  Uncapped by
 * default to match the ergonomics of the regular service nodes (a
 * `getAll` returns every row).  Streaming still gives us bounded
 * memory during FETCH + per-batch OT sync + live progress — the only
 * reason to cap is to protect the browser/canvas when a user pulls
 * truly enormous datasets, which we can opt into per-action_type
 * later via `config.executionMode` overrides.
 */
export const DEFAULT_SAMPLE_CAP = Infinity;
/** How often to persist a progress snapshot (every N pages). */
export const DEFAULT_PROGRESS_INTERVAL = 2;

// ── Public API ────────────────────────────────────────────────────

export interface StreamingResult {
  /** Bounded preview of mapped items emitted to downstream nodes. */
  sampleItems: ResolvedOutputItem[];
  /** Aggregated OT sync result across all batches. */
  sync: OtSyncResult;
  /** Total rows returned by the service (null when service doesn't report). */
  totalRows: number | null;
  /** How many pages were consumed. */
  pagesProcessed: number;
  /** True when the consumer/signal interrupted the stream. */
  cancelled: boolean;
}

export interface StreamingOptions {
  pageSize?: number;
  sampleCap?: number;
  progressInterval?: number;
  persistRowId?: string | null;
  signal?: AbortSignal;
  /**
   * ExecutionContext para emitir eventos batch.* en el subsistema de
   * observabilidad. Si se omite, el streaming corre silencioso (path
   * legacy — sólo para callers sin context aún migrado).
   */
  obsContext?: ExecutionContext;
  /**
   * Fase 2 — idempotency key de la ejecución que dispara el stream.
   * Se propaga a cada batch ot-sync para escribir
   * `source_idempotency_key` en cada object row.
   */
  sourceIdempotencyKey?: string | null;
  /**
   * Fase 6 — chain lineage. Se propaga a cada batch ot-sync para que
   * los eventos `ontology.changed` emitidos lleven root+depth correctos.
   */
  rootExecutionId?: string | null;
  chainDepth?:      number;
}

/**
 * Sampling rate de eventos batch en streaming: emitimos batch.started
 * y batch.completed para las primeras N páginas, la última, y cada 1
 * de cada M en el medio. Evita 10k eventos en un pull de 10M filas.
 */
const BATCH_EVENT_HEAD_PAGES = 3;
const BATCH_EVENT_SAMPLE_EVERY = 10;

/**
 * Orchestrate a streaming read: pull batches from the service,
 * map → upsert → accumulate counters, with bounded memory.
 *
 * The result's `sampleItems` is the preview emitted to downstream
 * nodes in the canvas — capped so a million-row read doesn't blow
 * the output panel.  The OT `objects` table gets the FULL data.
 */
export async function runStreamingBatches(
  executor: ServiceExecutor,
  loaded: LoadedActionType,
  svcRequest: ExecuteRequest,
  ctx: ActionTypeContext,
  opts: StreamingOptions = {},
): Promise<StreamingResult> {
  if (!executor.streamBatches) {
    throw new Error(`Service "${loaded.config.service}" does not support streaming`);
  }

  const pageSize         = opts.pageSize         ?? DEFAULT_PAGE_SIZE;
  const sampleCap        = opts.sampleCap        ?? DEFAULT_SAMPLE_CAP;
  const progressInterval = opts.progressInterval ?? DEFAULT_PROGRESS_INTERVAL;
  const signal           = opts.signal;

  const aggregatedSync: OtSyncResult = { upserted: 0, updated: 0, skipped: 0, errors: [] };
  const sampleItems: ResolvedOutputItem[] = [];
  let totalRows: number | null = null;
  let pagesProcessed = 0;
  let cancelled = false;

  const start = Date.now();
  const iterable = executor.streamBatches(svcRequest, { pageSize, signal });
  const obs = opts.obsContext;

  try {
    for await (const batch of iterable) {
      if (signal?.aborted) { cancelled = true; break; }

      totalRows = batch.total ?? totalRows;
      pagesProcessed++;

      // ── Observabilidad: sampling adaptativo de batch events ──
      const shouldEmitBatchEvent =
        !!obs && (
          pagesProcessed <= BATCH_EVENT_HEAD_PAGES ||
          pagesProcessed % BATCH_EVENT_SAMPLE_EVERY === 0 ||
          !batch.hasMore // último siempre
        );

      const batchCtx = shouldEmitBatchEvent && obs ? childSpan(obs) : undefined;
      const batchStart = batchCtx ? Date.now() : 0;

      if (batchCtx) {
        await logEvent(batchCtx, 'batch.started', 'info', {
          page:     pagesProcessed,
          rowsInBatch: Array.isArray(batch.items) ? batch.items.length : 0,
          hasMore:  batch.hasMore,
          total:    batch.total ?? null,
        });
      }

      // ── Pure output mapping for this page ──
      const mapped = await applyOutputMapping(loaded, batch.items);

      // ── Accumulate downstream items (bounded by sampleCap) ──
      if (sampleCap === Infinity) {
        sampleItems.push(...mapped);
      } else if (sampleItems.length < sampleCap) {
        const room = sampleCap - sampleItems.length;
        sampleItems.push(...mapped.slice(0, room));
      }

      // ── Sync this batch to the ontology ──
      if (loaded.config.persistToOntology && mapped.length > 0) {
        const batchSync = await syncOutputToOntology(loaded, mapped, {
          workspaceId:          ctx.workspaceId,
          userId:               ctx.userId,
          sourceIdempotencyKey: opts.sourceIdempotencyKey ?? null,
          // Fase 6 — chain lineage completa.
          actionTypeId:         loaded.record.id,
          executionId:          opts.persistRowId ?? undefined,
          rootExecutionId:      opts.rootExecutionId ?? (opts.persistRowId ?? undefined),
          rootTraceId:          obs?.rootTraceId,
          depth:                typeof opts.chainDepth === 'number' ? opts.chainDepth : 0,
          obsContext:           obs,
        });
        aggregatedSync.upserted += batchSync.upserted;
        aggregatedSync.updated  += batchSync.updated;
        aggregatedSync.skipped  += batchSync.skipped;
        aggregatedSync.errors.push(...batchSync.errors);
      }

      if (batchCtx) {
        await logEvent(
          batchCtx,
          'batch.completed',
          'info',
          {
            page:            pagesProcessed,
            mappedItems:     mapped.length,
            upsertedRunning: aggregatedSync.upserted,
            updatedRunning:  aggregatedSync.updated,
            errorsRunning:   aggregatedSync.errors.length,
          },
          Date.now() - batchStart,
        );
      }

      // ── Best-effort progress ping ──
      if (opts.persistRowId && pagesProcessed % progressInterval === 0) {
        await updateProgress(opts.persistRowId, {
          pagesProcessed,
          itemsProduced:  aggregatedSync.upserted + aggregatedSync.updated + aggregatedSync.skipped,
          totalEstimated: totalRows,
          sync:           aggregatedSync,
          elapsedMs:      Date.now() - start,
        });
      }

      if (!batch.hasMore) break;
    }
  } catch (err: any) {
    // Surface the error as a sync error so the report reflects it —
    // but don't throw: partial progress is still valuable.
    aggregatedSync.errors.push({
      row: { __phase: 'stream' },
      error: err?.message || 'Streaming iterator failed',
    });

    if (obs) {
      await logEvent(obs, 'batch.failed', 'error', {
        page:   pagesProcessed,
        error:  err?.message || 'Streaming iterator failed',
      });
    }
  }

  return {
    sampleItems,
    sync: aggregatedSync,
    totalRows,
    pagesProcessed,
    cancelled,
  };
}

/**
 * Execution tier picker.
 *
 *   inline     → small, synchronous, returns all items in data
 *   streaming  → synchronous streaming, returns items from memory
 *   background → async BullMQ job, response returns a jobId
 *
 * Thresholds use the size probe when available, otherwise fall
 * back to the node-form heuristics (returnAll / limit).
 */
export type ExecutionTier = 'inline' | 'streaming' | 'background';

export interface TierDecision {
  tier: ExecutionTier;
  totalEstimated: number | null;
}

export function decideTier(
  loaded: LoadedActionType,
  params: Record<string, any>,
  probeTotal: number | null,
  thresholds: { streamAbove?: number; backgroundAbove?: number } = {},
): TierDecision {
  // Streaming is effectively unbounded in memory (we upsert per batch)
  // and completes in a single HTTP request.  Background tier adds real
  // value only when the job runs long enough that the client would
  // time out — we set it at 100k rows to leave mid-size pulls (10k–
  // 100k) on the synchronous path, which works out-of-the-box without
  // requiring the BullMQ worker to be running.
  const streamAbove     = thresholds.streamAbove     ?? 500;
  const backgroundAbove = thresholds.backgroundAbove ?? 100_000;

  // Writes never stream — they're one-shot service calls.
  if (loaded.direction === 'write') {
    return { tier: 'inline', totalEstimated: probeTotal };
  }

  // Explicit per-action override wins.
  const mode = (loaded.config as any).executionMode;
  if (mode === 'inline')     return { tier: 'inline',     totalEstimated: probeTotal };
  if (mode === 'streaming')  return { tier: 'streaming',  totalEstimated: probeTotal };
  if (mode === 'background') return { tier: 'background', totalEstimated: probeTotal };

  // Use the real total if the service gave us one.
  if (probeTotal !== null) {
    if (probeTotal > backgroundAbove) return { tier: 'background', totalEstimated: probeTotal };
    if (probeTotal > streamAbove)     return { tier: 'streaming',  totalEstimated: probeTotal };
    return { tier: 'inline', totalEstimated: probeTotal };
  }

  // Fallback — use node-form hints.
  if (params?.returnAll === true) return { tier: 'streaming', totalEstimated: null };
  const limit = typeof params?.limit === 'number' ? params.limit : null;
  if (limit && limit > backgroundAbove) return { tier: 'background', totalEstimated: null };
  if (limit && limit > streamAbove)     return { tier: 'streaming',  totalEstimated: null };

  return { tier: 'inline', totalEstimated: null };
}

/** @deprecated kept for callsite compatibility — use decideTier. */
export function shouldStream(
  loaded: LoadedActionType,
  params: Record<string, any>,
): boolean {
  const { tier } = decideTier(loaded, params, null);
  return tier === 'streaming';
}

// Re-export type for consumers
export type { StreamBatch };
