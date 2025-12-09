// lib/monitoring/health-check.ts
/**
 * Health Check System
 * Provides health status for all webhook queues and workers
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
import type { Queue } from 'bullmq';

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  checks: {
    redis: HealthCheck;
    queues: Record<string, QueueHealthCheck>;
    overall: {
      healthy: number;
      degraded: number;
      unhealthy: number;
    };
  };
}

interface HealthCheck {
  status: 'healthy' | 'degraded' | 'unhealthy';
  message?: string;
  latency?: number;
}

interface QueueHealthCheck extends HealthCheck {
  metrics?: {
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
    completed: number;
  };
}

/**
 * Check Redis connection health
 */
async function checkRedisHealth(): Promise<HealthCheck> {
  try {
    const queue = getShopifyWebhooksQueue();
    const client = await queue.client;
    
    const startTime = Date.now();
    await client.ping();
    const latency = Date.now() - startTime;
    
    if (latency > 1000) {
      return {
        status: 'degraded',
        message: 'Redis responding slowly',
        latency,
      };
    }
    
    return {
      status: 'healthy',
      latency,
    };
  } catch (error) {
    return {
      status: 'unhealthy',
      message: error instanceof Error ? error.message : 'Redis connection failed',
    };
  }
}

/**
 * Check individual queue health
 */
async function checkQueueHealth(
  queue: Queue,
  queueName: string
): Promise<QueueHealthCheck> {
  try {
    const counts = await queue.getJobCounts();
    
    // Determine health status based on metrics
    let status: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
    let message: string | undefined;
    
    // Check for unhealthy conditions
    if (counts.failed && counts.failed > 100) {
      status = 'unhealthy';
      message = `Too many failed jobs: ${counts.failed}`;
    } else if (counts.failed && counts.failed > 50) {
      status = 'degraded';
      message = `High number of failed jobs: ${counts.failed}`;
    } else if (counts.waiting && counts.waiting > 1000) {
      status = 'degraded';
      message = `High number of waiting jobs: ${counts.waiting}`;
    }
    
    return {
      status,
      message,
      metrics: {
        waiting: counts.waiting || 0,
        active: counts.active || 0,
        delayed: counts.delayed || 0,
        failed: counts.failed || 0,
        completed: counts.completed || 0,
      },
    };
  } catch (error) {
    return {
      status: 'unhealthy',
      message: error instanceof Error ? error.message : 'Queue check failed',
    };
  }
}

/**
 * Perform comprehensive health check
 */
export async function performHealthCheck(): Promise<HealthStatus> {
  // Check Redis
  const redisHealth = await checkRedisHealth();
  
  // Check all queues
  const [shopifyHealth, slackHealth, gmailHealth, outlookHealth, metaHealth, persistenceHealth] =
    await Promise.all([
      checkQueueHealth(getShopifyWebhooksQueue(), QUEUE_NAMES.SHOPIFY_WEBHOOKS),
      checkQueueHealth(getSlackWebhooksQueue(), QUEUE_NAMES.SLACK_WEBHOOKS),
      checkQueueHealth(getGmailWebhooksQueue(), QUEUE_NAMES.GMAIL_WEBHOOKS),
      checkQueueHealth(getOutlookWebhooksQueue(), QUEUE_NAMES.OUTLOOK_WEBHOOKS),
      checkQueueHealth(getMetaWebhooksQueue(), QUEUE_NAMES.META_WEBHOOKS),
      checkQueueHealth(getPersistenceQueue(), QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY),
    ]);
  
  const queueHealths = {
    [QUEUE_NAMES.SHOPIFY_WEBHOOKS]: shopifyHealth,
    [QUEUE_NAMES.SLACK_WEBHOOKS]: slackHealth,
    [QUEUE_NAMES.GMAIL_WEBHOOKS]: gmailHealth,
    [QUEUE_NAMES.OUTLOOK_WEBHOOKS]: outlookHealth,
    [QUEUE_NAMES.META_WEBHOOKS]: metaHealth,
    [QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY]: persistenceHealth,
  };
  
  // Count overall health
  const allChecks = [redisHealth, ...Object.values(queueHealths)];
  const overall = {
    healthy: allChecks.filter((c) => c.status === 'healthy').length,
    degraded: allChecks.filter((c) => c.status === 'degraded').length,
    unhealthy: allChecks.filter((c) => c.status === 'unhealthy').length,
  };
  
  // Determine overall status
  let overallStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
  if (overall.unhealthy > 0 || redisHealth.status === 'unhealthy') {
    overallStatus = 'unhealthy';
  } else if (overall.degraded > 0) {
    overallStatus = 'degraded';
  }
  
  return {
    status: overallStatus,
    timestamp: new Date().toISOString(),
    checks: {
      redis: redisHealth,
      queues: queueHealths,
      overall,
    },
  };
}

/**
 * Get simple health status for load balancers
 */
export async function getSimpleHealthStatus(): Promise<{
  status: 'ok' | 'error';
  timestamp: string;
}> {
  try {
    const health = await performHealthCheck();
    
    return {
      status: health.status === 'unhealthy' ? 'error' : 'ok',
      timestamp: health.timestamp,
    };
  } catch (error) {
    return {
      status: 'error',
      timestamp: new Date().toISOString(),
    };
  }
}
