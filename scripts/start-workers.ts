/**
 * Worker Process Launcher
 * Starts all background workers for webhook processing, AI analysis, and orchestration.
 * Usage: npm run workers
 */

import { Worker } from 'bullmq';
import {
  createShopifyWebhookWorker,
  shutdownShopifyWebhookWorker,
} from '../lib/workers/shopify-webhook-worker';
import {
  createSlackWebhookWorker,
} from '../lib/workers/slack-webhook-worker';
import {
  startGmailWebhookWorker,
} from '../lib/workers/gmail-webhook-worker';
import {
  startOutlookWebhookWorker,
} from '../lib/workers/outlook-webhook-worker';
import {
  createMetaWebhookWorker,
  shutdownMetaWebhookWorker,
} from '../lib/workers/meta-webhook-worker';
import {
  createPersistenceWorker,
  shutdownPersistenceWorker,
} from '../lib/workers/persistence-worker';
import {
  startOpportunityWorker,
} from '../lib/workers/opportunity-worker';
import {
  createBusinessProfileWorker,
} from '../lib/workers/business-profile-worker';

// 🚀 IMPORTACIONES DE ORQUESTACIÓN Y EJECUCIÓN
import {
  startOrchestratorWorker,
} from '../lib/workers/orchestrator-worker';
import {
  startWorkflowExecutionWorker,
} from '../lib/workers/execution-worker';

import { closeAllQueues } from '../lib/queues/definitions';
import { closeRedisConnection, checkRedisHealth } from '../lib/queues/redis';
import { workerLogger } from '../lib/logger';
import { initSentry } from '../lib/monitoring/sentry';
import { startMetricsCollection } from '../lib/monitoring/queue-metrics-collector';

// Store worker instances
const workers: Worker[] = [];
let metricsCollectionCleanup: (() => void) | null = null;

/**
 * Initialize and start all workers
 */
async function startWorkers(): Promise<void> {
  workerLogger.info('Starting all background workers...');

  try {
    // Initialize Sentry for error tracking
    workerLogger.info('Initializing Sentry...');
    initSentry();

    // Check Redis connection
    const redisHealthy = await checkRedisHealth();
    if (!redisHealthy) {
      throw new Error('Redis connection unhealthy');
    }

    workerLogger.info('Redis connection healthy');

    // Start metrics collection
    workerLogger.info('Starting metrics collection...');
    metricsCollectionCleanup = startMetricsCollection(15000); 

    // --- Ingestión Webhooks ---
    workerLogger.info('Starting Shopify webhook worker...');
    workers.push(createShopifyWebhookWorker());

    workerLogger.info('Starting Slack webhook worker...');
    workers.push(createSlackWebhookWorker());

    workerLogger.info('Starting Gmail webhook worker...');
    workers.push(startGmailWebhookWorker());

    workerLogger.info('Starting Outlook webhook worker...');
    workers.push(startOutlookWebhookWorker());

    workerLogger.info('Starting Meta webhook worker...');
    workers.push(createMetaWebhookWorker());

    // --- Capa de Inteligencia y Persistencia ---
    workerLogger.info('Starting Persistence worker (low-priority)...');
    workers.push(createPersistenceWorker());

    workerLogger.info('Starting Opportunity Evaluator worker (The Brain)...');
    workers.push(startOpportunityWorker());

    // 🚀 START ORCHESTRATOR BATCH (El Orquestador por tiempo)
    workerLogger.info('Starting Orchestrator Batch worker (The COO)...');
    workers.push(startOrchestratorWorker());

    // ⚡ START WORKFLOW EXECUTION (El Actuador asíncrono)
    workerLogger.info('Starting Workflow Execution worker (The Executor)...');
    workers.push(startWorkflowExecutionWorker());

    // --- Capa de Perfil y Contexto ---
    workerLogger.info('Starting Business Profile Sync worker...');
    workers.push(createBusinessProfileWorker());

    workerLogger.info(
      { workerCount: workers.length },
      'All workers started successfully'
    );

    // Log worker status every 60 seconds
    setInterval(async () => {
      for (const worker of workers) {
        const isPaused = await worker.isPaused();
        const isRunning = await worker.isRunning();
        
        workerLogger.info(
          {
            queue: worker.name,
            isRunning,
            isPaused,
          },
          'Worker status'
        );
      }
    }, 60000);

  } catch (error) {
    workerLogger.error(
      { error: error instanceof Error ? error.message : String(error) },
      'Failed to start workers'
    );
    await shutdown();
    process.exit(1);
  }
}

/**
 * Graceful shutdown
 */
async function shutdown(): Promise<void> {
  workerLogger.info('Shutting down workers...');

  try {
    if (metricsCollectionCleanup) {
      metricsCollectionCleanup();
    }

    await Promise.all(
      workers.map(async (worker) => {
        workerLogger.info({ queue: worker.name }, 'Closing worker...');
        
        if (worker.name.includes('shopify')) {
          await shutdownShopifyWebhookWorker(worker);
        } else if (worker.name.includes('meta')) {
          await shutdownMetaWebhookWorker(worker);
        } else if (worker.name.includes('persistence')) {
          await shutdownPersistenceWorker(worker);
        } else {
          // Slack, Gmail, Outlook, Opportunity, Profile Sync, Orchestrator y Execution usan close estándar
          await worker.close();
        }
        
        workerLogger.info({ queue: worker.name }, 'Worker closed');
      })
    );

    await closeAllQueues();
    await closeRedisConnection();

    workerLogger.info('All workers shut down successfully');
  } catch (error) {
    workerLogger.error(
      { error: error instanceof Error ? error.message : String(error) },
      'Error during shutdown'
    );
  }
}

// Signal handling
process.on('SIGTERM', async () => {
  workerLogger.info('SIGTERM received');
  await shutdown();
  process.exit(0);
});

process.on('SIGINT', async () => {
  workerLogger.info('SIGINT received');
  await shutdown();
  process.exit(0);
});

// Start process
workerLogger.info('Worker process starting...');
console.log('\n🚀 Starting StorelyAI Cluster...\n');
console.log('Ingestion:');
console.log('   - Shopify, Slack, Gmail, Outlook, Meta');
console.log('Intelligence:');
console.log('   - 🧠 Opportunity Evaluator (The Brain)');
console.log('   - 🎯 Orchestrator Batch (The COO) - 5min Window');
console.log('Execution:');
console.log('   - ⚡ Workflow Execution (The Executor)');
console.log('System:');
console.log('   - Persistence, Profile Sync');
console.log('\nPress Ctrl+C to stop\n');

startWorkers().catch(async (error) => {
  workerLogger.error({ error }, 'Failed to start workers');
  await shutdown();
  process.exit(1);
});