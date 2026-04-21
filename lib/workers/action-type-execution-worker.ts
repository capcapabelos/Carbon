/**
 * Action Type Execution Worker
 *
 * BullMQ consumer for the `ACTION_TYPE_EXECUTION` queue.  Picks up
 * Tier-3 jobs enqueued by the ActionType wrapper when the dataset is
 * too large to run synchronously, drives the streaming pipeline
 * (fetch → map → OT sync) with bounded memory, and writes progress
 * into the pre-existing `action_type_executions` row so the UI can
 * poll it from the History tab.
 *
 * Fase 0 — observabilidad
 * ─────────────────────────
 * El worker deserializa el ExecutionContext que viene en el payload
 * (propagación cross-proc). Si falta o está corrupto, reconstruye
 * uno raíz con fallback seed. Emite `worker.started` / `worker.
 * completed` / `worker.failed` como eventos críticos y hace flushAll
 * antes de devolver — garantía punto-a-punto.
 */

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { getExecutor } from '@/lib/executors/registry';
import { loadActionType } from '@/lib/executors/actiontype/loader';
import { runStreamingBatches } from '@/lib/executors/actiontype/streaming';
import { finalizeExecution } from '@/lib/executors/actiontype/persist';
import {
  deserializeOrCreateRoot,
  withActionTypeVersion,
  withIdempotencyKey,
  logEvent,
  flushAll,
  type ExecutionContext,
} from '@/lib/observability';
import type {
  ActionTypeContext,
  ActionTypeExecutionReport,
} from '@/lib/executors/actiontype/types';
import type { ActionTypeJobData } from '@/lib/executors/actiontype/background';

const LOG_PREFIX = '[ACTION-TYPE-EXEC]';

// ============================================================================
// WORKER ENTRY POINT
// ============================================================================

