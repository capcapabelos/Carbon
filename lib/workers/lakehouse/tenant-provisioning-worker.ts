// lib/workers/lakehouse/tenant-provisioning-worker.ts
//
// Disparo INMEDIATO del alta de un inquilino. BullMQ glue únicamente — la
// lógica real vive en `lib/storage/tenant-provisioning.ts::provisionTenant`.
//
// Por qué existe además del barrido de tenant-bucket-scheduler.ts (cron cada
// 6h): ese cron nació para reparar altas a medias, y hoy es también el único
// disparador — así que una organización nueva podía esperar hasta 6h sin
// warehouse ni permisos. Este worker cubre el camino feliz (segundos, no
// horas); el cron se queda como red de reparación para los jobs que agoten
// sus 3 reintentos (Cloudflare caída, el propio worker redesplegándose, etc.).
//
// El webhook de Clerk (`handleOrgCreated`) encola aquí justo tras el upsert en
// `workspaces` — nunca llama a `provisionTenant` en su propio camino síncrono,
// que es justo la separación que pide la doctrina de AWS citada en
// tenant-provisioning.ts: el control plane no vive en código de cara al
// inquilino.

import { Worker, Job } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getTenantProvisioningQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { provisionTenant } from '@/lib/storage/tenant-provisioning';

const LOG = '[TenantProvisioningWorker]';

export interface TenantProvisioningJobData {
  workspaceId: string;
}

/**
 * Encola el alta inmediata de un inquilino. `jobId = workspaceId` — un
 * reintento de entrega del webhook de Clerk (Svix reintenta sobre `!2xx`) no
 * duplica el job mientras siga en cola; si ya se completó, un segundo intento
 * es un no-op barato porque `provisionTenant` es idempotente.
 */
export async function enqueueTenantProvisioning(data: TenantProvisioningJobData): Promise<void> {
  const queue = getTenantProvisioningQueue();
  await queue.add('provision', data, { jobId: data.workspaceId });
  workerLogger.info({ workspaceId: data.workspaceId }, `${LOG} job enqueued`);
}

let worker: Worker | null = null;

export function startTenantProvisioningWorker(): Worker {
  worker = new Worker(
    QUEUE_NAMES.TENANT_PROVISIONING,
    async (job: Job<TenantProvisioningJobData>) => {
      const result = await provisionTenant(job.data.workspaceId, 'webhook-immediate');
      // provisionTenant() NUNCA lanza — devuelve state:'failed' a propósito,
      // porque su otro llamante (el barrido) atiende a varios inquilinos y uno
      // roto no puede tumbar a los demás. Aquí sí hay que lanzar: es la única
      // forma de que BullMQ aplique los 3 reintentos con backoff en vez de
      // marcar el job como completado a pesar del fallo.
      if (result.state === 'failed') {
        throw new Error(result.error || 'provisionTenant failed without error message');
      }
      return result;
    },
    { connection: createRedisConnection(), concurrency: 4 },
  );
  worker.on('completed', (job) => workerLogger.info({ jobId: job.id, workspaceId: job.data.workspaceId }, `${LOG} alta completada`));
  worker.on('failed', (job, err) => workerLogger.error({ jobId: job?.id, workspaceId: job?.data.workspaceId, error: err?.message, attempt: job?.attemptsMade }, `${LOG} intento fallido`));
  workerLogger.info(`${LOG} Worker started (concurrency: 4)`);
  return worker;
}

export async function stopTenantProvisioningWorker(w?: Worker): Promise<void> {
  const target = w || worker;
  if (target) {
    await target.close();
    worker = null;
  }
}
