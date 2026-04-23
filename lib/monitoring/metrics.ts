// lib/monitoring/metrics.ts
/**
 * Prometheus Metrics for Webhook System
 * Provides comprehensive metrics collection for monitoring and observability
 */

import { Registry, Counter, Histogram, Gauge } from 'prom-client';
import * as http from 'http';

/**
 * Create a new Prometheus registry
 */
export const registry = new Registry();

/**
 * Set default labels for all metrics
 */
registry.setDefaultLabels({
  app: 'node',
  environment: process.env.NODE_ENV || 'development',
});

/**
 * ============================================================================
 * WEBHOOK METRICS
 * ============================================================================
 */

/**
 * Counter: Total webhooks received
 */
export const webhooksReceivedTotal = new Counter({
  name: 'webhooks_received_total',
  help: 'Total number of webhooks received',
  labelNames: ['source', 'topic', 'status'],
  registers: [registry],
});

/**
 * Counter: Total webhooks enqueued
 */
export const webhooksEnqueuedTotal = new Counter({
  name: 'webhooks_enqueued_total',
  help: 'Total number of webhooks successfully enqueued',
  labelNames: ['source', 'topic'],
  registers: [registry],
});

/**
 * Counter: Total webhooks processed
 */
export const webhooksProcessedTotal = new Counter({
  name: 'webhooks_processed_total',
  help: 'Total number of webhooks processed by workers',
  labelNames: ['source', 'topic', 'status'],
  registers: [registry],
});

/**
 * Counter: Total webhook processing failures
 */
export const webhookProcessingFailuresTotal = new Counter({
  name: 'webhook_processing_failures_total',
  help: 'Total number of webhook processing failures',
  labelNames: ['source', 'topic', 'error_type'],
  registers: [registry],
});

/**
 * Histogram: Webhook processing duration
 */
export const webhookProcessingDuration = new Histogram({
  name: 'webhook_processing_duration_seconds',
  help: 'Webhook processing duration in seconds',
  labelNames: ['source', 'topic', 'status'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60], // seconds
  registers: [registry],
});

/**
 * Histogram: Webhook enqueue latency
 */
export const webhookEnqueueLatency = new Histogram({
  name: 'webhook_enqueue_latency_seconds',
  help: 'Time taken to enqueue webhook',
  labelNames: ['source'],
  buckets: [0.01, 0.05, 0.1, 0.5, 1], // seconds
  registers: [registry],
});

/**
 * Counter: Duplicate webhooks detected
 */
export const duplicateWebhooksTotal = new Counter({
  name: 'duplicate_webhooks_total',
  help: 'Total number of duplicate webhooks detected',
  labelNames: ['source', 'topic'],
  registers: [registry],
});

/**
 * ============================================================================
 * QUEUE METRICS
 * ============================================================================
 */

/**
 * Gauge: Current queue size (waiting jobs)
 */
export const queueSizeGauge = new Gauge({
  name: 'queue_size',
  help: 'Current number of jobs waiting in queue',
  labelNames: ['queue_name'],
  registers: [registry],
});

/**
 * Gauge: Active jobs being processed
 */
export const activeJobsGauge = new Gauge({
  name: 'queue_active_jobs',
  help: 'Number of jobs currently being processed',
  labelNames: ['queue_name'],
  registers: [registry],
});

/**
 * Gauge: Delayed jobs count
 */
export const delayedJobsGauge = new Gauge({
  name: 'queue_delayed_jobs',
  help: 'Number of jobs scheduled for later processing',
  labelNames: ['queue_name'],
  registers: [registry],
});

/**
 * Gauge: Failed jobs count
 */
export const failedJobsGauge = new Gauge({
  name: 'queue_failed_jobs',
  help: 'Number of failed jobs in queue',
  labelNames: ['queue_name'],
  registers: [registry],
});

/**
 * Counter: Job retries
 */
export const jobRetriesTotal = new Counter({
  name: 'job_retries_total',
  help: 'Total number of job retries',
  labelNames: ['queue_name', 'job_type'],
  registers: [registry],
});

/**
 * Histogram: Job waiting time (time in queue before processing)
 */
export const jobWaitingTime = new Histogram({
  name: 'job_waiting_time_seconds',
  help: 'Time job spent waiting in queue before processing',
  labelNames: ['queue_name'],
  buckets: [1, 5, 10, 30, 60, 300, 600], // seconds
  registers: [registry],
});

