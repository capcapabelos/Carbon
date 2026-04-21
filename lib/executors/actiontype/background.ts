// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/background.ts
//
// Tier-3 entry point: enqueues a streaming action type execution on
// the BullMQ `ACTION_TYPE_EXECUTION` queue so the HTTP request that
// triggered it can return immediately without blocking.
//
// Desde Fase 0 (observabilidad), el wrapper crea la fila de
// action_type_executions ANTES de llegar aquí, y pasa el rowId +
// ExecutionContext serializado. Aquí sólo encolamos; no duplicamos
// escrituras.
// ═══════════════════════════════════════════════════════════════════

import type { ResolvedCredentials } from '../types';
import type { LoadedActionType } from './types';
import { getActionTypeExecutionQueue } from '@/lib/queues/definitions';

// ── Job payload — MUST be serializable, lives in Redis ────────────

export interface ActionTypeJobData {
  actionTypeId: string;
  workspaceId: string;
  userId: string;
  executionRowId: string;

  /** Pre-resolved credentials.  Travel via Redis — same pattern as the
   *  canvas-execution-worker uses today. */
  credentials: ResolvedCredentials;

  /** Merged executor parameters (after input mapping + form params). */
  parameters: Record<string, any>;

  /** Estimated total from the size probe, if available. */
  totalEstimated: number | null;

  /**
   * Fase 1 — versión snapshotted en el momento del enqueue. Garantiza
   * que el worker procesa la misma config aunque el usuario edite el
   * action_type mientras el job espera en cola. El worker llama
   * `loadActionType(id, { versionId })` con este valor.
   */
  actionTypeVersionId?: string | null;
  actionTypeVersionNumber?: number | null;

  /**
   * Fase 2 — idempotency key snapshotted al enqueue. El worker lo
   * propaga al ExecutionContext (para events correlados) y al ot-sync
   * (para escribir `source_idempotency_key` en cada object row).
   */
  idempotencyKey?: string | null;

  /**
   * ExecutionContext serializado (v1). El worker lo deserializa con
   * `deserializeOrCreateRoot` para continuar emitiendo eventos con el
   * mismo trace_id que la request original. Opcional por compat con
   * jobs preexistentes — si falta, el worker crea un contexto raíz.
   */
  serializedContext?: string | null;

  enqueuedAt: string;
}

export interface BackgroundEnqueueResult {
  executionRowId: string | null;
  jobId: string | null;
  enqueued: boolean;
  error?: string;
}

/**
 * Encola un job sobre una fila de ejecución YA CREADA por el caller.
 *
 * El rowId debe venir del `beginExecution` que el wrapper ejecuta
 * upfront. Esto unifica el flujo (un solo begin por ejecución) y
 * evita races entre doble-insert.
 */
export async function enqueueBackgroundExecution(
  loaded: LoadedActionType,
  ctx: {
    executionRowId: string;
    workspaceId: string;
    userId: string;
    credentials: ResolvedCredentials;
    parameters: Record<string, any>;
    totalEstimated: number | null;
    serializedContext?: string | null;
    actionTypeVersionId?: string | null;
    actionTypeVersionNumber?: number | null;
    idempotencyKey?: string | null;
  },
): Promise<BackgroundEnqueueResult> {
  if (!ctx.executionRowId) {
    return {
      executionRowId: null,
      jobId: null,
      enqueued: false,
      error: 'enqueueBackgroundExecution requires executionRowId — caller must beginExecution first',
    };
  }

  try {
    const queue = getActionTypeExecutionQueue();
    const jobData: ActionTypeJobData = {
      actionTypeId:            loaded.record.id,
      workspaceId:             ctx.workspaceId,
      userId:                  ctx.userId,
      executionRowId:          ctx.executionRowId,
      credentials:             ctx.credentials,
      parameters:              ctx.parameters,
      totalEstimated:          ctx.totalEstimated,
      actionTypeVersionId:     ctx.actionTypeVersionId     ?? loaded.version?.id     ?? null,
      actionTypeVersionNumber: ctx.actionTypeVersionNumber ?? loaded.version?.number ?? null,
      idempotencyKey:          ctx.idempotencyKey ?? null,
      serializedContext:       ctx.serializedContext ?? null,
      enqueuedAt:              new Date().toISOString(),
    };
    // Fase 2 — jobId determinista si hay idempotency key. BullMQ rechaza
    // inserts duplicados con el mismo jobId mientras el job esté activo
    // o retenido, dando dedupe a nivel cola (complementa el UNIQUE DB).
    // Fallback al executionRowId (uuid, único) si no hay key.
    const jobId = ctx.idempotencyKey ?? ctx.executionRowId;
    const job = await queue.add(
      `action-type:${loaded.record.id}:${ctx.executionRowId}`,
      jobData,
      { jobId },
    );
    return {
      executionRowId: ctx.executionRowId,
      jobId: job.id ?? ctx.executionRowId,
      enqueued: true,
    };
  } catch (err: any) {
    return {
      executionRowId: ctx.executionRowId,
      jobId: null,
      enqueued: false,
      error: err?.message || 'Queue unavailable',
    };
  }
}
