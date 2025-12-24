/**
 * Shopify Webhook Worker - DEBUG MODE
 * Processes Shopify webhook events with:
 * - 🛠️ BYPASS de Idempotencia forzado (isDuplicate se ignora)
 * - JSON to Markdown summary para LLM
 * - 🚀 Opportunity Evaluation Trigger (Cerebro IA)
 */

import { Worker, Job, WorkerOptions } from 'bullmq';
import { createRedisConnection } from '@/lib/queues/redis';
import { QUEUE_NAMES, getPersistenceQueue, getOpportunityQueue } from '@/lib/queues/definitions'; 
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

// Opciones del Worker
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
 * Convierte el payload de Shopify en Markdown para que la IA lo entienda fácilmente.
 */
function generateShopifyMarkdown(topic: string, body: any): string {
  const date = new Date().toLocaleString();
  if (topic.startsWith('orders/')) {
    return `## Orden Shopify: ${body.name || body.id}
- **Evento:** ${topic}
- **Cliente:** ${body.customer?.first_name} ${body.customer?.last_name} (${body.customer?.email})
- **Total:** ${body.total_price} ${body.currency}
- **Items:** ${body.line_items?.map((i: any) => `${i.quantity}x ${i.title}`).join(', ')}
- **Estado Pago:** ${body.financial_status}
- **Fecha:** ${date}`;
  }
  
  if (topic.startsWith('products/')) {
    return `## Producto Shopify: ${body.title}
- **Evento:** ${topic}
- **Precio:** ${body.variants?.[0]?.price || 'N/A'}
- **Estado:** ${body.status}
- **Fecha:** ${date}`;
  }

  return `Evento Shopify ${topic} detectado para el recurso ${body.id} en fecha ${date}`;
}

/**
 * Envía la señal al Opportunity Evaluator (Cerebro IA)
 */
async function triggerAIAnalysis(internalUserId: string, table: string, id: string, content: string) {
  await getOpportunityQueue().add('evaluate', {
    userId: internalUserId,
    sourceTable: table,
    sourceId: id,
    content: content,
  });
  workerLogger.info({ internalUserId, sourceId: id }, '🚀 Signal sent to AI Brain');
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

    // Generar llave de idempotencia
    const idempotencyKey = generateShopifyIdempotencyKey(topic, shopDomain, webhookId, receivedAt);
    
    // Ejecutar chequeo
    const { isDuplicate } = await checkAndMarkProcessed(idempotencyKey, 86400);

    // 🛠️ MODO DEBUG FORZADO: Procesamos siempre para pruebas de engranaje
    const forceProcess = true; 

    if (isDuplicate && !forceProcess) {
      workerLogger.info({ topic, webhookId }, 'Duplicate detected - Skipping');
      recordDuplicateWebhook('shopify', topic);
      return;
    }

    if (isDuplicate && forceProcess) {
      workerLogger.warn({ topic, webhookId }, '⚠️ DUPLICATE BYPASSED: Forcing execution for testing gear');
    }

    // 🔍 RESOLUCIÓN DE CONTEXTO
    const { data: shopData, error: shopError } = await supabaseAdmin
      .from('shopify_shops')
      .select('user_id')
      .eq('shop_domain', shopDomain)
      .single();

    if (shopError || !shopData?.user_id) {
      workerLogger.error({ shopDomain, error: shopError }, 'Internal user not found for shop. Event cannot be linked.');
      return;
    }

    // Rutear a los manejadores específicos
    await routeShopifyWebhook(job.data, shopData.user_id);
    
    await job.updateProgress(100);
    recordWebhookProcessed('shopify', topic, 'success', (Date.now() - startTime) / 1000);
    workerLogger.info({ topic, duration: endTimer() }, 'Shopify signal processed successfully');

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
      await handleOrderEvent(body, shopDomain, internalUserId, topic);
      break;
    case 'products/create':
    case 'products/update':
      await handleProductEvent(body, shopDomain, internalUserId, topic);
      break;
    default:
      workerLogger.debug({ topic }, 'Ignoring non-critical topic for Signal Brain');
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
      financial_status: body.financial_status,
      total_price: body.total_price,
      llm_summary: markdown,
      updated_at: new Date().toISOString(),
    },
    upsertKeys: ['shop_domain', 'order_id'],
  });

  await triggerAIAnalysis(internalUserId, 'shopify_orders', String(body.id), markdown);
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

  await triggerAIAnalysis(internalUserId, 'shopify_products', String(body.id), markdown);
}

/**
 * Factory para crear el worker
 */
export const createShopifyWebhookWorker = (): Worker => {
  const worker = new Worker(QUEUE_NAMES.SHOPIFY_WEBHOOKS, processShopifyWebhook, workerOptions);
  workerLogger.info('Shopify Webhook Worker started in TEST/DEBUG mode');
  return worker;
};

/**
 * Shutdown ordenado
 */
export const shutdownShopifyWebhookWorker = async (worker: Worker): Promise<void> => {
  await worker.close();
};

export default createShopifyWebhookWorker;