/**
 * ============================================================================
 * WORKER METRICS
 * ============================================================================
 */

/**
 * Gauge: Worker health status
 */
export const workerHealthGauge = new Gauge({
  name: 'worker_health',
  help: 'Worker health status (1 = healthy, 0 = unhealthy)',
  labelNames: ['worker_name', 'queue_name'],
  registers: [registry],
});

/**
 * Counter: Worker restarts
 */
export const workerRestartsTotal = new Counter({
  name: 'worker_restarts_total',
  help: 'Total number of worker restarts',
  labelNames: ['worker_name', 'reason'],
  registers: [registry],
});

/**
 * Gauge: Worker concurrency
 */
export const workerConcurrencyGauge = new Gauge({
  name: 'worker_concurrency',
  help: 'Current worker concurrency setting',
  labelNames: ['worker_name'],
  registers: [registry],
});

/**
 * ============================================================================
 * REDIS METRICS
 * ============================================================================
 */

/**
 * Counter: Redis connection errors
 */
export const redisConnectionErrorsTotal = new Counter({
  name: 'redis_connection_errors_total',
  help: 'Total number of Redis connection errors',
  labelNames: ['error_type'],
  registers: [registry],
});

/**
 * Histogram: Redis operation duration
 */
export const redisOperationDuration = new Histogram({
  name: 'redis_operation_duration_seconds',
  help: 'Redis operation duration in seconds',
  labelNames: ['operation'],
  buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1],
  registers: [registry],
});

/**
 * Gauge: Redis memory usage
 */
export const redisMemoryUsageGauge = new Gauge({
  name: 'redis_memory_usage_bytes',
  help: 'Redis memory usage in bytes',
  registers: [registry],
});

/**
 * ============================================================================
 * INTEGRATION-SPECIFIC METRICS
 * ============================================================================
 */

// (removed v6.0: shopifyApiCallsTotal — Shopify no longer in sources stack)

/**
 * Counter: Outlook API calls
 */
export const outlookApiCallsTotal = new Counter({
  name: 'outlook_api_calls_total',
  help: 'Total number of Outlook API calls',
  labelNames: ['method', 'status'],
  registers: [registry],
});

/**
 * ============================================================================
 * HELPER FUNCTIONS
 * ============================================================================
 */

/**
 * Record webhook received
 */
export function recordWebhookReceived(
  source: string,
  topic: string,
  status: 'success' | 'failed'
) {
  webhooksReceivedTotal.labels(source, topic, status).inc();
}

/**
 * Record webhook enqueued
 */
export function recordWebhookEnqueued(source: string, topic: string) {
  webhooksEnqueuedTotal.labels(source, topic).inc();
}

/**
 * Record webhook processed
 */
export function recordWebhookProcessed(
  source: string,
  topic: string,
  status: 'success' | 'failed',
  durationSeconds: number
) {
  webhooksProcessedTotal.labels(source, topic, status).inc();
  webhookProcessingDuration.labels(source, topic, status).observe(durationSeconds);
}

/**
 * Record webhook processing failure
 */
export function recordWebhookFailure(
  source: string,
  topic: string,
  errorType: string
) {
  webhookProcessingFailuresTotal.labels(source, topic, errorType).inc();
}

/**
 * Record duplicate webhook
 */
export function recordDuplicateWebhook(source: string, topic: string) {
  duplicateWebhooksTotal.labels(source, topic).inc();
}

/**
 * Record enqueue latency
 */
export function recordEnqueueLatency(source: string, durationSeconds: number) {
  webhookEnqueueLatency.labels(source).observe(durationSeconds);
}

/**
 * Update queue metrics
 */
export function updateQueueMetrics(
  queueName: string,
  metrics: {
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
  }
) {
  queueSizeGauge.labels(queueName).set(metrics.waiting);
  activeJobsGauge.labels(queueName).set(metrics.active);
  delayedJobsGauge.labels(queueName).set(metrics.delayed);
  failedJobsGauge.labels(queueName).set(metrics.failed);
}

/**
 * Record job retry
 */
export function recordJobRetry(queueName: string, jobType: string) {
  jobRetriesTotal.labels(queueName, jobType).inc();
}

/**
 * Record job waiting time
 */
export function recordJobWaitingTime(queueName: string, waitingSeconds: number) {
  jobWaitingTime.labels(queueName).observe(waitingSeconds);
}

/**
 * Update worker health
 */
