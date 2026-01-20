/**
 * Worker Process Launcher - OPTIMIZED FOR UPSTASH
 * Reduces Redis commands by 90%+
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
let statusIntervalId: NodeJS.Timeout | null = null;

// 🔧 CONFIGURACIÓN OPTIMIZADA PARA UPSTASH FREE TIER
const CONFIG = {
  // Intervalo de métricas: 2 minutos en prod (antes 15s)
  METRICS_INTERVAL_MS: process.env.NODE_ENV === 'production' ? 120000 : 60000,
  
  // Intervalo de status check: 5 minutos (antes 60s)
  STATUS_CHECK_INTERVAL_MS: 300000,
  
  // Deshabilitar status check completamente si es necesario
  DISABLE_STATUS_CHECK: process.env.DISABLE_WORKER_STATUS === 'true',
  
  // Deshabilitar métricas completamente si es necesario
  DISABLE_METRICS: process.env.DISABLE_QUEUE_METRICS === 'true',
};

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

    workerLogger.info('✅ Redis connection healthy');

    // 🔧 Start metrics collection with OPTIMIZED interval
    if (!CONFIG.DISABLE_METRICS) {
      workerLogger.info({ intervalMs: CONFIG.METRICS_INTERVAL_MS }, '📊 Starting optimized metrics collection...');
      metricsCollectionCleanup = startMetricsCollection(CONFIG.METRICS_INTERVAL_MS);
    } else {
      workerLogger.info('📊 Metrics collection DISABLED');
    }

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

    workerLogger.info('Starting Orchestrator Batch worker (The COO)...');
    workers.push(startOrchestratorWorker());

    workerLogger.info('Starting Workflow Execution worker (The Executor)...');
    workers.push(startWorkflowExecutionWorker());

    // --- Capa de Perfil y Contexto ---
    workerLogger.info('Starting Business Profile Sync worker...');
    workers.push(createBusinessProfileWorker());

    workerLogger.info(
      { workerCount: workers.length },
      '✅ All workers started successfully'
    );

    // 🔧 OPTIMIZED: Worker status check every 5 minutes (was 60s)
    // Solo logueamos el conteo, no consultamos cada worker individualmente
    if (!CONFIG.DISABLE_STATUS_CHECK) {
      statusIntervalId = setInterval(() => {
        // Solo log simple, sin consultar Redis
        workerLogger.info(
          { 
            activeWorkers: workers.length,
            timestamp: new Date().toISOString()
          },
          '💓 Workers heartbeat'
        );
      }, CONFIG.STATUS_CHECK_INTERVAL_MS);
    }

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
    // Clear intervals
    if (statusIntervalId) {
      clearInterval(statusIntervalId);
      statusIntervalId = null;
    }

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
console.log('\n🚀 Starting StorelyAI Cluster (OPTIMIZED FOR UPSTASH)...\n');
console.log('Ingestion:');
console.log('   - Shopify, Slack, Gmail, Outlook, Meta');
console.log('Intelligence:');
console.log('   - 🧠 Opportunity Evaluator (The Brain)');
console.log('   - 🎯 Orchestrator Batch (The COO) - 5min Window');
console.log('Execution:');
console.log('   - ⚡ Workflow Execution (The Executor)');
console.log('System:');
console.log('   - Persistence, Profile Sync');
console.log('\n📊 Metrics: Every 2 minutes (optimized)');
console.log('💓 Heartbeat: Every 5 minutes');
console.log('\nPress Ctrl+C to stop\n');

startWorkers().catch(async (error) => {
  workerLogger.error({ error }, 'Failed to start workers');
  await shutdown();
  process.exit(1);
});