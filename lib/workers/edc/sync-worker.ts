// lib/workers/edc/sync-worker.ts
/**
 * EDC Sync Worker — Fase 3 Iteración 3.
 *
 * Avanza la máquina de estados de `dataspace_transfers` consultando la
 * Management API del conector (vía `edcExecutor`, única fuente de payloads v4):
 *
 *   NEGOTIATING ──(FINALIZED)──▶ [inicia transfer] ──▶ TRANSFERRING
 *   TRANSFERRING ──(COMPLETED)──▶ COMPLETED  ⟶ hook Fase 4 (landing Iceberg)
 *   *            ──(TERMINATED)─▶ TERMINATED (+ error)
 *
 * El worker es idempotente por estado: cada tick lee la fila, avanza un paso y
 * se re-encola (delay) mientras no sea terminal. `consume` encola el primer job.
 *
 * `advanceTransfer(id)` es la lógica pura (testeable sin BullMQ); `processJob`
 * la envuelve y gestiona el reschedule. Wiring mirrors iceberg/sync-worker.ts.
 */
import { Queue, Worker, Job } from 'bullmq';
import { createRedisConnection, getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import supabaseAdmin from '@/lib/db/client';
import { workerLogger } from '@/lib/logger';
import { edcExecutor } from '@/lib/executors/services/edc.executor';
import { landConsumedTransfer } from '@/lib/dataspaces/lakehouse-landing';

const LOG = '[EdcSyncWorker]';
const TABLE = 'dataspace_transfers';
const POLL_DELAY_MS = 2000;
const TERMINAL = ['COMPLETED', 'TERMINATED', 'LANDED'];

export interface EdcSyncJobData {
  workspaceId: string;
  transferId: string;
}

// ── Cola local (peer del worker; no hay getter en definitions.ts) ──
let queue: Queue | null = null;
function dataspaceSyncQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAMES.DATASPACE_SYNC, {
      connection: getRedisConnection(),
      prefix: 'bull',
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: { age: 24 * 3600, count: 500 },
        removeOnFail: { age: 7 * 24 * 3600, count: 500 },
      },
    });
  }
  return queue;
}

/** Encola el seguimiento de un transfer (lo llama `consume`). */
export async function enqueueDataspaceSync(data: EdcSyncJobData): Promise<void> {
  await dataspaceSyncQueue().add('sync', data, { jobId: `dstransfer-${data.transferId}` });
}

// ── Helpers ──
const call = (resource: string, operation: string, parameters: any, credentials: any = {}) =>
  edcExecutor.execute({ resource, operation, parameters, credentials, userId: 'edc-sync-worker' });

async function patch(id: string, fields: Record<string, any>): Promise<void> {
  const { error } = await supabaseAdmin.from(TABLE).update(fields).eq('id', id);
  if (error) throw new Error(`update ${TABLE} ${id}: ${error.message}`);
}

/**
 * Avanza UN paso el transfer. Devuelve el estado resultante y si hay que
 * re-encolar (aún no terminal). Lógica pura — testeable sin BullMQ.
 */
