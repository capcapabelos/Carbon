// scripts/start-workers.ts
/**
 * Worker Process Launcher
 * Starts all background workers for webhook processing
 * Usage: npm run workers
 */

import { Worker } from 'bullmq';
import {
  createShopifyWebhookWorker,
  shutdownShopifyWebhookWorker,
} from '../lib/workers/shopify-webhook-worker';
import {
  createSlackWebhookWorker,
  shutdownSlackWebhookWorker,
} from '../lib/workers/slack-webhook-worker';
import { closeAllQueues } from '../lib/queues/definitions';
import { closeRedisConnection, checkRedisHealth } from '../lib/queues/redis';
import { workerLogger } from '../lib/logger';

// Store worker instances
const workers: Worker[] = [];

/**
 * Initialize and start all workers
 */
async function startWorkers(): Promise<void> {
  workerLogger.info('Starting webhook workers...');

  try {
    // Check Redis connection
    const redisHealthy = await checkRedisHealth();
    if (!redisHealthy) {
      throw new Error('Redis connection unhealthy');
    }

    workerLogger.info('Redis connection healthy');

    // Start Shopify webhook worker
    workerLogger.info('Starting Shopify webhook worker...');
    const shopifyWorker = createShopifyWebhookWorker();
    workers.push(shopifyWorker);

    // Start Slack webhook worker
    workerLogger.info('Starting Slack webhook worker...');
    const slackWorker = createSlackWebhookWorker();
    workers.push(slackWorker);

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
    // Close all workers
    await Promise.all(
      workers.map(async (worker) => {
        workerLogger.info({ queue: worker.name }, 'Closing worker...');
        
        if (worker.name.includes('shopify')) {
          await shutdownShopifyWebhookWorker(worker);
        } else if (worker.name.includes('slack')) {
          await shutdownSlackWebhookWorker(worker);
        } else {
          await worker.close();
        }
        
        workerLogger.info({ queue: worker.name }, 'Worker closed');
      })
    );

    // Close queues
    await closeAllQueues();

    // Close Redis connection
    await closeRedisConnection();

    workerLogger.info('All workers shut down successfully');
  } catch (error) {
    workerLogger.error(
      { error: error instanceof Error ? error.message : String(error) },
      'Error during shutdown'
    );
  }
}

/**
 * Handle process signals
 */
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

process.on('uncaughtException', async (error) => {
  workerLogger.error(
    { error: error.message, stack: error.stack },
    'Uncaught exception'
  );
  await shutdown();
  process.exit(1);
});

process.on('unhandledRejection', async (reason, promise) => {
  workerLogger.error(
    { reason, promise },
    'Unhandled promise rejection'
  );
  await shutdown();
  process.exit(1);
});

// Start workers
workerLogger.info('Worker process starting...');
console.log('\n🚀 Starting webhook workers...\n');
console.log('Workers:');
console.log('  - Shopify Webhook Worker');
console.log('  - Slack Webhook Worker');
console.log('\nPress Ctrl+C to stop\n');

startWorkers().catch(async (error) => {
  workerLogger.error({ error }, 'Failed to start workers');
  await shutdown();
  process.exit(1);
});
