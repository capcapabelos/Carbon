/**
 * Shopify Webhook Worker - Palantir Edition
 * 
 * v2.0 - Migrated to DATA_INGESTION queue
 * Philosophy: Everything passes through, value emerges from connections
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getDataIngestionQueue } from '@/lib/queues/definitions'; 
import { workerLogger, startTimer } from '@/lib/logger';
import {
  checkAndMarkProcessed,
  generateShopifyIdempotencyKey,
} from '@/lib/queues/idempotency';
import supabaseAdmin from '@/lib/db/client';
import {
  recordWebhookProcessed,
  recordDuplicateWebhook,
  workerActiveJobsGauge,
} from '@/lib/monitoring/metrics';

const workerOptions: WorkerOptions = {
  connection: createRedisConnection(),
  concurrency: 5,
  removeOnComplete: { count: 100 },
  removeOnFail: { count: 500 },
};

interface ShopifyWebhookData {
  topic: string;
  shopDomain: string;
  webhookId: string | number;
  body: any;
  receivedAt: string;
  headers?: Record<string, string>;
}

/**
 * Convierte el payload de Shopify en Markdown para el LLM
 */
function generateShopifyMarkdown(topic: string, body: any): string {
  const date = new Date().toLocaleString();
  
  if (topic.startsWith('orders/')) {
    const items = body.line_items?.map((i: any) => `${i.quantity}x ${i.title} ($${i.price})`).join(', ') || 'No items';
    return `## Orden Shopify: ${body.name || body.id}
- **Evento:** ${topic}
- **Cliente:** ${body.customer?.first_name || ''} ${body.customer?.last_name || ''} (${body.customer?.email || 'No email'})
- **Total:** ${body.total_price} ${body.currency}
- **Items:** ${items}
- **Estado Pago:** ${body.financial_status}
- **Estado Fulfillment:** ${body.fulfillment_status || 'unfulfilled'}
- **Fecha:** ${date}`;
  }
  
  if (topic.startsWith('products/')) {
    return `## Producto Shopify: ${body.title}
- **Evento:** ${topic}
- **ID:** ${body.id}
- **Precio:** ${body.variants?.[0]?.price || 'N/A'} ${body.variants?.[0]?.currency || ''}
- **Inventario:** ${body.variants?.[0]?.inventory_quantity || 'N/A'} unidades
- **Estado:** ${body.status}
- **Fecha:** ${date}`;
  }

  if (topic.startsWith('customers/')) {
    return `## Cliente Shopify: ${body.first_name || ''} ${body.last_name || ''}
- **Evento:** ${topic}
- **Email:** ${body.email}
- **Teléfono:** ${body.phone || 'No phone'}
- **Total Gastado:** ${body.total_spent || '0'}
- **Órdenes:** ${body.orders_count || 0}
- **Fecha:** ${date}`;
  }

  return `## Evento Shopify: ${topic}
- **Recurso ID:** ${body.id}
- **Fecha:** ${date}
- **Datos:** ${JSON.stringify(body).substring(0, 200)}...`;
}

/**
 * 🚀 TRIGGER DE INGESTA: Envía el contenido al Data Ingestion Worker
 */
async function triggerDataIngestion(
  internalUserId: string, 
  table: string, 
  id: string, 
  content: string,
  metadata?: Record<string, any>
) {
  await getDataIngestionQueue().add('ingest', {
    userId: internalUserId,
    sourceTable: table,
    sourceId: id,
    content: content,
    metadata: {
      ...metadata,
      ingestion_source: 'shopify_webhook',
      queued_at: new Date().toISOString(),
    }
  });
  workerLogger.info({ internalUserId, sourceId: id }, '📥 Sent to Data Ingestion');
}

/**
 * Procesa el Job de la cola de Shopify
 */
async function processShopifyWebhook(job: Job<ShopifyWebhookData>): Promise<void> {
  const startTime = Date.now();
  const endTimer = startTimer('shopify-webhook-processing', { jobId: job.id, topic: job.data.topic });

  try {
    workerActiveJobsGauge.inc({ integration: 'shopify' });
    const { topic, shopDomain, webhookId, receivedAt } = job.data;

    // Idempotencia
    const idempotencyKey = generateShopifyIdempotencyKey(topic, shopDomain, webhookId, receivedAt);
    const { isDuplicate } = await checkAndMarkProcessed(idempotencyKey, 86400);

    if (isDuplicate) {
      workerLogger.info({ topic, webhookId }, 'Duplicate detected - Skipping');
      recordDuplicateWebhook('shopify', topic);
      return;
    }

    // Resolución de contexto
    const { data: shopData, error: shopError } = await supabaseAdmin
      .from('shopify_shops')
      .select('user_id')
      .eq('shop_domain', shopDomain)
      .single();

    if (shopError || !shopData?.user_id) {
      workerLogger.error({ shopDomain, error: shopError }, 'Internal user not found for shop');
      return;
    }

    await routeShopifyWebhook(job.data, shopData.user_id);
    
    await job.updateProgress(100);
    recordWebhookProcessed('shopify', topic, 'success', (Date.now() - startTime) / 1000);
    workerLogger.info({ topic, duration: endTimer() }, 'Shopify signal processed');

  } catch (error: any) {
    recordWebhookProcessed('shopify', job.data.topic, 'failed', (Date.now() - startTime) / 1000);
    workerLogger.error({ error: error.message }, 'Fatal error in Shopify Worker');
    throw error;
  } finally {
    workerActiveJobsGauge.dec({ integration: 'shopify' });
  }
}