export function updateWorkerHealth(
  workerName: string,
  queueName: string,
  isHealthy: boolean
) {
  workerHealthGauge.labels(workerName, queueName).set(isHealthy ? 1 : 0);
}

/**
 * Record worker restart
 */
export function recordWorkerRestart(workerName: string, reason: string) {
  workerRestartsTotal.labels(workerName, reason).inc();
}

/**
 * Set worker concurrency
 */
export function setWorkerConcurrency(workerName: string, concurrency: number) {
  workerConcurrencyGauge.labels(workerName).set(concurrency);
}

/**
 * Record Redis error
 */
export function recordRedisError(errorType: string) {
  redisConnectionErrorsTotal.labels(errorType).inc();
}

/**
 * Record Redis operation
 */
export function recordRedisOperation(operation: string, durationSeconds: number) {
  redisOperationDuration.labels(operation).observe(durationSeconds);
}

/**
 * Update Redis memory usage
 */
export function updateRedisMemoryUsage(bytes: number) {
  redisMemoryUsageGauge.set(bytes);
}

/**
 * Get metrics in Prometheus format
 */
export async function getMetrics(): Promise<string> {
  return await registry.metrics();
}

/**
 * Reset all metrics (useful for testing)
 */
export function resetMetrics() {
  registry.resetMetrics();
}

/**
 * ============================================================================
 * DASHBOARD METRICS
 * ============================================================================
 *
 * Every dashboard metric is labelled with `source_kind` so we can measure
 * adoption of the ontology-backed path (`object_type` with backing dataset)
 * independently from the raw dataset path. This is the differentiator
 * dimension — preserve it in every new metric added to this block.
 *
 * Labels:
 *   widget_type  — 'kpi' | 'bar' | 'line' | 'area' | ... (DashboardWidget.type)
 *   source_kind  — 'ontology_backed' | 'raw_dataset' | 'none'
 *   status       — 'success' | 'error' | 'loading'
 *   error_type   — 'timeout' | 'sql_syntax' | 'auth' | 'not_found' | 'network' | 'malformed' | 'other'
 *   scope        — 'widget' | 'builder' | 'save'
 *   failure_mode — 'network' | 'conflict' | 'validation' | 'server' | ...
 */

export const dashboardWidgetRendersTotal = new Counter({
  name: 'dashboard_widget_renders_total',
  help: 'Total number of dashboard widget render events',
  labelNames: ['widget_type', 'source_kind', 'status'],
  registers: [registry],
});

export const dashboardQueryDuration = new Histogram({
  name: 'dashboard_query_duration_seconds',
  help: 'Duration of a widget query fetch, client-measured',
  labelNames: ['widget_type', 'source_kind'],
  buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15],
  registers: [registry],
});

export const dashboardQueryErrorsTotal = new Counter({
  name: 'dashboard_query_errors_total',
  help: 'Total number of widget query errors',
  labelNames: ['widget_type', 'source_kind', 'error_type'],
  registers: [registry],
});

export const dashboardClientErrorsTotal = new Counter({
  name: 'dashboard_client_errors_total',
  help: 'Total client-side errors caught by dashboard error boundaries',
  labelNames: ['scope', 'widget_type', 'source_kind'],
  registers: [registry],
});

export const dashboardSaveDuration = new Histogram({
  name: 'dashboard_save_duration_seconds',
  help: 'Duration of a dashboard save operation',
  labelNames: ['status'],
  buckets: [0.1, 0.25, 0.5, 1, 2, 5, 10],
  registers: [registry],
});

export const dashboardSaveErrorsTotal = new Counter({
  name: 'dashboard_save_errors_total',
  help: 'Total dashboard save failures by failure mode',
  labelNames: ['failure_mode'],
  registers: [registry],
});

export const dashboardCrossFiltersTotal = new Counter({
  name: 'dashboard_cross_filter_applied_total',
  help: 'Cross-filter interactions emitted by widget clicks. Captures interactivity adoption split by ontology vs raw datasets.',
  labelNames: ['widget_type', 'source_kind', 'action'],
  registers: [registry],
});

/** Record a widget render (attempt or result, depending on status). */
export function recordDashboardWidgetRender(
  widgetType: string,
  sourceKind: string,
  status: string,
) {
  dashboardWidgetRendersTotal.labels(widgetType, sourceKind, status).inc();
}

/** Observe a widget query duration (always successful — errors go separately). */
export function recordDashboardQuery(
  widgetType: string,
  sourceKind: string,
  durationSeconds: number,
) {
  dashboardQueryDuration.labels(widgetType, sourceKind).observe(Math.max(0, durationSeconds));
}