async function processJob(job: Job<ActionTypeJobData>): Promise<void> {
  const data = job.data;
  const t0 = Date.now();

  // Fase 3.7 — awareness de retries a nivel JOB.
  // `attemptsMade` es el contador de intentos previos (0 = primera vez).
  // Si > 0 estamos en un retry automático de BullMQ.
  const attemptsMade = job.attemptsMade ?? 0;
  const totalAttempts = (job.opts.attempts as number | undefined) ?? 1;
  const isRetry = attemptsMade > 0;

  // ── Reconstruir ExecutionContext del payload ─────────────────────
  const { context: ctxObs, reconstructed, error: reconErr } = deserializeOrCreateRoot(
    data.serializedContext,
    {
      executionId:  data.executionRowId,
      workspaceId:  data.workspaceId,
      userId:       data.userId,
      actionTypeId: data.actionTypeId,
      source:       'worker',
    },
  );

  // Garantizar que en el worker siempre source='worker', executionId
  // apunta al rowId real, y version + idempotency key son los snapshotted
  // al enqueue (override del contexto serializado por si diferían).
  const workerCtx: ExecutionContext = withIdempotencyKey(
    withActionTypeVersion(
      Object.freeze({
        ...ctxObs,
        source:      'worker' as const,
        executionId: data.executionRowId,
      }),
      data.actionTypeVersionId ?? ctxObs.actionTypeVersionId ?? null,
    ),
    data.idempotencyKey ?? ctxObs.idempotencyKey ?? null,
  );

  await logEvent(workerCtx, 'worker.started', 'info', {
    actionTypeId:            data.actionTypeId,
    executionRowId:          data.executionRowId,
    totalEstimated:          data.totalEstimated,
    actionTypeVersionId:     data.actionTypeVersionId ?? null,
    actionTypeVersionNumber: data.actionTypeVersionNumber ?? null,
    idempotencyKey:          data.idempotencyKey ?? null,
    reconstructed,
    reconError:              reconErr,
    attemptsMade,
    totalAttempts,
    isRetry,
  });

  // Fase 3.7 — si este job es un retry de BullMQ, dejamos constancia
  // explícita. La idempotencia de Fase 2 garantiza que los side effects
  // de intentos previos no duplican (mismo key → beginExecution detecta
  // hit si el 1er attempt completó o está in-flight).
  if (isRetry) {
    await logEvent(workerCtx, 'worker.retry_attempt', 'warn', {
      attemptsMade,
      totalAttempts,
      failedReason: job.failedReason ?? null,
    });
  }

  workerLogger.info(
    { actionTypeId: data.actionTypeId, executionRowId: data.executionRowId, totalEstimated: data.totalEstimated, traceId: workerCtx.traceId, attemptsMade },
    `${LOG_PREFIX} picked up${isRetry ? ` (retry ${attemptsMade + 1}/${totalAttempts})` : ''}`,
  );

  // ── Load action_type record + OT schema ──
  // Fase 1: si el job trae un versionId snapshotted, cargamos ESA versión
  // (no la current). Así consistimos canvas→enqueue→ejecución aunque el
  // usuario haya editado el action type mientras el job estaba en cola.
  let loaded;
  try {
    loaded = await loadActionType(data.actionTypeId, {
      versionId: data.actionTypeVersionId ?? undefined,
    });
  } catch (err: any) {
    await logEvent(workerCtx, 'load.failed', 'error', { error: err?.message });
    await finalizeExecution(data.executionRowId, {
      workspaceId:             data.workspaceId,
      userId:                  data.userId,
      loaded:                  null,
      succeeded:               false,
      error:                   err?.message || 'Failed to load action type',
      report:                  makeEmptyReport(data, { totalMs: Date.now() - t0 }),
      traceId:                 workerCtx.traceId,
      rootTraceId:             workerCtx.rootTraceId,
      actionTypeVersionId:     data.actionTypeVersionId     ?? null,
      actionTypeVersionNumber: data.actionTypeVersionNumber ?? null,
      idempotencyKey:          data.idempotencyKey ?? null,
    });
    await logEvent(workerCtx, 'worker.failed', 'error', { phase: 'load', error: err?.message }, Date.now() - t0);
    await flushAll();
    throw err;
  }

  // ── Resolve the underlying service executor ──
  const executor = getExecutor(loaded.config.service);
  if (!executor || !executor.streamBatches) {
    const error = !executor
      ? `No executor registered for service "${loaded.config.service}"`
      : `Service "${loaded.config.service}" does not support streaming`;
    await logEvent(workerCtx, 'delegate.failed', 'error', { error });
    await finalizeExecution(data.executionRowId, {
      workspaceId:             data.workspaceId,
      userId:                  data.userId,
      loaded,
      succeeded:               false,
      error,
      report:                  makeEmptyReport(data, { totalMs: Date.now() - t0 }, loaded),
      traceId:                 workerCtx.traceId,
      rootTraceId:             workerCtx.rootTraceId,
      actionTypeVersionId:     loaded.version?.id     ?? data.actionTypeVersionId     ?? null,
      actionTypeVersionNumber: loaded.version?.number ?? data.actionTypeVersionNumber ?? null,
      idempotencyKey:          data.idempotencyKey ?? null,
    });
    await logEvent(workerCtx, 'worker.failed', 'error', { phase: 'delegate', error }, Date.now() - t0);
    await flushAll();
    throw new Error(error);
  }

  // ── Run the streaming pipeline ──
  const ctx: ActionTypeContext = {
    actionTypeId: data.actionTypeId,
    workspaceId:  data.workspaceId,
    userId:       data.userId,
  };

  const tSvc = Date.now();
  const streamResult = await runStreamingBatches(
    executor,
    loaded,
    {
      resource:   loaded.config.resource,
      operation:  loaded.config.operation,
      parameters: data.parameters,
      credentials: data.credentials,
      userId:     data.userId,
    },
    ctx,
    {
      persistRowId:         data.executionRowId,
      obsContext:           workerCtx,
      sourceIdempotencyKey: data.idempotencyKey ?? null,
    },
  );
  const serviceMs = Date.now() - tSvc;
  const totalMs   = Date.now() - t0;

  // ── Build final report ──
  const report: ActionTypeExecutionReport = {
    actionTypeId:    data.actionTypeId,
    templateVersion: (loaded.config.templateVersion as number | null) ?? null,
    service:         loaded.config.service,
    resource:        loaded.config.resource,
    operation:       loaded.config.operation,
    direction:       loaded.direction,
    validation:      { ok: true, errors: [], warnings: [] },
    inputParams:     data.parameters,
    serviceRequest:  {
      resource:  loaded.config.resource,
      operation: loaded.config.operation,
      params:    data.parameters,
    },
    serviceResponse: {
      success: true,
      data: {
        streamed:        true,
        totalRows:       streamResult.totalRows,
        pagesProcessed:  streamResult.pagesProcessed,
        cancelled:       streamResult.cancelled,
      },
    },
    otSync:  streamResult.sync,
    timing:  { validationMs: 0, serviceMs, syncMs: 0, totalMs },
  };

  const succeeded = streamResult.sync.errors.length === 0 && !streamResult.cancelled;

  await finalizeExecution(data.executionRowId, {
    workspaceId:             data.workspaceId,
    userId:                  data.userId,
    loaded,
    succeeded,
    error:                   streamResult.cancelled ? 'Cancelled' : null,
    report,
    traceId:                 workerCtx.traceId,
    rootTraceId:             workerCtx.rootTraceId,
    actionTypeVersionId:     loaded.version?.id     ?? data.actionTypeVersionId     ?? null,
    actionTypeVersionNumber: loaded.version?.number ?? data.actionTypeVersionNumber ?? null,
    idempotencyKey:          data.idempotencyKey ?? null,
  });

  await logEvent(
    workerCtx,
    succeeded ? 'worker.completed' : 'worker.failed',
    succeeded ? 'info' : 'error',
    {
      upserted:       streamResult.sync.upserted,
      updated:        streamResult.sync.updated,
      errors:         streamResult.sync.errors.length,
      pages:          streamResult.pagesProcessed,
      cancelled:      streamResult.cancelled,
      totalRows:      streamResult.totalRows,
      attemptsMade,
      isRetry,
    },
    totalMs,
  );

  // Fase 3.7 — señal explícita de "recovery" cuando un retry logra lo
  // que un intento previo no pudo. Diagnóstico directo: "este trabajo
  // habría fallado sin el retry automático del queue".
  if (succeeded && isRetry) {
    await logEvent(workerCtx, 'worker.retry_recovered', 'info', {
      attemptsMade,
      totalAttempts,
      totalMs,
    });
  }

  workerLogger.info(
    {
      actionTypeId:   data.actionTypeId,
      executionRowId: data.executionRowId,
      upserted:       streamResult.sync.upserted,
      updated:        streamResult.sync.updated,
      errors:         streamResult.sync.errors.length,
      pages:          streamResult.pagesProcessed,
      totalMs,
      traceId:        workerCtx.traceId,
    },
    `${LOG_PREFIX} finished`,
  );

  // Garantía punto-a-punto: flush antes de devolver el control a BullMQ
  await flushAll();
}

