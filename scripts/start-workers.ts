// scripts/start-workers.ts
/**
 * Worker Process Launcher - UNIFIED
 * 
 * Inicia TODOS los workers:
 * - Webhook Workers (Shopify, Slack, Gmail, Outlook, Meta)
 * - Polling Workers (Oracle, MySQL, PostgreSQL, SQL Server, Supabase, DynamoDB, Box)
 * - Cloud API Workers (Cloudflare, HubSpot, Figma)
 * - Intelligence Workers (Opportunity, Orchestrator, Execution)
 * - System Workers (Persistence, Profile Sync)
 * 
 * v2.3: Added Cloudflare, HubSpot, Figma cloud API workers
 */

import { Worker } from 'bullmq';

// ============================================================================
// WEBHOOK WORKERS
// ============================================================================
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

// ============================================================================
// POLLING WORKERS (Databases)
// ============================================================================
import {
  createOraclePollingWorker,
  createMySQLPollingWorker,
  createPostgreSQLPollingWorker,
  createSupabasePollingWorker,
  createSQLServerPollingWorker,
  createDynamoDBPollingWorker,
} from '../lib/workers/polling';

import {
  createBoxPollingWorker,
} from '../lib/workers/polling/box-polling-worker';

// ============================================================================
// CLOUD API WORKERS (Cloudflare, HubSpot, Figma)
// ============================================================================
import {
  default as startCloudflareWorker,
} from '../lib/workers/cloudflare-worker';

import {
  default as startHubSpotWorker,
} from '../lib/workers/hubspot-worker';

import {
  default as startFigmaWorker,
} from '../lib/workers/figma-worker';

// ============================================================================
// INTELLIGENCE & SYSTEM WORKERS
// ============================================================================
import {
  createPersistenceWorker,
  shutdownPersistenceWorker,
} from '../lib/workers/persistence-worker';
import {
  startDataIngestionWorker as createOpportunityWorker,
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

// ============================================================================
// DATA INGESTION WORKER (Palantir)
// ============================================================================
import {
  startDataIngestionWorker,
} from '../lib/workers/data-ingestion-worker';

// ============================================================================
// POLLING SCHEDULER
// ============================================================================
import {
  startPollingScheduler,
  stopPollingScheduler,
} from '../lib/workers/polling/polling-scheduler';

// ============================================================================
// INFRASTRUCTURE
// ============================================================================
import { closeAllQueues } from '../lib/queues/definitions';
import { closeAllPollingQueues } from '../lib/queues/polling-definitions';
import { closeRedisConnection, checkRedisHealth } from '../lib/queues/redis';
import { workerLogger } from '../lib/logger';
import { initSentry } from '../lib/monitoring/sentry';
import { startMetricsCollection } from '../lib/monitoring/queue-metrics-collector';

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  // Métricas cada 2 minutos en prod
  METRICS_INTERVAL_MS: process.env.NODE_ENV === 'production' ? 120000 : 60000,
  
  // Status check cada 5 minutos
  STATUS_CHECK_INTERVAL_MS: 300000,
  
  // Feature flags
  DISABLE_STATUS_CHECK: process.env.DISABLE_WORKER_STATUS === 'true',
  DISABLE_METRICS: process.env.DISABLE_QUEUE_METRICS === 'true',
  
  // Polling workers (habilitar/deshabilitar individualmente)
  ENABLE_ORACLE_POLLING: process.env.ENABLE_ORACLE_POLLING === 'true',
  ENABLE_MYSQL_POLLING: process.env.ENABLE_MYSQL_POLLING === 'true',
  ENABLE_POSTGRESQL_POLLING: process.env.ENABLE_POSTGRESQL_POLLING === 'true',
  ENABLE_SQLSERVER_POLLING: process.env.ENABLE_SQLSERVER_POLLING === 'true',
  ENABLE_SUPABASE_POLLING: process.env.ENABLE_SUPABASE_POLLING === 'true',
  ENABLE_DYNAMODB_POLLING: process.env.ENABLE_DYNAMODB_POLLING === 'true',
  ENABLE_BOX_POLLING: process.env.ENABLE_BOX_POLLING === 'true',

  // Cloud API workers
  ENABLE_CLOUDFLARE_WORKER: process.env.ENABLE_CLOUDFLARE_WORKER !== 'false', // ON by default
  ENABLE_HUBSPOT_WORKER: process.env.ENABLE_HUBSPOT_WORKER !== 'false',       // ON by default
  ENABLE_FIGMA_WORKER: process.env.ENABLE_FIGMA_WORKER !== 'false',           // ON by default
  
  // Polling scheduler
  ENABLE_POLLING_SCHEDULER: process.env.ENABLE_POLLING_SCHEDULER === 'true',
  POLLING_SCHEDULER_CRON: process.env.POLLING_SCHEDULER_CRON || '* * * * *',
};

// ============================================================================
// WORKER STORAGE
// ============================================================================

const workers: Worker[] = [];
const pollingWorkers: any[] = [];
const cloudApiWorkers: Worker[] = [];
let metricsCollectionCleanup: (() => void) | null = null;
let statusIntervalId: NodeJS.Timeout | null = null;

