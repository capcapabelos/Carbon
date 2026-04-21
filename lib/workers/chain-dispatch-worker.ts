// ═══════════════════════════════════════════════════════════════════
// lib/workers/chain-dispatch-worker.ts
//
// Fase 6.5 — BullMQ worker que consume CHAIN_DISPATCH.
//
// Flow por job
// ────────────
// 1. Lee payload (actionTypeId, userId, workspaceId, resolvedParams,
//    chainContext).
// 2. Resuelve credentials del target action_type para el user.
// 3. Construye `ExecuteRequest` con chain context inyectado en params
//    (__upstreamExecutionId, __rootExecutionId, __rootTraceId, __chainDepth).
// 4. Invoca `actionTypeWrapperExecutor.execute(request)` — el wrapper
//    (Fase 6.6) consume el chain context y persiste las cols nuevas.
// 5. Si el wrapper retorna !success → throw para que BullMQ haga retry.
//
// Errores no-retryables (PERMISSION_DENIED, INVALID_CREDENTIALS) se
// clasifican por Fase 3 error-classifier — si son permanentes, el
// wrapper emite `execution.failed` y nosotros lo dejamos como success
// del job (la ejecución ocurrió, aunque fallara semánticamente).
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { supabaseAdmin } from '@/lib/db/client';
import { getExecutor } from '@/lib/executors/registry';
import { getUserCredentials } from '@/lib/canvas/helper/credentials';
import {
  CHAIN_PARAM_UPSTREAM,
  CHAIN_PARAM_ROOT,
  CHAIN_PARAM_ROOT_TRACE,
  CHAIN_PARAM_DEPTH,
  type ChainContext,
} from '@/lib/chains';
import type { ExecuteRequest } from '@/lib/executors/types';

const LOG_PREFIX = '[CHAIN-DISPATCH]';

// ── Job payload ─────────────────────────────────────────────────────

export interface ChainDispatchJobData {
  workspaceId:  string;
  userId:       string;                     // Clerk userId heredado del upstream
  triggerId:    string;                     // action_type id del trigger que matcheó
  targetActionTypeId: string;
  resolvedParams: Record<string, any>;      // params tras JSONata paramMapping
  chainContext: ChainContext;               // upstream/root/rootTrace/depth
  enqueuedAt:   string;
}

// ────────────────────────────────────────────────────────────────────
// PROCESSOR
// ────────────────────────────────────────────────────────────────────

