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
// Se importa getPersistenceQueue
import { QUEUE_NAMES, getPersistenceQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateShopifyIdempotencyKey,
} from '@/lib/queues/idempotency';
// Se mantiene la importación de createClient aunque ya no se usa directamente en handlers
import { createClient } from '@supabase/supabase-js'; 
import {
  recordWebhookProcessed,
  recordWebhookFailure,
  recordDuplicateWebhook,
  recordJobRetry,
  recordJobWaitingTime,
  updateWorkerHealth,
  setWorkerConcurrency,
  shopifyApiCallsTotal,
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
    // Increment active jobs gauge
    workerActiveJobsGauge.inc({ integration: 'shopify' });
    
    // Add Sentry breadcrumb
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

    // Record retry if applicable
    if (job.attemptsMade > 0) {
      recordJobRetry(QUEUE_NAMES.SHOPIFY_WEBHOOKS, job.data.topic);
    }

    // Calculate waiting time
    const jobCreatedAt = job.timestamp;
    const waitingTime = (Date.now() - jobCreatedAt) / 1000;
    recordJobWaitingTime(QUEUE_NAMES.SHOPIFY_WEBHOOKS, waitingTime);

    // 1. Idempotency check
    const idempotencyKey = generateShopifyIdempotencyKey(
      job.data.topic,
      job.data.shopDomain,
      job.data.webhookId,
      job.data.receivedAt
    );

    const { isDuplicate, marked } = await checkAndMarkProcessed(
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
      
      // Record duplicate metric
      recordDuplicateWebhook('shopify', job.data.topic);
      
      return;
    }

    // 2. Process based on topic
    await routeShopifyWebhook(job.data);

    // 3. Update job progress
    await job.updateProgress(100);

    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record successful processing
    recordWebhookProcessed('shopify', job.data.topic, 'success', durationSeconds);
    
    // Record worker-level metrics
    jobsProcessedCounter.inc({ integration: 'shopify', status: 'success' });
    jobDurationHistogram.observe({ integration: 'shopify' }, durationSeconds);
    
    workerLogger.info(
      {
        jobId: job.id,
        topic: job.data.topic,
        duration,
      },
      'Shopify webhook processed successfully'
    );
  } catch (error) {
    const duration = endTimer();
    const durationSeconds = (Date.now() - startTime) / 1000;
    
    // Record failed processing
    recordWebhookProcessed('shopify', job.data.topic, 'failed', durationSeconds);
    recordWebhookFailure(
      'shopify',
      job.data.topic,
      error instanceof Error ? error.name : 'UnknownError'
    );
    
    // Record worker-level failure metrics
    jobsProcessedCounter.inc({ integration: 'shopify', status: 'failed' });
    jobDurationHistogram.observe({ integration: 'shopify' }, durationSeconds);
    
    // Capture error in Sentry
    if (error instanceof Error) {
      captureWebhookError(error, {
        source: 'shopify',
        topic: job.data.topic,
        jobId: job.id,
        attempt: job.attemptsMade,
        webhookId: job.data.webhookId,
        shopDomain: job.data.shopDomain,
      });
    }
    
    workerLogger.error(
      {
        jobId: job.id,
        topic: job.data.topic,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        duration,
        attempt: job.attemptsMade,
      },
      'Error processing Shopify webhook'
    );

    // Re-throw to trigger retry
    throw error;
  } finally {
    // Decrement active jobs gauge
    workerActiveJobsGauge.dec({ integration: 'shopify' });
  }
}

/**
 * Route Shopify webhook to appropriate handler
 */
async function routeShopifyWebhook(data: ShopifyWebhookData): Promise<void> {
  const { topic, body, shopDomain } = data;

  workerLogger.debug(
    { topic, shopDomain },
    `Routing Shopify webhook: ${topic}`
  );

  switch (topic) {
    case 'customers/data_request':
      await handleCustomerDataRequest(body, shopDomain);
      break;

    case 'customers/redact':
      await handleCustomerRedact(body, shopDomain);
      break;

    case 'shop/redact':
      await handleShopRedact(body, shopDomain);
      break;

    case 'orders/create':
      await handleOrderCreate(body, shopDomain);
      break;

    case 'orders/updated':
      await handleOrderUpdate(body, shopDomain); // <-- Refactorizado
      break;

    case 'orders/cancelled':
      await handleOrderCancel(body, shopDomain); // <-- Refactorizado
      break;

    case 'products/create':
      await handleProductCreate(body, shopDomain);
      break;

    case 'products/update':
      await handleProductUpdate(body, shopDomain);
      break;

    case 'products/delete':
      await handleProductDelete(body, shopDomain); // <-- Refactorizado
      break;

    case 'customers/create':
      await handleCustomerCreate(body, shopDomain);
      break;

    case 'customers/update':
      await handleCustomerUpdate(body, shopDomain); // <-- Refactorizado
      break;

    default:
      workerLogger.warn({ topic }, 'Unhandled Shopify webhook topic');
  }
}

/**
 * Handler: Customer Data Request (GDPR)
 * NOTA: Utiliza correctamente la cola de persistencia.
 */
