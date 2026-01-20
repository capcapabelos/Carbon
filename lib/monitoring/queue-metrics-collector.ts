// lib/monitoring/queue-metrics-collector.ts
/**
 * Queue Metrics Collector - OPTIMIZED FOR UPSTASH
 * Reduces Redis commands by 90%+ to stay within free tier limits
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
import { updateQueueMetrics } from './metrics';
import { queueLogger } from '@/lib/logger';
import type { Queue } from 'bullmq';

// 🔧 CONFIGURACIÓN OPTIMIZADA PARA UPSTASH
const CONFIG = {
  // Intervalo entre colecciones (2 minutos en prod, 30s en dev)
  COLLECTION_INTERVAL_MS: process.env.NODE_ENV === 'production' ? 120000 : 30000,
  
  // Habilitar/deshabilitar colección de métricas
  ENABLED: process.env.DISABLE_QUEUE_METRICS !== 'true',
  
  // Máximo de colas a consultar por ciclo (rotación)
  MAX_QUEUES_PER_CYCLE: 2,
};

// Índice para rotación de colas
let currentQueueIndex = 0;

// Definición de colas con getters lazy
const QUEUE_DEFINITIONS = [
  { name: QUEUE_NAMES.SHOPIFY_WEBHOOKS, getQueue: getShopifyWebhooksQueue },
  { name: QUEUE_NAMES.SLACK_WEBHOOKS, getQueue: getSlackWebhooksQueue },
  { name: QUEUE_NAMES.GMAIL_WEBHOOKS, getQueue: getGmailWebhooksQueue },
  { name: QUEUE_NAMES.OUTLOOK_WEBHOOKS, getQueue: getOutlookWebhooksQueue },
  { name: QUEUE_NAMES.META_WEBHOOKS, getQueue: getMetaWebhooksQueue },
  { name: QUEUE_NAMES.PERSISTENCE_LOW_PRIORITY, getQueue: getPersistenceQueue },
];

/**
 * Collect metrics from a single queue (con manejo de errores robusto)
 */
async function collectQueueMetrics(queue: Queue, queueName: string): Promise<boolean> {
  try {
    const counts = await queue.getJobCounts();
    
    updateQueueMetrics(queueName, {
      waiting: counts.waiting || 0,
      active: counts.active || 0,
      delayed: counts.delayed || 0,
      failed: counts.failed || 0,
    });
    
    return true;
  } catch (error: any) {
    // No loguear errores de rate limit (ya sabemos que pasa)
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message, queueName }, 'Failed to collect queue metrics');
    }
    return false;
  }
}

/**
 * Collect metrics using ROTATION strategy
 * Solo consulta 2 colas por ciclo, rotando entre todas
 * Esto reduce comandos de 6 colas × 15 comandos = 90 → 2 colas × 15 = 30 por ciclo
 */
export async function collectAllQueueMetrics() {
  if (!CONFIG.ENABLED) {
    return;
  }

  try {
    const queuesToCollect: typeof QUEUE_DEFINITIONS = [];
    
    // Seleccionar las siguientes N colas en rotación
    for (let i = 0; i < CONFIG.MAX_QUEUES_PER_CYCLE; i++) {
      const index = (currentQueueIndex + i) % QUEUE_DEFINITIONS.length;
      queuesToCollect.push(QUEUE_DEFINITIONS[index]);
    }
    
    // Actualizar índice para próxima rotación
    currentQueueIndex = (currentQueueIndex + CONFIG.MAX_QUEUES_PER_CYCLE) % QUEUE_DEFINITIONS.length;
    
    // Recolectar métricas de las colas seleccionadas
    const results = await Promise.all(
      queuesToCollect.map(({ name, getQueue }) => 
        collectQueueMetrics(getQueue(), name)
      )
    );
    
    const successCount = results.filter(Boolean).length;
    
    if (successCount > 0) {
      queueLogger.debug(
        { collected: successCount, total: queuesToCollect.length },
        'Queue metrics collected'
      );
    }
  } catch (error: any) {
    // Silenciar errores de rate limit
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message }, 'Failed to collect queue metrics');
    }
  }
}

/**
 * Collect metrics for ALL queues at once (usar con moderación)
 * Solo llamar manualmente cuando sea necesario, no en intervalos
 */
export async function collectAllQueueMetricsFull() {
  if (!CONFIG.ENABLED) {
    return;
  }

  try {
    await Promise.all(
      QUEUE_DEFINITIONS.map(({ name, getQueue }) => 
        collectQueueMetrics(getQueue(), name)
      )
    );
    
    queueLogger.info('Full queue metrics collection completed');
  } catch (error: any) {
    if (!error.message?.includes('max requests limit')) {
      queueLogger.error({ error: error.message }, 'Failed to collect full queue metrics');
    }
  }
}

/**
 * Start periodic metrics collection - OPTIMIZED
 */
export function startMetricsCollection(intervalMs?: number) {
  const interval = intervalMs || CONFIG.COLLECTION_INTERVAL_MS;
  
  if (!CONFIG.ENABLED) {
    queueLogger.info('Queue metrics collection is DISABLED');
    return () => {};
  }
  
  queueLogger.info(
    { 
      intervalMs: interval, 
      queuesPerCycle: CONFIG.MAX_QUEUES_PER_CYCLE,
      totalQueues: QUEUE_DEFINITIONS.length,
      fullCycleTime: `${(interval * QUEUE_DEFINITIONS.length / CONFIG.MAX_QUEUES_PER_CYCLE / 1000 / 60).toFixed(1)} minutes`
    },
    '📊 Starting OPTIMIZED queue metrics collection'
  );
  
  // Colección inicial (solo 2 colas)
  collectAllQueueMetrics();
  
  // Colección periódica con rotación
  const intervalId = setInterval(() => {
    collectAllQueueMetrics();
  }, interval);
  
  return () => {
    clearInterval(intervalId);
    queueLogger.info('Stopped queue metrics collection');
  };
}