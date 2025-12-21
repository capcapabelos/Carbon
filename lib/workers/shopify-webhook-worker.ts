/**
 * Shopify Webhook Worker
 * Processes Shopify webhook events from the queue with:
 * - Retry logic
 * - Error handling
 * - Idempotency
 * - Comprehensive logging
 * - Monitoring & Observability
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateShopifyIdempotencyKey,
} from '@/lib/queues/idempotency';
import { createClient } from '@supabase/supabase-js'; 
import {
  recordWebhookProcessed,
  recordWebhookFailure,
  recordDuplicateWebhook,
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
import {
  captureWebhookError,
  captureWorkerError,
  addBreadcrumb,
} from '@/lib/monitoring/sentry';

/**
 * Shopify webhook event data structure
 */
interface ShopifyWebhookData {
  topic: string;
  shopDomain: string;
  webhookId: string | number;
  body: any;
  receivedAt: string;
  headers?: Record<string, string>;
}

/**
 * Process Shopify webhook event
 */
async function processShopifyWebhook(
  job: Job<ShopifyWebhookData>
): Promise<void> {
  const startTime = Date.now();
  const endTimer = startTimer('shopify-webhook-processing', {
    jobId: job.id,
    topic: job.data.topic,
  });

  try {
    workerActiveJobsGauge.inc({ integration: 'shopify' });
    
    addBreadcrumb(
      `Processing Shopify webhook: ${job.data.topic}`,
      'webhook',
      'info',
      {
        jobId: job.id,
        shopDomain: job.data.shopDomain,
        attempt: job.attemptsMade,
      }
    );

    workerLogger.info(
      {
        jobId: job.id,
        topic: job.data.topic,
        shopDomain: job.data.shopDomain,
        attempt: job.attemptsMade,
      },
      'Processing Shopify webhook'
    );

    if (job.attemptsMade > 0) {
      recordJobRetry(QUEUE_NAMES.SHOPIFY_WEBHOOKS, job.data.topic);
    }

    const jobCreatedAt = job.timestamp;
    const waitingTime = (Date.now() - jobCreatedAt) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.SHOPIFY_WEBHOOKS, waitingTime);

    const idempotencyKey = generateShopifyIdempotencyKey(
      job.data.topic,
      job.data.shopDomain,
      job.data.webhookId,
      job.data.receivedAt
    );

    const { isDuplicate } = await checkAndMarkProcessed(
      idempotencyKey,
      86400, // 24 hours
      {
        jobId: job.id,
        topic: job.data.topic,
        shopDomain: job.data.shopDomain,
      }
    );

    if (isDuplicate) {
      workerLogger.info(
        { jobId: job.id, idempotencyKey },
        'Duplicate Shopify webhook detected, skipping'
      );
      recordDuplicateWebhook('shopify', job.data.topic);
      return;
    }

    await routeShopifyWebhook(job.data);
    await job.updateProgress(100);

    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('shopify', job.data.topic, 'success', durationSeconds);
    jobsProcessedCounter.inc({ integration: 'shopify', status: 'success' });
    jobDurationHistogram.observe({ integration: 'shopify' }, durationSeconds);
    
    workerLogger.info(
      { jobId: job.id, topic: job.data.topic, duration: endTimer() },
      'Shopify webhook processed successfully'
    );
  } catch (error) {
    const durationSeconds = (Date.now() - startTime) / 1000;
    recordWebhookProcessed('shopify', job.data.topic, 'failed', durationSeconds);
    recordWebhookFailure('shopify', job.data.topic, error instanceof Error ? error.name : 'UnknownError');
    jobsProcessedCounter.inc({ integration: 'shopify', status: 'failed' });
    
    if (error instanceof Error) {
      captureWebhookError(error, {
        source: 'shopify',
        topic: job.data.topic,
        jobId: job.id,
        attempt: job.attemptsMade,
        shopDomain: job.data.shopDomain,
      });
    }
    
    throw error;
  } finally {
    workerActiveJobsGauge.dec({ integration: 'shopify' });
  }
}

/**
 * Route Shopify webhook to appropriate handler
 */
async function routeShopifyWebhook(data: ShopifyWebhookData): Promise<void> {
  const { topic, body, shopDomain } = data;

  switch (topic) {
    case 'orders/create':
      await handleOrderCreate(body, shopDomain);
      break;
    case 'orders/updated':
      await handleOrderUpdate(body, shopDomain);
      break;
    case 'orders/cancelled':
      await handleOrderCancel(body, shopDomain);
      break;
    case 'products/create':
      await handleProductCreate(body, shopDomain);
      break;
    case 'products/update':
      await handleProductUpdate(body, shopDomain);
      break;
    case 'products/delete':
      await handleProductDelete(body, shopDomain);
      break;
    case 'customers/create':
      await handleCustomerCreate(body, shopDomain);
      break;
    case 'customers/update':
      await handleCustomerUpdate(body, shopDomain);
      break;
    default:
      workerLogger.warn({ topic }, 'Unhandled Shopify webhook topic');
  }
}

/**
 * Handler: Order Create
 */
