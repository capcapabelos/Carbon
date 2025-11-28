// lib/monitoring/sentry.ts
/**
 * Sentry Integration for Error Tracking
 * Provides comprehensive error monitoring and tracking
 */

import * as Sentry from '@sentry/node';
import { nodeProfilingIntegration } from '@sentry/profiling-node';

/**
 * Initialize Sentry for error tracking
 */
export function initSentry() {
  const dsn = process.env.SENTRY_DSN;
  
  if (!dsn) {
    console.warn('SENTRY_DSN not configured. Error tracking disabled.');
    return;
  }

  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || 'development',
    
    // Set sample rate for error events
    sampleRate: 1.0,
    
    // Set sample rate for performance monitoring
    tracesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    
    // Set sample rate for profiling
    profilesSampleRate: process.env.NODE_ENV === 'production' ? 0.1 : 1.0,
    
    // Enable profiling
    integrations: [
      nodeProfilingIntegration(),
    ],
    
    // Add release information
    release: process.env.VERCEL_GIT_COMMIT_SHA || 'unknown',
    
    // Before send hook to filter/modify events
    beforeSend(event) {
      // Don't send errors in development unless explicitly enabled
      if (process.env.NODE_ENV === 'development' && !process.env.SENTRY_DEV_MODE) {
        return null;
      }
      
      // Filter out known non-critical errors
      if (event.exception?.values?.[0]?.type === 'TimeoutError') {
        // Log but don't track timeout errors in Sentry
        console.warn('Timeout error filtered from Sentry:', event.message);
        return null;
      }
      
      return event;
    },
    
    // Add tags for better filtering
    initialScope: {
      tags: {
        service: 'webhook-system',
      },
    },
  });

  console.log('Sentry initialized for error tracking');
}

/**
 * Capture webhook error with context
 */
export function captureWebhookError(
  error: Error,
  context: {
    source: string;
    topic: string;
    jobId?: string;
    attempt?: number;
    webhookId?: string | number;
    [key: string]: any;
  }
) {
  Sentry.withScope((scope) => {
    // Set context type
    scope.setContext('webhook', {
      source: context.source,
      topic: context.topic,
      jobId: context.jobId,
      attempt: context.attempt,
      webhookId: context.webhookId,
    });
    
    // Set tags for filtering
    scope.setTag('webhook_source', context.source);
    scope.setTag('webhook_topic', context.topic);
    
    // Set level based on attempt
    if (context.attempt && context.attempt > 2) {
      scope.setLevel('error');
    } else {
      scope.setLevel('warning');
    }
    
    // Capture the error
    Sentry.captureException(error);
  });
}

/**
 * Capture worker error with context
 */
export function captureWorkerError(
  error: Error,
  context: {
    workerName: string;
    queueName: string;
    jobId?: string;
    [key: string]: any;
  }
) {
  Sentry.withScope((scope) => {
    // Set context
    scope.setContext('worker', {
      workerName: context.workerName,
      queueName: context.queueName,
      jobId: context.jobId,
    });
    
    // Set tags
    scope.setTag('worker_name', context.workerName);
    scope.setTag('queue_name', context.queueName);
    scope.setLevel('error');
    
    // Capture the error
    Sentry.captureException(error);
  });
}

/**
 * Capture queue error with context
 */
export function captureQueueError(
  error: Error,
  context: {
    queueName: string;
    operation: string;
    [key: string]: any;
  }
) {
  Sentry.withScope((scope) => {
    // Set context
    scope.setContext('queue', {
      queueName: context.queueName,
      operation: context.operation,
    });
    
    // Set tags
    scope.setTag('queue_name', context.queueName);
    scope.setTag('operation', context.operation);
    scope.setLevel('error');
    
    // Capture the error
    Sentry.captureException(error);
  });
}

/**
 * Capture Redis error with context
 */
export function captureRedisError(
  error: Error,
  context: {
    operation: string;
    [key: string]: any;
  }
) {
  Sentry.withScope((scope: any) => {
    // Set context
    scope.setContext('redis', {
      operation: context.operation,
    });
    
    // Set tags
    scope.setTag('redis_operation', context.operation);
    scope.setLevel('error');
    
    // Capture the error
    Sentry.captureException(error);
  });
}

/**
 * Capture API error with context
 */
export function captureApiError(
  error: Error,
  context: {
    service: string;
    endpoint: string;
    method?: string;
    statusCode?: number;
    [key: string]: any;
  }
) {
  Sentry.withScope((scope) => {
    // Set context
    scope.setContext('api', {
      service: context.service,
      endpoint: context.endpoint,
      method: context.method,
      statusCode: context.statusCode,
    });
    
    // Set tags
    scope.setTag('api_service', context.service);
    scope.setTag('api_endpoint', context.endpoint);
    
    // Set level based on status code
    if (context.statusCode && context.statusCode >= 500) {
      scope.setLevel('error');
    } else {
      scope.setLevel('warning');
    }
    
    // Capture the error
    Sentry.captureException(error);
  });
}

/**
 * Start a Sentry transaction for performance monitoring
 */
export function startTransaction(
  name: string,
  operation: string,
  context?: Record<string, any>
) {
  return Sentry.startSpan({
    name,
    op: operation,
    attributes: context,
  }, (span) => span);
}

/**
 * Add breadcrumb for debugging
 */
export function addBreadcrumb(
  message: string,
  category: string,
  level: 'debug' | 'info' | 'warning' | 'error' = 'info',
  data?: Record<string, any>
) {
  Sentry.addBreadcrumb({
    message,
    category,
    level,
    data,
    timestamp: Date.now() / 1000,
  });
}

/**
 * Set user context
 */
export function setUser(user: {
  id?: string;
  email?: string;
  username?: string;
  [key: string]: any;
}) {
  Sentry.setUser(user);
}

/**
 * Clear user context
 */
export function clearUser() {
  Sentry.setUser(null);
}

/**
 * Flush Sentry events
 */
export async function flushSentry(timeout = 2000): Promise<boolean> {
  return await Sentry.close(timeout);
}