async function routeShopifyWebhook(data: ShopifyWebhookData, internalUserId: string): Promise<void> {
  const { topic, body, shopDomain } = data;
  
  switch (topic) {
    case 'orders/create':
    case 'orders/updated':
    case 'orders/paid':
    case 'orders/fulfilled':
    case 'orders/cancelled':
      await handleOrderEvent(body, shopDomain, internalUserId, topic);
      break;
    case 'products/create':
    case 'products/update':
    case 'products/delete':
      await handleProductEvent(body, shopDomain, internalUserId, topic);
      break;
    case 'customers/create':
    case 'customers/update':
      await handleCustomerEvent(body, shopDomain, internalUserId, topic);
      break;
    default:
      // Palantir: incluso eventos "no críticos" pueden ser valiosos
      workerLogger.info({ topic }, 'Processing non-critical topic for data enrichment');
      await handleGenericEvent(body, shopDomain, internalUserId, topic);
  }
}

async function handleOrderEvent(body: any, shopDomain: string, internalUserId: string, topic: string): Promise<void> {
  const markdown = generateShopifyMarkdown(topic, body);

  await getPersistenceQueue().add('persist', {
    table: 'shopify_orders',
    record: {
      shop_domain: shopDomain,
      user_id: internalUserId,
      order_id: String(body.id),
      order_number: body.name,
      financial_status: body.financial_status,
      fulfillment_status: body.fulfillment_status,
      total_price: body.total_price,
      currency: body.currency,
      customer_email: body.customer?.email,
      llm_summary: markdown,
      order_data: body,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'order_id'],
  });

  // 🚀 DATA INGESTION con metadata rica
  await triggerDataIngestion(
    internalUserId, 
    'shopify_orders', 
    String(body.id), 
    markdown,
    {
      topic,
      order_number: body.name,
      total_price: parseFloat(body.total_price),
      currency: body.currency,
      customer_email: body.customer?.email,
      financial_status: body.financial_status,
      items_count: body.line_items?.length || 0,
    }
  );
}

async function handleProductEvent(body: any, shopDomain: string, internalUserId: string, topic: string): Promise<void> {
  const markdown = generateShopifyMarkdown(topic, body);
  
  await getPersistenceQueue().add('persist', {
    table: 'shopify_products',
    record: { 
      shop_domain: shopDomain, 
      user_id: internalUserId, 
      product_id: String(body.id), 
      title: body.title || 'Sin título',
      status: body.status || 'active',
      product_data: body, 
      llm_summary: markdown,
      updated_at: new Date().toISOString()
    },
    upsertKeys: ['shop_domain', 'product_id'],
  });

  await triggerDataIngestion(
    internalUserId, 
    'shopify_products', 
    String(body.id), 
    markdown,
    {
      topic,
      title: body.title,
      status: body.status,
      price: body.variants?.[0]?.price,
      inventory: body.variants?.[0]?.inventory_quantity,
    }
  );
}

async function handleCustomerEvent(body: any, shopDomain: string, internalUserId: string, topic: string): Promise<void> {
  const markdown = generateShopifyMarkdown(topic, body);
  
  await getPersistenceQueue().add('persist', {
    table: 'shopify_customers',
    record: { 
      shop_domain: shopDomain, 
      user_id: internalUserId, 
      customer_id: String(body.id), 
      email: body.email,
      first_name: body.first_name,
      last_name: body.last_name,
      total_spent: body.total_spent,
      orders_count: body.orders_count,
      customer_data: body, 
      updated_at: new Date().toISOString()
    },
    upsertKeys: ['shop_domain', 'customer_id'],
  });

  await triggerDataIngestion(
    internalUserId, 
    'shopify_customers', 
    String(body.id), 
    markdown,
    {
      topic,
      email: body.email,
      name: `${body.first_name || ''} ${body.last_name || ''}`.trim(),
      total_spent: parseFloat(body.total_spent || '0'),
      orders_count: body.orders_count || 0,
    }
  );
}

async function handleGenericEvent(body: any, shopDomain: string, internalUserId: string, topic: string): Promise<void> {
  const markdown = generateShopifyMarkdown(topic, body);
  
  // Solo ingesta, sin persistencia dedicada
  await triggerDataIngestion(
    internalUserId,
    'shopify_events',
    `${topic}-${body.id}`,
    markdown,
    {
      topic,
      resource_id: body.id,
    }
  );
}

/**
 * Factory para crear el worker
 */
export const createShopifyWebhookWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.SHOPIFY_WEBHOOKS, processShopifyWebhook, workerOptions);
  workerLogger.info('Shopify Webhook Worker started (Palantir mode)');
  return worker;
};

export const shutdownShopifyWebhookWorker = async (worker: Worker): Promise<void> => {
  await worker.close();
};

export default createShopifyWebhookWorker;