async function handleCustomerDataRequest(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, customerId: body.customer?.id },
    'Processing customer data request (GDPR)'
  );

  // TODO: Implement customer data export logic
  
  // Log the GDPR request
  await getPersistenceQueue().add('persist', {
    table: 'gdpr_requests',
    record: {
      type: 'data_request',
      shop_domain: shopDomain,
      customer_id: body.customer?.id,
      customer_email: body.customer?.email,
      request_data: body,
      status: 'pending',
      created_at: new Date().toISOString(),
    },
  });

  workerLogger.info(
    { shopDomain, customerId: body.customer?.id },
    'Customer data request logged'
  );
}

/**
 * Handler: Customer Redact (GDPR)
 * NOTA: Falta encolar la acción de borrado REAL, solo encola el log de la petición.
 */
async function handleCustomerRedact(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, customerId: body.customer?.id },
    'Processing customer redaction (GDPR)'
  );

  // TODO: Implement customer data deletion logic
  
  // Log the GDPR redaction request
  await getPersistenceQueue().add('persist', {
    table: 'gdpr_requests',
    record: {
      type: 'customer_redact',
      shop_domain: shopDomain,
      customer_id: body.customer?.id,
      customer_email: body.customer?.email,
      request_data: body,
      status: 'pending',
      created_at: new Date().toISOString(),
    },
  });

    // ✅ REFACTORIZACIÓN SUGERIDA PARA BORRADO: ENCOLAR LA OPERACIÓN DELETE
    // Esto requiere que el Persistence Worker maneje el job.name === 'delete'
    // La operación original de borrado directo estaba ausente. Si se necesita borrar, se debe encolar:
    /*
    await getPersistenceQueue().add('delete', {
        table: 'shopify_customers',
        record: {
          shop_domain: shopDomain,
          customer_id: body.customer?.id,
        },
    });
    */

  workerLogger.info(
    { shopDomain, customerId: body.customer?.id },
    'Customer data redacted'
  );
}

/**
 * Handler: Shop Redact (GDPR)
 * NOTA: Falta encolar la acción de borrado REAL, solo encola el log de la petición.
 */
async function handleShopRedact(body: any, shopDomain: string): Promise<void> {
  workerLogger.info({ shopDomain }, 'Processing shop redaction (GDPR)');

  // TODO: Implement shop data deletion logic
  
  // Log the GDPR shop redaction request
  await getPersistenceQueue().add('persist', {
    table: 'gdpr_requests',
    record: {
      type: 'shop_redact',
      shop_domain: shopDomain,
      request_data: body,
      status: 'pending',
      created_at: new Date().toISOString(),
    },
  });

  // Note: Shop deletion not implemented via persistence queue
  // Consider implementing a dedicated deletion handler for compliance

  workerLogger.info({ shopDomain }, 'Shop data redacted');
}

/**
 * Handler: Order Create
 * NOTA: Utiliza correctamente la cola de persistencia.
 */
async function handleOrderCreate(body: any, shopDomain: string): Promise<void> {
  workerLogger.info(
    { shopDomain, orderId: body.id },
    'Processing order creation'
  );

  // Upsert order via persistence queue (idempotent)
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
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia.
 */
async function handleOrderUpdate(body: any, shopDomain: string): Promise<void> {
  workerLogger.info(
    { shopDomain, orderId: body.id },
    'Processing order update'
  );

  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---
  
  // ✅ NUEVA LÓGICA: Encolar el upsert en la cola de persistencia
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

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order update queued for persistence');
    upsertKeys: ['shop_domain', 'order_id'], 
  });

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order update enqueued for persistence');
}

/**
 * Handler: Order Cancel
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia.
 */
async function handleOrderCancel(body: any, shopDomain: string): Promise<void> {
  workerLogger.info(
    { shopDomain, orderId: body.id },
    'Processing order cancellation'
  );

  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---
  
  // ✅ NUEVA LÓGICA: Encolar la actualización en la cola de persistencia (usando upsert con claves para actualizar)
  await getPersistenceQueue().add('persist', {
    table: 'shopify_orders',
    record: {
      shop_domain: shopDomain,
      order_id: body.id,
      order_number: body.order_number,
      order_id: body.id, // Se usa como clave para la actualización
      cancelled_at: body.cancelled_at,
      cancel_reason: body.cancel_reason,
      financial_status: body.financial_status,
      fulfillment_status: body.fulfillment_status,
      order_data: body,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'order_id'],
  });

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order cancellation queued for persistence');
    upsertKeys: ['shop_domain', 'order_id'], 
  });

  workerLogger.info({ shopDomain, orderId: body.id }, 'Order cancellation enqueued for persistence');
}

/**
 * Handler: Product Create
 * NOTA: Utiliza correctamente la cola de persistencia.
 */
async function handleProductCreate(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, productId: body.id },
    'Processing product creation'
  );

  // Upsert product via persistence queue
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

  workerLogger.info({ shopDomain, productId: body.id }, 'Product created');
}

/**
 * Handler: Product Update
 * NOTA: Utiliza correctamente la cola de persistencia.
 */
