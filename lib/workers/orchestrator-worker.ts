/**
 * Pattern Discovery Worker (Palantir Edition)
 * 
 * Triggered when:
 * 1. Batch threshold reached (X signals acumulados)
 * 2. Time-based (cada N horas, analizar lo que hay)
 * 3. Manual trigger (usuario pide análisis)
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { askOrchestrator } from '@/lib/ai/clients/askOrchestrator';
import { updateWorkerHealth } from '@/lib/monitoring/metrics';

interface OrchestratorJobData {
  userId: string;
  signalCount?: number;
  triggerType: 'batch_threshold' | 'scheduled' | 'manual' | 'realtime';
}

async function processPatternDiscovery(job: Job<OrchestratorJobData>): Promise<void> {
  const { userId, signalCount, triggerType } = job.data;

  try {
    workerLogger.info({ 
      userId, 
      jobId: job.id,
      signalCount,
      triggerType 
    }, "🧠 [ORCHESTRATOR] Starting Pattern Discovery...");
    
    const result = await askOrchestrator(userId, triggerType);
    
    workerLogger.info({ 
      userId, 
      success: result.success,
      patternsFound: result.patterns_found,
      workflowsCreated: result.workflows_created
    }, "✅ [ORCHESTRATOR] Pattern Discovery completed");

  } catch (error: any) {
    workerLogger.error({ 
      error: error.message, 
      userId,
      triggerType 
    }, "❌ Error in Pattern Discovery Worker");
    throw error;
  }
}

export function startOrchestratorWorker(): Worker {
  workerLogger.info(`📡 Starting Pattern Discovery Worker for queue: ${QUEUE_NAMES.ORCHESTRATOR_BATCH}`);

  const worker = new Worker(
    QUEUE_NAMES.ORCHESTRATOR_BATCH,
    processPatternDiscovery,
    {
      connection: getRedisConnection(),
      concurrency: parseInt(process.env.ORCHESTRATOR_WORKER_CONCURRENCY || '2', 10),
      maxStalledCount: 1, 
    }
  );

  // --- MONITORING EVENTS ---
  
  worker.on('active', (job) => {
    workerLogger.info({ 
      jobId: job.id,
      triggerType: job.data.triggerType 
    }, "🚀 Pattern Discovery job is now ACTIVE");
  });

  worker.on('completed', (job) => {
    workerLogger.info({ 
      jobId: job.id,
      userId: job.data.userId 
    }, "🏁 Pattern Discovery job completed");
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ 
      jobId: job?.id,
      error: err.message,
      userId: job?.data?.userId
    }, "❌ Pattern Discovery job failed");
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, "Critical error in Orchestrator Worker");
    updateWorkerHealth('orchestrator-worker', QUEUE_NAMES.ORCHESTRATOR_BATCH, false);
  });

  updateWorkerHealth('orchestrator-worker', QUEUE_NAMES.ORCHESTRATOR_BATCH, true);
  
  return worker;
}

export default startOrchestratorWorker;