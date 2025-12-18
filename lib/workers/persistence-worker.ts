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
            operation: job.name === 'delete' ? 'DELETE' : 'UPSERT',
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

        // Inicializar cliente de Supabase con Service Role para saltar RLS
        const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        const table = job.data.table;
        const payload = job.data.record;

        workerLogger.info({ jobId: job.id, table }, 'Persisting record(s) to database');

        let res;

        // =======================================================================
        // 🚀 Lógica de Bifurcación: Manejar DELETE vs. UPSERT
        // =======================================================================
        if (job.name === 'delete') {
            let query = supabase.from(table).delete();
            
            // Aplicar las condiciones WHERE basadas en las llaves del payload
            Object.keys(payload).forEach(key => {
                query = query.eq(key, payload[key]);
            });

            res = await query;
            workerLogger.info({ jobId: job.id, table }, 'DELETE operation executed');

        } else {
            // Lógica UPSERT (Insertar o Actualizar)
            if (job.data.upsertKeys && job.data.upsertKeys.length > 0) {
                // Upsert con claves de conflicto específicas (ej. shop_domain, order_id)
                res = await supabase
                    .from(table)
                    .upsert(payload, { onConflict: job.data.upsertKeys.join(',') });
            } else {
                // Upsert por defecto basado en la Primary Key (id)
                res = await supabase.from(table).upsert(payload);
            }
            
            workerLogger.info({ jobId: job.id, table }, 'UPSERT operation executed');
        }

        // Verificar si Supabase devolvió un error
        if (res.error) {
            throw res.error;
        }

        await job.updateProgress(100);

        const durationSeconds = (Date.now() - startTime) / 1000;
        jobsProcessedCounter.inc({ integration: 'persistence', status: 'success' });
        jobDurationHistogram.observe({ integration: 'persistence' }, durationSeconds);

        workerLogger.info({ jobId: job.id, table }, 'Persistence job completed successfully');
    } catch (error: any) {
        const durationSeconds = (Date.now() - startTime) / 1000;
        jobsProcessedCounter.inc({ integration: 'persistence', status: 'failed' });
        jobDurationHistogram.observe({ integration: 'persistence' }, durationSeconds);
        
        // =======================================================================
        // 🛠️ MEJORA DE DIAGNÓSTICO: Ver el error real de la base de datos
        // =======================================================================
        const errorDetails = error?.message || error?.details || String(error);
        const errorCode = error?.code || 'DB_ERROR';

        workerLogger.error(
            {
                jobId: job.id,
                table: job.data?.table,
                code: errorCode,
                details: errorDetails,
                payload: job.data?.record, // <--- Esto te dirá qué datos están fallando
            },
            `Database Error: ${errorCode} - ${errorDetails}`
        );

        if (error instanceof Error) {
            captureWorkerError(error, {
                workerName: 'persistence-worker',
                queueName: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY,
                jobId: job.id,
            });
        }

        throw error; // Re-lanzar para que BullMQ gestione el reintento
    } finally {
        workerActiveJobsGauge.dec({ integration: 'persistence' });
        endTimer();
    }
}

const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: parseInt(process.env.PERSISTENCE_WORKER_CONCURRENCY || '5', 10),
};

export const createPersistenceWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, processPersistenceJob, workerOptions);

  worker.on('completed', (job) => {
    workerLogger.debug({ jobId: job.id }, 'Persistence job completed event');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error(
      { jobId: job?.id, error: err.message, attempts: job?.attemptsMade }, 
      'Persistence job failed after all attempts'
    );
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, 'Persistence worker critical error');
    updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, false);
    captureWorkerError(err as Error, { 
      workerName: 'persistence-worker', 
      queueName: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY 
    });
  });

  workerLogger.info(
    { queue: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, concurrency: workerOptions.concurrency }, 
    'Persistence worker started'
  );

  updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, true);
  setWorkerConcurrency('persistence-worker', workerOptions.concurrency || 1);

  const metricsPort = parseInt(process.env.METRICS_PORT || '9106', 10);
  startMetricsServer({ 
    port: metricsPort, 
    logger: workerLogger, 
    integrationName: 'persistence' 
  });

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