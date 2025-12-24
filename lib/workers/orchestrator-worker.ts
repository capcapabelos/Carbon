import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import { askOrchestrator } from '@/lib/ai/clients/askOrchestrator';
import { updateWorkerHealth } from '@/lib/monitoring/metrics';

interface OrchestratorJobData {
  userId: string;
}

async function processOrchestration(job: Job<OrchestratorJobData>): Promise<void> {
  const { userId } = job.data;

  try {
    workerLogger.info({ userId, jobId: job.id }, "🧠 Batch window closed. Starting Orchestrator...");
    
    // Ejecución de la lógica estratégica
    const result = await askOrchestrator(userId);
    
    workerLogger.info({ userId, success: !!result }, "✅ Orchestration execution finished");

  } catch (error: any) {
    workerLogger.error({ error: error.message, userId }, "❌ Error in Orchestrator Worker");
    throw error; // Importante para que BullMQ gestione el reintento
  }
}

export function startOrchestratorWorker(): Worker {
  workerLogger.info(`📡 Iniciando Worker para la cola: ${QUEUE_NAMES.ORCHESTRATOR_BATCH}`);

  const worker = new Worker(
    QUEUE_NAMES.ORCHESTRATOR_BATCH,
    processOrchestration,
    {
      connection: getRedisConnection(),
      concurrency: parseInt(process.env.ORCHESTRATOR_WORKER_CONCURRENCY || '2', 10),
      // Esta opción ayuda a mover los jobs de delayed a waiting más rápido
      maxStalledCount: 1, 
    }
  );

  // --- EVENTOS DE MONITOREO ---
  
  worker.on('active', (job) => {
    workerLogger.info({ jobId: job.id }, "🚀 Job ha salido de DELAYED y ahora está ACTIVO");
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, "🏁 Job completado con éxito");
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, "Critical error in Orchestrator Worker");
    updateWorkerHealth('orchestrator-worker', QUEUE_NAMES.ORCHESTRATOR_BATCH, false);
  });

  updateWorkerHealth('orchestrator-worker', QUEUE_NAMES.ORCHESTRATOR_BATCH, true);
  
  return worker;
}

export default startOrchestratorWorker;