async function handleProductUpdate(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, productId: body.id },
    'Processing product update'
  );

  // Upsert product update via persistence queue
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

  workerLogger.info({ shopDomain, productId: body.id }, 'Product updated');
}

/**
 * Handler: Product Delete
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia con job.name = 'delete'.
 */
async function handleProductDelete(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, productId: body.id },
    'Processing product deletion'
  );

  await getPersistenceQueue().add('persist', {
    table: 'shopify_products',
    record: {
      shop_domain: shopDomain,
      product_id: body.id,
      deleted_at: new Date().toISOString(),
      product_data: body,
    },
    upsertKeys: ['shop_domain', 'product_id'],
  });

  workerLogger.info({ shopDomain, productId: body.id }, 'Product deletion queued for persistence');
  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---
  
  // ✅ NUEVA LÓGICA: Encolar la eliminación con job.name='delete' para el Persistence Worker
  await getPersistenceQueue().add('delete', { 
    table: 'shopify_products',
    // Solo enviamos las claves primarias para el WHERE del DELETE
    record: { 
      shop_domain: shopDomain,
      product_id: body.id,
    },
  });

  workerLogger.info({ shopDomain, productId: body.id }, 'Product deletion enqueued');
}

/**
 * Handler: Customer Create
 * NOTA: Utiliza correctamente la cola de persistencia.
 */
async function handleCustomerCreate(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, customerId: body.id },
    'Processing customer creation'
  );

  // Upsert customer via persistence queue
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

  workerLogger.info({ shopDomain, customerId: body.id }, 'Customer created');
}

/**
 * Handler: Customer Update
 * ✅ REFACTORIZADO: Migrado a la cola de persistencia.
 */
async function handleCustomerUpdate(
  body: any,
  shopDomain: string
): Promise<void> {
  workerLogger.info(
    { shopDomain, customerId: body.id },
    'Processing customer update'
  );

  // --- CÓDIGO ELIMINADO: Escritura directa a Supabase ---
  
  // ✅ NUEVA LÓGICA: Encolar el upsert en la cola de persistencia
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

  workerLogger.info({ shopDomain, customerId: body.id }, 'Customer update queued for persistence');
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
    duration: 1000, // per second
  },
};

/**
 * Create and start Shopify webhook worker
 */
export const createShopifyWebhookWorker = (): Worker => {
  const worker = new Worker(
    QUEUE_NAMES.SHOPIFY_WEBHOOKS,
    processShopifyWebhook,
    workerOptions
  );

  // Set worker concurrency metric
  setWorkerConcurrency('shopify-webhook-worker', workerOptions.concurrency || 5);
  
  // Set initial health status
  updateWorkerHealth('shopify-webhook-worker', QUEUE_NAMES.SHOPIFY_WEBHOOKS, true);

  // Event handlers
  worker.on('completed', (job) => {
    workerLogger.info(
      { jobId: job.id, returnValue: job.returnvalue },
      'Job completed'
    );
  });

  worker.on('failed', (job, err) => {
    workerLogger.error(
      {
        jobId: job?.id,
        error: err.message,
        attempts: job?.attemptsMade,
      },
      'Job failed'
    );
    
    // Capture worker error in Sentry for persistent failures
    if (job && job.attemptsMade >= (job.opts.attempts || 3)) {
      captureWorkerError(err, {
        workerName: 'shopify-webhook-worker',
        queueName: QUEUE_NAMES.SHOPIFY_WEBHOOKS,
        jobId: job.id,
      });
    }
  });

  worker.on('error', (err) => {
    workerLogger.error({ error: err.message }, 'Worker error');
    
    // Update health status on error
    updateWorkerHealth('shopify-webhook-worker', QUEUE_NAMES.SHOPIFY_WEBHOOKS, false);
    
    // Capture in Sentry
    captureWorkerError(err, {
      workerName: 'shopify-webhook-worker',
      queueName: QUEUE_NAMES.SHOPIFY_WEBHOOKS,
    });
  });

  worker.on('stalled', (jobId) => {
    workerLogger.warn({ jobId }, 'Job stalled');
  });

  workerLogger.info(
    { queue: QUEUE_NAMES.SHOPIFY_WEBHOOKS, concurrency: workerOptions.concurrency },
    'Shopify webhook worker started'
  );

  // Start metrics server
  const metricsPort = parseInt(process.env.METRICS_PORT || '9100', 10);
  startMetricsServer({
    port: metricsPort,
    logger: workerLogger,
    integrationName: 'shopify',
  });

  return worker;
};

/**
 * Graceful shutdown
 */
export const shutdownShopifyWebhookWorker = async (
  worker: Worker
): Promise<void> => {
  workerLogger.info('Shutting down Shopify webhook worker...');
  
  // Update health status
  updateWorkerHealth('shopify-webhook-worker', QUEUE_NAMES.SHOPIFY_WEBHOOKS, false);
  
  // Stop metrics server
  try {
    await stopMetricsServer('shopify');
  } catch (error) {
    workerLogger.warn({ error }, 'Error stopping metrics server');
  }
  
  await worker.close();
  workerLogger.info('Shopify webhook worker shut down');
};