async function processDispatchJob(job: Job<ChainDispatchJobData>): Promise<void> {
  const data = job.data;
  workerLogger.info(
    {
      jobId: job.id,
      triggerId: data.triggerId,
      target:    data.targetActionTypeId,
      depth:     data.chainContext.depth,
      root:      data.chainContext.rootExecutionId,
    },
    `${LOG_PREFIX} processing dispatch`,
  );

  // ── 1. Load action_type para conocer el service ──────────────────
  const { data: at, error: atErr } = await supabaseAdmin
    .from('action_types')
    .select('id, kind, operation, config, workspace_id, status')
    .eq('id', data.targetActionTypeId)
    .maybeSingle();

  if (atErr) throw new Error(`load action_type: ${atErr.message}`);
  if (!at)   throw new Error(`action_type ${data.targetActionTypeId} not found`);
  if ((at as any).status !== 'active') {
    workerLogger.warn(
      { target: data.targetActionTypeId, status: (at as any).status },
      `${LOG_PREFIX} target action_type not active — skipping`,
    );
    return;   // success (nothing to do), no retry
  }

  const service = (at as any).config?.service;
  if (!service || typeof service !== 'string') {
    // Kind='object'/'link' no tienen service externo — fine.
  }

  // ── 2. Resolver credentials si el service las requiere ───────────
  //    getUserCredentials maneja lookup por (userId, serviceType).
  //    Si no hay credenciales, el wrapper fallará con INVALID_CREDENTIALS
  //    (Fase 3) — visible en History como error row.
  let credentials: any = {};
  if (service) {
    try {
      credentials = (await getUserCredentials(data.userId, service, 'default')) ?? {};
    } catch (err: any) {
      workerLogger.warn(
        { err: err?.message, service, userId: data.userId },
        `${LOG_PREFIX} credentials lookup failed — proceeding with empty`,
      );
      credentials = {};
    }
  }

  // ── 3. Build ExecuteRequest con chain context inyectado ──────────
  const parameters: Record<string, any> = {
    ...data.resolvedParams,
    // Internal keys consumidos por el wrapper (Fase 6.6):
    __actionTypeId:          data.targetActionTypeId,
    __workspaceId:           data.workspaceId,
    [CHAIN_PARAM_UPSTREAM]:  data.chainContext.upstreamExecutionId,
    [CHAIN_PARAM_ROOT]:      data.chainContext.rootExecutionId,
    [CHAIN_PARAM_ROOT_TRACE]: data.chainContext.rootTraceId,
    [CHAIN_PARAM_DEPTH]:     data.chainContext.depth,
  };

  const request: ExecuteRequest = {
    resource:    (at as any).config?.resource  ?? '',
    operation:   (at as any).config?.operation ?? (at as any).operation ?? '',
    parameters,
    credentials,
    userId:      data.userId,
  };

  // ── 4. Invocar wrapper via registry ──────────────────────────────
  const executor = getExecutor('actiontype');
  if (!executor) {
    throw new Error('actiontype executor not registered');
  }

  const response = await executor.execute(request);

  // Si el wrapper reporta success=false, el job es exitoso igualmente
  // (la ejecución ocurrió, el error queda en action_type_executions).
  // Solo throw si hubo un error infraestructural que merece retry
  // (ver meta.phase para pistas).
  if (!response.success) {
    const phase = (response.meta as any)?.phase;
    if (phase === 'load' || phase === 'enqueue') {
      // load/enqueue failures son infra — retry.
      throw new Error(`wrapper failure in phase=${phase}: ${response.error}`);
    }
    // Semantic failure — ya persistido, NO retry.
    workerLogger.warn(
      { jobId: job.id, error: response.error, triggerId: data.triggerId },
      `${LOG_PREFIX} semantic wrapper failure — swallowed`,
    );
  }
}

// ────────────────────────────────────────────────────────────────────
// WORKER BOOTSTRAP
// ────────────────────────────────────────────────────────────────────

let worker: Worker<ChainDispatchJobData> | null = null;

export function startChainDispatchWorker(): Worker<ChainDispatchJobData> {
  if (worker) return worker;

  // Fase 7.1 — backpressure: `limiter` en el worker evita bursts que
  // saturen servicios downstream (Stripe, HubSpot, Slack). Default
  // 100 jobs/segundo por worker replica. Override vía env.
  const limiterMax = Number(process.env.CHAIN_DISPATCH_LIMITER_MAX ?? 100);
  const limiterDurationMs = Number(process.env.CHAIN_DISPATCH_LIMITER_DURATION_MS ?? 1_000);

  workerLogger.info(
    { limiterMax, limiterDurationMs },
    `${LOG_PREFIX} booting`,
  );
  worker = new Worker<ChainDispatchJobData>(
    QUEUE_NAMES.CHAIN_DISPATCH,
    async (job) => { await processDispatchJob(job); },
    {
      connection: createRedisConnection(),
      concurrency: Number(process.env.CHAIN_DISPATCH_CONCURRENCY ?? 5),
      limiter: { max: limiterMax, duration: limiterDurationMs },
    },
  );

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, `${LOG_PREFIX} job completed`);
  });
  worker.on('failed', (job, err) => {
    workerLogger.error(
      { jobId: job?.id, err: err.message, attempts: job?.attemptsMade },
      `${LOG_PREFIX} job failed`,
    );
  });
  worker.on('error', (err) => {
    workerLogger.error({ err: err.message }, `${LOG_PREFIX} worker error`);
  });

  return worker;
}

export async function stopChainDispatchWorker(): Promise<void> {
  if (!worker) return;
  workerLogger.info({}, `${LOG_PREFIX} stopping`);
  await worker.close();
  worker = null;
}