async function handleOrderCreate(body: any, shopDomain: string): Promise<void> {
  workerLogger.info({ shopDomain, orderId: body.id }, 'Processing order creation');

  await getPersistenceQueue().add('persist', {
    table: 'shopify_orders',
    record: {
      shop_domain: shopDomain,
      order_id: body.id,
      order_number: body.order_number,
      customer_id: body.customer?.id,
      total_price: body.total_price,
      currency: body.currency,
      financial_status: body.financial_status,
      fulfillment_status: body.fulfillment_status,
      order_data: body,
      created_at: body.created_at,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'order_id'],
  });

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order created');
}

/**
 * Handler: Order Update
 */
async function handleOrderUpdate(body: any, shopDomain: string): Promise<void> {
  workerLogger.info({ shopDomain, orderId: body.id }, 'Processing order update');

  await getPersistenceQueue().add('persist', {
    table: 'shopify_orders',
    record: {
      shop_domain: shopDomain,
      order_id: body.id,
      order_number: body.order_number,
      financial_status: body.financial_status,
      fulfillment_status: body.fulfillment_status,
      order_data: body,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'order_id'],
  });

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order update enqueued for persistence');
}

/**
 * Handler: Order Cancel
 */
async function handleOrderCancel(body: any, shopDomain: string): Promise<void> {
  workerLogger.info({ shopDomain, orderId: body.id }, 'Processing order cancellation');

  await getPersistenceQueue().add('persist', {
    table: 'shopify_orders',
    record: {
      shop_domain: shopDomain,
      order_id: body.id,
      order_number: body.order_number,
      cancelled_at: body.cancelled_at,
      cancel_reason: body.cancel_reason,
      financial_status: body.financial_status,
      fulfillment_status: body.fulfillment_status,
      order_data: body,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'order_id'],
  });

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order cancellation enqueued for persistence');
}

/**
 * Handler: Product Create
 */
async function handleProductCreate(body: any, shopDomain: string): Promise<void> {
  await getPersistenceQueue().add('persist', {
    table: 'shopify_products',
    record: {
      shop_domain: shopDomain,
      product_id: body.id,
      title: body.title,
      vendor: body.vendor,
      product_type: body.product_type,
      handle: body.handle,
      status: body.status,
      product_data: body,
      created_at: body.created_at,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'product_id'],
  });
}

/**
 * Handler: Product Update
 */
async function handleProductUpdate(body: any, shopDomain: string): Promise<void> {
  await getPersistenceQueue().add('persist', {
    table: 'shopify_products',
    record: {
      shop_domain: shopDomain,
      product_id: body.id,
      title: body.title,
      status: body.status,
      product_data: body,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'product_id'],
  });
}

/**
 * Handler: Product Delete
 */
async function handleProductDelete(body: any, shopDomain: string): Promise<void> {
  await getPersistenceQueue().add('delete', { 
    table: 'shopify_products',
    record: { 
      shop_domain: shopDomain,
      product_id: body.id,
    },
  });

  workerLogger.info({ shopDomain, productId: body.id }, 'Product deletion enqueued');
}

/**
 * Handler: Customer Create
 */
async function handleCustomerCreate(body: any, shopDomain: string): Promise<void> {
  await getPersistenceQueue().add('persist', {
    table: 'shopify_customers',
    record: {
      shop_domain: shopDomain,
      customer_id: body.id,
      email: body.email,
      first_name: body.first_name,
      last_name: body.last_name,
      orders_count: body.orders_count,
      total_spent: body.total_spent,
      customer_data: body,
      created_at: body.created_at,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'customer_id'],
  });
}

/**
 * Handler: Customer Update
 */
async function handleCustomerUpdate(body: any, shopDomain: string): Promise<void> {
  await getPersistenceQueue().add('persist', {
    table: 'shopify_customers',
    record: {
      shop_domain: shopDomain,
      customer_id: body.id,
      email: body.email,
      first_name: body.first_name,
      last_name: body.last_name,
      orders_count: body.orders_count,
      total_spent: body.total_spent,
      customer_data: body,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'customer_id'],
  });

  workerLogger.info({ shopDomain, customerId: body.id }, 'Customer update enqueued for persistence');
}

/**
 * Worker configuration
 */
const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: parseInt(process.env.SHOPIFY_WORKER_CONCURRENCY || '5', 10),
  limiter: {
    max: parseInt(process.env.SHOPIFY_WORKER_MAX_JOBS || '100', 10),
    duration: 1000,
  },
};

export const createShopifyWebhookWorker = (): Worker => {
  const worker = new Worker(
    QUEUE_NAMES.SHOPIFY_WEBHOOKS,
    processShopifyWebhook,
    workerOptions
  );

  setWorkerConcurrency('shopify-webhook-worker', workerOptions.concurrency || 5);
  updateWorkerHealth('shopify-webhook-worker', QUEUE_NAMES.SHOPIFY_WEBHOOKS, true);

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, 'Job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, 'Job failed');
  });

  workerLogger.info({ queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS }, 'Shopify worker started');

  startMetricsServer({
    port: parseInt(process.env.METRICS_PORT || '9100', 10),
    logger: workerLogger,
    integrationName: 'shopify',
  });

  return worker;
};

export const shutdownShopifyWebhookWorker = async (worker: Worker): Promise<void> => {
  workerLogger.info('Shutting down Shopify worker...');
  updateWorkerHealth('shopify-webhook-worker', QUEUE_NAMES.SHOPIFY_WEBHOOKS, false);
  try {
    await stopMetricsServer('shopify');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping metrics server');
  }
  await worker.close();
};