// ============================================================================
// MAIN START FUNCTION
// ============================================================================

async function startWorkers(): Promise<void> {
  workerLogger.info('Starting all background workers...');

  try {
    // Initialize Sentry
    workerLogger.info('Initializing Sentry...');
    initSentry();

    // Check Redis
    const redisHealthy = await checkRedisHealth();
    if (!redisHealthy) {
      throw new Error('Redis connection unhealthy');
    }
    workerLogger.info('✅ Redis connection healthy');

    // Start metrics collection
    if (!CONFIG.DISABLE_METRICS) {
      workerLogger.info({ intervalMs: CONFIG.METRICS_INTERVAL_MS }, '📊 Starting metrics collection...');
      metricsCollectionCleanup = startMetricsCollection(CONFIG.METRICS_INTERVAL_MS);
    }

    // =========================================================================
    // WEBHOOK WORKERS
    // =========================================================================
    console.log('\n📥 Starting Webhook Workers...');
    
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

    // =========================================================================
    // POLLING WORKERS (Databases — condicionales)
    // =========================================================================
    console.log('\n🔄 Starting Polling Workers...');
    
    if (CONFIG.ENABLE_ORACLE_POLLING) {
      workerLogger.info('Starting Oracle polling worker...');
      const oracleWorker = createOraclePollingWorker();
      pollingWorkers.push(oracleWorker);
    }

    if (CONFIG.ENABLE_MYSQL_POLLING) {
      workerLogger.info('Starting MySQL polling worker...');
      const mysqlWorker = createMySQLPollingWorker();
      mysqlWorker.start();
      pollingWorkers.push(mysqlWorker);
    }

    if (CONFIG.ENABLE_POSTGRESQL_POLLING) {
      workerLogger.info('Starting PostgreSQL polling worker...');
      const pgWorker = createPostgreSQLPollingWorker();
      pgWorker.start();
      pollingWorkers.push(pgWorker);
    }

    if (CONFIG.ENABLE_SQLSERVER_POLLING) {
      workerLogger.info('Starting SQL Server polling worker...');
      const sqlserverWorker = createSQLServerPollingWorker();
      sqlserverWorker.start();
      pollingWorkers.push(sqlserverWorker);
    }

    if (CONFIG.ENABLE_SUPABASE_POLLING) {
      workerLogger.info('Starting Supabase polling worker...');
      const supabaseWorker = createSupabasePollingWorker();
      supabaseWorker.start();
      pollingWorkers.push(supabaseWorker);
    }

    if (CONFIG.ENABLE_DYNAMODB_POLLING) {
      workerLogger.info('Starting DynamoDB polling worker...');
      const dynamoWorker = createDynamoDBPollingWorker();
      dynamoWorker.start();
      pollingWorkers.push(dynamoWorker);
    }

    if (CONFIG.ENABLE_BOX_POLLING) {
      workerLogger.info('Starting Box polling worker...');
      const boxWorker = createBoxPollingWorker();
      boxWorker.start();
      pollingWorkers.push(boxWorker);
    }

    if (pollingWorkers.length === 0) {
      workerLogger.info('⏭️  No polling workers enabled (set ENABLE_*_POLLING=true to enable)');
    }

    // =========================================================================
    // CLOUD API WORKERS (always-on, lightweight BullMQ consumers)
    // =========================================================================
    console.log('\n☁️  Starting Cloud API Workers...');

    if (CONFIG.ENABLE_CLOUDFLARE_WORKER) {
      workerLogger.info('Starting Cloudflare worker...');
      cloudApiWorkers.push(startCloudflareWorker());
    }

    if (CONFIG.ENABLE_HUBSPOT_WORKER) {
      workerLogger.info('Starting HubSpot worker...');
      cloudApiWorkers.push(startHubSpotWorker());
    }

    if (CONFIG.ENABLE_FIGMA_WORKER) {
      workerLogger.info('Starting Figma worker...');
      cloudApiWorkers.push(startFigmaWorker());
    }

    if (cloudApiWorkers.length === 0) {
      workerLogger.info('⏭️  No cloud API workers enabled');
    }

    // =========================================================================
    // POLLING SCHEDULER
    // =========================================================================
    if (CONFIG.ENABLE_POLLING_SCHEDULER) {
      console.log('\n⏰ Starting Polling Scheduler...');
      workerLogger.info({ cron: CONFIG.POLLING_SCHEDULER_CRON }, 'Starting polling scheduler...');
      startPollingScheduler(CONFIG.POLLING_SCHEDULER_CRON);
    }

    // =========================================================================
    // INTELLIGENCE WORKERS
    // =========================================================================
    console.log('\n🧠 Starting Intelligence Workers...');
    
    workerLogger.info('Starting Persistence worker (low-priority)...');
    workers.push(createPersistenceWorker());

    workerLogger.info('Starting Data Ingestion worker (Palantir)...');
    workers.push(startDataIngestionWorker());

    workerLogger.info('Starting Opportunity Evaluator worker (The Brain)...');
    workers.push(createOpportunityWorker());

    workerLogger.info('Starting Orchestrator Batch worker (The COO)...');
    workers.push(startOrchestratorWorker());

    workerLogger.info('Starting Workflow Execution worker (The Executor)...');
    workers.push(startWorkflowExecutionWorker());

    // =========================================================================
    // SYSTEM WORKERS
    // =========================================================================
    console.log('\n⚙️  Starting System Workers...');
    
    workerLogger.info('Starting Business Profile Sync worker...');
    workers.push(createBusinessProfileWorker());

    // =========================================================================
    // SUMMARY
    // =========================================================================
    console.log('\n' + '='.repeat(60));
    workerLogger.info(
      { 
        webhookWorkers: workers.length,
        pollingWorkers: pollingWorkers.length,
        cloudApiWorkers: cloudApiWorkers.length,
        total: workers.length + pollingWorkers.length + cloudApiWorkers.length
      },
      '✅ All workers started successfully'
    );

    // Status heartbeat
    if (!CONFIG.DISABLE_STATUS_CHECK) {
      statusIntervalId = setInterval(() => {
        workerLogger.info(
          { 
            webhookWorkers: workers.length,
            pollingWorkers: pollingWorkers.length,
            cloudApiWorkers: cloudApiWorkers.length,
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

// ============================================================================
// SHUTDOWN
// ============================================================================

async function shutdown(): Promise<void> {
  workerLogger.info('Shutting down workers...');

  try {
    if (statusIntervalId) {
      clearInterval(statusIntervalId);
      statusIntervalId = null;
    }

    if (metricsCollectionCleanup) {
      metricsCollectionCleanup();
    }

    stopPollingScheduler();

    // Stop cloud API workers
    for (const worker of cloudApiWorkers) {
      workerLogger.info({ queue: worker.name }, 'Closing cloud API worker...');
      await worker.close();
    }

    for (const worker of pollingWorkers) {
      if (typeof worker.stop === 'function') {
        workerLogger.info({ service: worker.serviceType }, 'Stopping polling worker...');
        await worker.stop();
      } else if (typeof worker.close === 'function') {
        workerLogger.info('Stopping BullMQ polling worker...');
        await worker.close();
      }
    }

    await Promise.all(
      workers.map(async (worker) => {
        workerLogger.info({ queue: worker.name }, 'Closing webhook worker...');
        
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
    await closeAllPollingQueues();
    await closeRedisConnection();

    workerLogger.info('All workers shut down successfully');
  } catch (error) {
    workerLogger.error(
      { error: error instanceof Error ? error.message : String(error) },
      'Error during shutdown'
    );
  }
}

// ============================================================================
// SIGNAL HANDLING
// ============================================================================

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

// ============================================================================
// START
// ============================================================================

console.log('\n' + '='.repeat(60));
console.log('🚀 Starting StorelyAI Worker Cluster v2.3');
console.log('='.repeat(60));
console.log('\nWebhook Workers:');
console.log('   - Shopify, Slack, Gmail, Outlook, Meta');
console.log('\nPolling Workers (if enabled):');
console.log(`   - Oracle:     ${CONFIG.ENABLE_ORACLE_POLLING ? '✅' : '❌'}`);
console.log(`   - MySQL:      ${CONFIG.ENABLE_MYSQL_POLLING ? '✅' : '❌'}`);
console.log(`   - PostgreSQL: ${CONFIG.ENABLE_POSTGRESQL_POLLING ? '✅' : '❌'}`);
console.log(`   - SQL Server: ${CONFIG.ENABLE_SQLSERVER_POLLING ? '✅' : '❌'}`);
console.log(`   - Supabase:   ${CONFIG.ENABLE_SUPABASE_POLLING ? '✅' : '❌'}`);
console.log(`   - DynamoDB:   ${CONFIG.ENABLE_DYNAMODB_POLLING ? '✅' : '❌'}`);
console.log(`   - Box:        ${CONFIG.ENABLE_BOX_POLLING ? '✅' : '❌'}`);
console.log('\nCloud API Workers:');
console.log(`   - Cloudflare: ${CONFIG.ENABLE_CLOUDFLARE_WORKER ? '✅' : '❌'}`);
console.log(`   - HubSpot:    ${CONFIG.ENABLE_HUBSPOT_WORKER ? '✅' : '❌'}`);
console.log(`   - Figma:      ${CONFIG.ENABLE_FIGMA_WORKER ? '✅' : '❌'}`);
console.log('\nIntelligence:');
console.log('   - 📥 Data Ingestion (Palantir)');
console.log('   - 🧠 Opportunity Evaluator');
console.log('   - 🎯 Orchestrator Batch');
console.log('   - ⚡ Workflow Execution');
console.log('\nSystem:');
console.log('   - Persistence, Profile Sync');
console.log('\n📊 Metrics: Every 2 minutes');
console.log('💓 Heartbeat: Every 5 minutes');
console.log('\nPress Ctrl+C to stop\n');

startWorkers().catch(async (error) => {
  workerLogger.error({ error }, 'Failed to start workers');
  await shutdown();
  process.exit(1);
});