export function recordDashboardQueryError(
  widgetType: string,
  sourceKind: string,
  errorType: string,
) {
  dashboardQueryErrorsTotal.labels(widgetType, sourceKind, errorType).inc();
}

export function recordDashboardClientError(
  scope: string,
  widgetType: string = 'unknown',
  sourceKind: string = 'none',
) {
  dashboardClientErrorsTotal.labels(scope, widgetType, sourceKind).inc();
}

export function recordDashboardCrossFilter(
  widgetType: string,
  sourceKind: string,
  action: string,
) {
  dashboardCrossFiltersTotal.labels(widgetType, sourceKind, action).inc();
}

/**
 * Record a save attempt. Pass `failureMode` only on failures — it's
 * what lets us split save errors beyond "did it work or not".
 */
export function recordDashboardSave(
  status: string,
  durationSeconds: number,
  failureMode?: string,
) {
  dashboardSaveDuration.labels(status).observe(Math.max(0, durationSeconds));
  if (status === 'error' && failureMode) {
    dashboardSaveErrorsTotal.labels(failureMode).inc();
  }
}

/**
 * ============================================================================
 * WORKER-SPECIFIC METRICS (for individual worker metrics servers)
 * ============================================================================
 */

/**
 * Counter: Jobs processed by this worker
 */
export const jobsProcessedCounter = new Counter({
  name: 'webhook_jobs_processed_total',
  help: 'Total number of webhook jobs processed by this worker',
  labelNames: ['integration', 'status'],
  registers: [registry],
});

/**
 * Histogram: Job processing duration
 */
export const jobDurationHistogram = new Histogram({
  name: 'webhook_job_duration_seconds',
  help: 'Time taken to process a webhook job',
  labelNames: ['integration'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60],
  registers: [registry],
});

/**
 * Gauge: Currently processing jobs
 */
export const workerActiveJobsGauge = new Gauge({
  name: 'webhook_jobs_active',
  help: 'Number of jobs currently being processed',
  labelNames: ['integration'],
  registers: [registry],
});

/**
 * ============================================================================
 * METRICS SERVER (for workers)
 * ============================================================================
 */

// Store metrics servers per integration
const metricsServers = new Map<string, http.Server>();

export interface MetricsServerOptions {
  port: number;
  logger?: any;
  integrationName: string;
}

/**
 * Start metrics server for a worker
 */
export function startMetricsServer(options: MetricsServerOptions): http.Server {
  const { port, logger, integrationName } = options;

  // Check if server already exists for this integration
  if (metricsServers.has(integrationName)) {
    logger?.warn({ integration: integrationName }, 'Metrics server already running for integration');
    return metricsServers.get(integrationName)!;
  }

  const server = http.createServer(async (req, res) => {
    if (req.url === '/metrics') {
      try {
        res.setHeader('Content-Type', registry.contentType);
        const metrics = await registry.metrics();
        res.end(metrics);
      } catch (error) {
        res.statusCode = 500;
        res.end('Error generating metrics');
        logger?.error({ error }, 'Error generating metrics');
      }
    } else if (req.url === '/health') {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ status: 'ok', integration: integrationName }));
    } else {
      res.statusCode = 404;
      res.end('Not found');
    }
  });

  server.listen(port, () => {
    logger?.info(
      { port, integration: integrationName },
      `Metrics server started on port ${port}`
    );
    console.log(`📊 Metrics server for ${integrationName} listening on http://localhost:${port}/metrics`);
  });

  // Store server reference
  metricsServers.set(integrationName, server);

  return server;
}

/**
 * Stop metrics server for a specific integration
 */
export function stopMetricsServer(integrationName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = metricsServers.get(integrationName);
    
    if (!server) {
      resolve();
      return;
    }

    server.close((err) => {
      if (err) {
        // Ignore ERR_SERVER_NOT_RUNNING error
        if ((err as any).code === 'ERR_SERVER_NOT_RUNNING') {
          metricsServers.delete(integrationName);
          resolve();
        } else {
          reject(err);
        }
      } else {
        metricsServers.delete(integrationName);
        resolve();
      }
    });
  });
}

/**
 * Stop all metrics servers
 */
export async function stopAllMetricsServers(): Promise<void> {
  const integrations = Array.from(metricsServers.keys());
  await Promise.all(integrations.map(integration => stopMetricsServer(integration)));
}