// ============================================================================
// BOOTSTRAP
// ============================================================================

let worker: Worker<ActionTypeJobData> | null = null;

export function startActionTypeExecutionWorker(): Worker<ActionTypeJobData> {
  if (worker) return worker;

  worker = new Worker<ActionTypeJobData>(
    QUEUE_NAMES.ACTION_TYPE_EXECUTION,
    processJob,
    {
      connection: createRedisConnection(),
      concurrency: 2,
      lockDuration: 5 * 60 * 1000, // 5 min — large pulls can take a while
    },
  );

  worker.on('ready',     () => workerLogger.info(`${LOG_PREFIX} ready`));
  worker.on('error',     (e) => workerLogger.error({ error: e.message }, `${LOG_PREFIX} error`));
  worker.on('failed',    (job, err) => workerLogger.error(
    { jobId: job?.id, error: err.message },
    `${LOG_PREFIX} job failed`,
  ));
  worker.on('completed', (job) => workerLogger.debug(
    { jobId: job.id },
    `${LOG_PREFIX} job completed`,
  ));

  return worker;
}

export async function stopActionTypeExecutionWorker(): Promise<void> {
  if (!worker) return;
  // Flush remanente antes de cerrar — mejor pérdida de 0 que parcial
  await flushAll().catch(() => {});
  await worker.close();
  worker = null;
}

// ============================================================================
// HELPERS
// ============================================================================

function makeEmptyReport(
  data: ActionTypeJobData,
  timing: { totalMs: number },
  loaded?: { config: { service: string; resource: string; operation: string; templateVersion?: number | null }; direction: 'read' | 'write' | 'readwrite' },
): ActionTypeExecutionReport {
  return {
    actionTypeId:    data.actionTypeId,
    templateVersion: loaded?.config.templateVersion ?? null,
    service:         loaded?.config.service  ?? '',
    resource:        loaded?.config.resource ?? '',
    operation:       loaded?.config.operation ?? '',
    direction:       loaded?.direction ?? 'read',
    validation:      { ok: false, errors: [], warnings: [] },
    inputParams:     data.parameters,
    serviceRequest:  { resource: '', operation: '', params: {} },
    serviceResponse: { success: false },
    otSync:          null,
    timing:          { validationMs: 0, serviceMs: 0, syncMs: 0, totalMs: timing.totalMs },
  };
}
