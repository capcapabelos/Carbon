/**
 * Persistence Worker
 * Consumes low-priority persistence jobs and performs final DB writes (Supabase).
 * Includes: 
 * - 🚀 Emergency Auto-Pruning (Protección de memoria Redis)
 * - 🛡️ DB Latency Isolation
 * - 📊 Real-time Monitoring
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection, getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue } from '@/lib/queues/definitions';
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
  record: any;
  upsertKeys?: string[];
  source?: string;
}

/**
 * 🧹 EMERGENCY AUTO-PRUNING (Acción No Destructiva)
 * Si Redis supera el 85% de memoria, eliminamos los jobs completados 
 * para liberar RAM sin perder señales ni workflows pendientes.
 */
async function performEmergencyCleanup() {
    try {
        const redis = getRedisConnection();
        const info = await redis.info('memory');
        const used = parseInt(info.match(/used_memory:(\d+)/)?.[1] || '0');
        const total = parseInt(info.match(/maxmemory:(\d+)/)?.[1] || '0');

        // Umbral del 85% para tráfico extremo
        if (total > 0 && (used / total) > 0.85) {
            workerLogger.warn({ used, total }, '🚨 Redis memory high: Executing emergency pruning of completed jobs');
            const queue = getPersistenceQueue();
            
            // Limpiamos jobs completados hace más de 5 minutos
            // Esto es seguro porque el dato ya está en Supabase
            await queue.clean(5 * 60 * 1000, 10000, 'completed');
        }
    } catch (err) {
        workerLogger.error({ err }, 'Error during emergency cleanup');
    }
}

async function processPersistenceJob(job: Job<PersistenceJobData>): Promise<void> {
    const startTime = Date.now();
    const endTimer = startTimer('persistence-job', { jobId: job.id });

    try {
        workerActiveJobsGauge.inc({ integration: 'persistence' });

        // 🚀 MEJORA DE ESCALABILIDAD: Cada 100 jobs verificamos la salud de Redis
        if (parseInt(job.id!) % 100 === 0) {
            await performEmergencyCleanup();
        }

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
            throw new Error('Invalid persistence job payload: missing table or record');
        }

        const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        const table = job.data.table;
        const payload = job.data.record;

        workerLogger.info({ jobId: job.id, table }, 'Persisting record(s) to database');

        let res;

        if (job.name === 'delete') {
            let query = supabase.from(table).delete();
            Object.keys(payload).forEach(key => {
                query = query.eq(key, payload[key]);
            });
            res = await query;
        } else {
            if (job.data.upsertKeys && job.data.upsertKeys.length > 0) {
                res = await supabase
                    .from(table)
                    .upsert(payload, { onConflict: job.data.upsertKeys.join(',') });
            } else {
                res = await supabase.from(table).upsert(payload);
            }
        }

        if (res.error) throw res.error;

        await job.updateProgress(100);

        const durationSeconds = (Date.now() - startTime) / 1000;
        jobsProcessedCounter.inc({ integration: 'persistence', status: 'success' });
        jobDurationHistogram.observe({ integration: 'persistence' }, durationSeconds);

    } catch (error: any) {
        const durationSeconds = (Date.now() - startTime) / 1000;
        jobsProcessedCounter.inc({ integration: 'persistence', status: 'failed' });
        
        const errorDetails = error?.message || error?.details || String(error);
        const errorCode = error?.code || 'DB_ERROR';

        workerLogger.error(
            {
                jobId: job.id,
                table: job.data?.table,
                code: errorCode,
                details: errorDetails,
                payload: job.data?.record,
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

        throw error; 
    } finally {
        workerActiveJobsGauge.dec({ integration: 'persistence' });
        endTimer();
    }
}

const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  // A 20k eventos/seg, podrías subir esto a 20-50 si la CPU lo permite
  concurrency: parseInt(process.env.PERSISTENCE_WORKER_CONCURRENCY || '10', 10),
};

export const createPersistenceWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, processPersistenceJob, workerOptions);

  worker.on('failed', (job, err) => {
    workerLogger.error(
      { jobId: job?.id, error: err.message, attempts: job?.attemptsMade }, 
      'Persistence job failed after all attempts'
    );
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, 'Persistence worker critical error');
    updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, false);
  });

  updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, true);
  setWorkerConcurrency('persistence-worker', workerOptions.concurrency || 1);

  const metricsPort = parseInt(process.env.METRICS_PORT || '9106', 10);
  startMetricsServer({ port: metricsPort, logger: workerLogger, integrationName: 'persistence' });

  return worker;
};

export const shutdownPersistenceWorker = async (worker: Worker): Promise<void> => {
  workerLogger.info('Shutting down Persistence worker...');
  updateWorkerHealth('persistence-worker', QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, false);
  try { await stopMetricsServer('persistence'); } catch (e) {}
  await worker.close();
};

export default createPersistenceWorker;
