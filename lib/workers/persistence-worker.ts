/**
 * Persistence Worker
 * Consumes low-priority persistence jobs and performs final DB writes (Supabase)
 * This isolates DB latency from the high-priority ingestion workers.
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger, startTimer } from '@/lib/logger';
import { createClient } from '@supabase/supabase-js';
import {
  recordJobRetry,
  recordJobWaitingTime,
  updateWorkerHealth,
  setWorkerConcurrency,
  jobsProcessedCounter,
  jobDurationHistogram,
  workerActiveJobsGauge,
  startMetricsServer,
  stopMetricsServer,
} from '@/lib/monitoring/metrics';
import { captureWorkerError, addBreadcrumb } from '@/lib/monitoring/sentry';

interface PersistenceJobData {
  table: string;
  record: any; // single record or array
  upsertKeys?: string[]; // optional keys for upsert on conflict
  source?: string; // optional source label for metrics
}

async function processPersistenceJob(job: Job<PersistenceJobData>): Promise<void> {
    const startTime = Date.now();
    const endTimer = startTimer('persistence-job', { jobId: job.id });

    try {
        workerActiveJobsGauge.inc({ integration: 'persistence' });

        addBreadcrumb('Processing persistence job', 'persistence', 'info', {
            jobId: job.id,
            table: job.data.table,
            operation: job.name === 'delete' ? 'DELETE' : 'UPSERT', // Log de la operación
        });

        if (job.attemptsMade > 0) {
            recordJobRetry(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, job.data.table || 'unknown');
        }

        const waitingTime = (Date.now() - job.timestamp) / 1000;
        recordJobWaitingTime(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, waitingTime);

        if (!job.data || !job.data.table || !job.data.record) {
            const msg = 'Invalid persistence job payload: missing table or record';
            workerLogger.error({ jobId: job.id }, msg);
            throw new Error(msg);
        }

        const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        const table = job.data.table;
        const payload = job.data.record; // Contiene las claves para DELETE o los datos para UPSERT

        workerLogger.info({ jobId: job.id, table }, 'Persisting record(s)');

        let res;

        // =======================================================================
        // 🚀 Lógica de Bifurcación: Manejar DELETE vs. UPSERT
        // =======================================================================

        if (job.name === 'delete') {
            // Asumimos que para DELETE, el 'payload' contiene las claves de identificación (ej: {shop_domain: 'X', product_id: 'Y'})
            
            // Iniciar la consulta DELETE
            let query = supabase.from(table).delete();
            
            // Aplicar las condiciones WHERE basadas en el payload
            Object.keys(payload).forEach(key => {
                query = query.eq(key, payload[key]);
            });

            res = await query;
            workerLogger.info({ jobId: job.id, table }, 'DELETE operation executed');

        } else {
            // Lógica UPSERT (Insertar o Actualizar)

            if (job.data.upsertKeys && job.data.upsertKeys.length > 0) {
                res = await supabase.from(table).upsert(payload, { onConflict: job.data.upsertKeys.join(',') });
            } else {
                // Attempt upsert by default to be idempotent if client provided id
                res = await supabase.from(table).upsert(payload);
            }
            
            workerLogger.info({ jobId: job.id, table }, 'UPSERT operation executed');
        }

        // =======================================================================
        
        if (res.error) {
            throw res.error;
        }

        await job.updateProgress(100);

        const duration = endTimer();
        const durationSeconds = (Date.now() - startTime) / 1000;
        jobsProcessedCounter.inc({ integration: 'persistence', status: 'success' });
        jobDurationHistogram.observe({ integration: 'persistence' }, durationSeconds);

        workerLogger.info({ jobId: job.id, table, duration }, 'Persistence job completed');
    } catch (error) {
        const duration = endTimer();
        const durationSeconds = (Date.now() - startTime) / 1000;

        jobsProcessedCounter.inc({ integration: 'persistence', status: 'failed' });
        jobDurationHistogram.observe({ integration: 'persistence' }, durationSeconds);
        
        // =======================================================================
        // ✅ CORRECCIÓN CLAVE: Mejorar el logging del error de Supabase
        // =======================================================================
        const errorMessage = 
            (error as any)?.message || 
            (error as any)?.details || 
            String(error); 

        workerLogger.error(
            {
                jobId: job.id,
                table: job.data?.table,
                error: errorMessage,
                rawError: JSON.stringify(error), // Debug: para ver la estructura completa
            },
            'Error processing persistence job'
        );
        // =======================================================================

        if (error instanceof Error) {
            captureWorkerError(error, {
                workerName: 'persistence-worker',
                queueName: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY,
                jobId: job.id,
            });
        }

        throw error;
    } finally {
        workerActiveJobsGauge.dec({ integration: 'persistence' });
    }
}

const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: parseInt(process.env.PERSISTENCE_WORKER_CONCURRENCY || '5', 10),
};

export const createPersistenceWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, processPersistenceJob, workerOptions);

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, 'Persistence job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message, attempts: job?.attemptsMade }, 'Persistence job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, 'Persistence worker error');
    updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, false);
    captureWorkerError(err as Error, { workerName: 'persistence-worker', queueName: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY });
  });

  workerLogger.info({ queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, concurrency: workerOptions.concurrency }, 'Persistence worker started');

  updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, true);
  setWorkerConcurrency('persistence-worker', workerOptions.concurrency || 1);

  const metricsPort = parseInt(process.env.METRICS_PORT || '9106', 10);
  startMetricsServer({ port: metricsPort, logger: workerLogger, integrationName: 'persistence' });

  return worker;
};

export const shutdownPersistenceWorker = async (worker: Worker): Promise<void> => {
  workerLogger.info('Shutting down Persistence worker...');
  updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, false);
  try {
    await stopMetricsServer('persistence');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping persistence metrics server');
  }
  await worker.close();
  workerLogger.info('Persistence worker shut down');
};