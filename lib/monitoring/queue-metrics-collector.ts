// lib/monitoring/queue-metrics-collector.ts
/**
 * Queue Metrics Collector
 * Periodically collects metrics from BullMQ queues
 */

import {
  getShopifyWebhooksQueue,
  getSlackWebhooksQueue,
  getGmailWebhooksQueue,
  getOutlookWebhooksQueue,
  getMetaWebhooksQueue,
  getPersistenceQueue,
  QUEUE_NAMES,
} from '@/lib/queues/definitions';
import { updateQueueMetrics, updateRedisMemoryUsage } from './metrics';
import { queueLogger } from '@/lib/logger';
import type { Queue } from 'bullmq';

/**
 * Collect metrics from a single queue
 */
async function collectQueueMetrics(queue: Queue, queueName: string) {
  try {
    // Get job counts
    const counts = await queue.getJobCounts();
    
    updateQueueMetrics(queueName, {
      waiting: counts.waiting || 0,
      active: counts.active || 0,
      delayed: counts.delayed || 0,
      failed: counts.failed || 0,
    });
    
    queueLogger.debug(
      { queueName, counts },
      'Queue metrics collected'
    );
  } catch (error) {
    queueLogger.error(
      { error, queueName },
      'Failed to collect queue metrics'
    );
  }
}

/**
 * Collect Redis memory metrics
 */
async function collectRedisMetrics() {
  try {
    // Get a queue instance to access Redis
    const queue = getShopifyWebhooksQueue();
    const client = await queue.client;
    
    // Get Redis memory info
    const info = await client.info('memory');
    const usedMemoryMatch = info.match(/used_memory:(\d+)/);
    
    if (usedMemoryMatch) {
      const usedMemory = parseInt(usedMemoryMatch[1], 10);
      updateRedisMemoryUsage(usedMemory);
    }
  } catch (error) {
    queueLogger.error({ error }, 'Failed to collect Redis metrics');
  }
}

/**
 * Collect metrics from all queues
 */
export async function collectAllQueueMetrics() {
  try {
    // Collect metrics from all queues
    await Promise.all([
      collectQueueMetrics(
        getShopifyWebhooksQueue(),
        QUEUE_NAMES.SHOPIFY_WEBHOOKS
      ),
      collectQueueMetrics(
        getSlackWebhooksQueue(),
        QUEUE_NAMES.SLACK_WEBHOOKS
      ),
      collectQueueMetrics(
        getGmailWebhooksQueue(),
        QUEUE_NAMES.GMAIL_WEBHOOKS
      ),
      collectQueueMetrics(
        getOutlookWebhooksQueue(),
        QUEUE_NAMES.OUTLOOK_WEBHOOKS
      ),
      collectQueueMetrics(
        getMetaWebhooksQueue(),
        QUEUE_NAMES.META_WEBHOOKS
      ),
          collectQueueMetrics(
            getPersistenceQueue(),
            QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY
          ),
    ]);
    
    // Collect Redis metrics
    await collectRedisMetrics();
    
    queueLogger.debug('All queue metrics collected successfully');
  } catch (error) {
    queueLogger.error({ error }, 'Failed to collect all queue metrics');
  }
}

/**
 * Start periodic metrics collection
 */
export function startMetricsCollection(intervalMs = 15000) {
  queueLogger.info(
    { intervalMs },
    'Starting periodic queue metrics collection'
  );
  
  // Collect immediately
  collectAllQueueMetrics();
  
  // Then collect periodically
  const interval = setInterval(() => {
    collectAllQueueMetrics();
  }, intervalMs);
  
  // Return cleanup function
  return () => {
    clearInterval(interval);
    queueLogger.info('Stopped periodic queue metrics collection');
  };
}