export async function advanceTransfer(transferId: string): Promise<{ state: string; reschedule: boolean }> {
  const { data: row, error } = await supabaseAdmin
    .from(TABLE)
    .select('id, workspace_id, state, counterparty, asset_id, edc_negotiation_id, edc_agreement_id, edc_transfer_id, target_dataset_id, config, created_by')
    .eq('id', transferId)
    .single();
  if (error || !row) throw new Error(`transfer ${transferId} no encontrado: ${error?.message ?? 'null'}`);
  if (TERMINAL.includes(row.state)) return { state: row.state, reschedule: false };

  const cfg = row.config ?? {};
  const partner = { counterPartyId: cfg.counterPartyId, counterPartyAddress: row.counterparty, protocol: cfg.protocol };

  // ── NEGOTIATING: esperar FINALIZED → iniciar transfer ──
  if (row.state === 'NEGOTIATING') {
    const s = await call('contract', 'status', { negotiationId: row.edc_negotiation_id });
    if (!s.success) throw new Error(`contract:status: ${s.error}`);
    const st = s.data?.state;
    if (st === 'FINALIZED') {
      const agreementId = s.data.agreementId;
      const t = await call('transfer', 'initiate',
        { agreementId, dataDestination: cfg.dataDestination, transferType: cfg.transferType }, partner);
      if (!t.success) throw new Error(`transfer:initiate: ${t.error}`);
      await patch(transferId, { edc_agreement_id: agreementId, edc_transfer_id: t.data.transferId, state: 'TRANSFERRING' });
      workerLogger.info({ transferId, agreementId, transfer: t.data.transferId }, `${LOG} FINALIZED → TRANSFERRING`);
      return { state: 'TRANSFERRING', reschedule: true };
    }
    if (st === 'TERMINATED') {
      await patch(transferId, { state: 'TERMINATED', error: 'negotiation terminated' });
      return { state: 'TERMINATED', reschedule: false };
    }
    return { state: row.state, reschedule: true }; // sigue negociando
  }

  // ── TRANSFERRING: esperar COMPLETED ──
  if (row.state === 'TRANSFERRING') {
    const s = await call('transfer', 'status', { transferId: row.edc_transfer_id });
    if (!s.success) throw new Error(`transfer:status: ${s.error}`);
    const st = s.data?.state;
    if (st === 'COMPLETED') {
      // ── Fase 4: aterrizar el Parquet consumido como dataset Iceberg gobernado ──
      await patch(transferId, { state: 'LANDING' });
      try {
        const datasetId = await landConsumedTransfer({
          id: row.id,
          workspace_id: row.workspace_id,
          asset_id: row.asset_id,
          counterparty: row.counterparty,
          edc_transfer_id: row.edc_transfer_id,
          edc_agreement_id: row.edc_agreement_id ?? null,
          created_by: (row as any).created_by ?? null,
          config: cfg,
        });
        await patch(transferId, { state: 'LANDED', target_dataset_id: datasetId, error: null });
        workerLogger.info({ transferId, datasetId }, `${LOG} COMPLETED → LANDED (dataset ${datasetId})`);
        return { state: 'LANDED', reschedule: false };
      } catch (e: any) {
        // El transfer SÍ terminó; el landing es reintentable sin re-transferir.
        await patch(transferId, { state: 'COMPLETED', error: `landing: ${e?.message ?? e}`.slice(0, 500) });
        workerLogger.error({ transferId, error: e?.message }, `${LOG} transfer COMPLETED pero el landing falló`);
        return { state: 'COMPLETED', reschedule: false };
      }
    }
    if (st === 'TERMINATED') {
      await patch(transferId, { state: 'TERMINATED', error: 'transfer terminated' });
      return { state: 'TERMINATED', reschedule: false };
    }
    return { state: row.state, reschedule: true };
  }

  return { state: row.state, reschedule: false };
}

async function processJob(job: Job<EdcSyncJobData>): Promise<void> {
  const { transferId } = job.data;
  try {
    const { state, reschedule } = await advanceTransfer(transferId);
    if (reschedule) {
      await dataspaceSyncQueue().add('sync', job.data, { delay: POLL_DELAY_MS });
    }
    workerLogger.debug({ transferId, state, reschedule }, `${LOG} tick`);
  } catch (err: any) {
    workerLogger.error({ transferId, error: err?.message }, `${LOG} tick failed`);
    throw err; // BullMQ reintenta (attempts:5); avanzar es idempotente por estado
  }
}

// ── Lifecycle (mirrors iceberg/sync-worker.ts) ──
let worker: Worker | null = null;

export function startEdcSyncWorker(): Worker {
  worker = new Worker(
    QUEUE_NAMES.DATASPACE_SYNC,
    async (job: Job<EdcSyncJobData>) => processJob(job),
    { connection: createRedisConnection(), concurrency: 5 },
  );
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, error: err?.message }, `${LOG} job failed`));
  workerLogger.info(`${LOG} Worker started (concurrency: 5)`);
  return worker;
}

export async function stopEdcSyncWorker(w?: Worker): Promise<void> {
  const target = w || worker;
  if (target) { await target.close(); worker = null; }
  if (queue) { await queue.close(); queue = null; }
}
