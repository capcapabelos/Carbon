// lib/logger/index.ts
/**
 * Structured Logger using Pino
 * Provides consistent, performant logging across the application
 * with different log levels and structured data support
 */

import pino from 'pino';

/**
 * Configure logger based on environment
 */
const isProduction = process.env.NODE_ENV === 'production';
const isDevelopment = process.env.NODE_ENV === 'development';

export const logger = pino({
  level: process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),
  
  // Pretty print in development for better readability
  // Disabled transport to avoid worker thread issues in Next.js
  transport: undefined,

  // Base fields included in every log
  base: {
    env: process.env.NODE_ENV,
    service: 'storelyai',
  },

  // Timestamp configuration
  timestamp: pino.stdTimeFunctions.isoTime,

  // Serializers for common objects
  serializers: {
    error: pino.stdSerializers.err,
    req: pino.stdSerializers.req,
    res: pino.stdSerializers.res,
  },

  // Redact sensitive information
  redact: {
    paths: [
      'password',
      'accessToken',
      'access_token',
      'authorization',
      'cookie',
      'secret',
      'api_key',
      'apiKey',
      '*.password',
      '*.accessToken',
      '*.access_token',
      'req.headers.authorization',
      'req.headers.cookie',
    ],
    remove: true,
  },

  // Custom formatting
  formatters: {
    level: (label) => {
      return { level: label };
    },
  },
});

/**
 * Create a child logger with additional context
 */
export const createLogger = (context: Record<string, any>) => {
  return logger.child(context);
};

/**
 * Logger for webhook processing
 */
export const webhookLogger = createLogger({ component: 'webhook' });

/**
 * Logger for worker processing
 */
export const workerLogger = createLogger({ component: 'worker' });

/**
 * Logger for queue operations
 */
export const queueLogger = createLogger({ component: 'queue' });

/**
 * Logger for database operations
 */
export const dbLogger = createLogger({ component: 'database' });

/**
 * Logger for API routes
 */
export const apiLogger = createLogger({ component: 'api' });

/**
 * Type-safe logging helper for errors
 */
export const logError = (
  error: unknown,
  context?: Record<string, any>
): void => {
  const errorMessage =
    error instanceof Error ? error.message : String(error);
  const errorStack = error instanceof Error ? error.stack : undefined;

  logger.error({
    ...context,
    error: errorMessage,
    stack: errorStack,
  });
};

/**
 * Performance logging helper
 */
export const logPerformance = (
  operation: string,
  duration: number,
  metadata?: Record<string, any>
): void => {
  logger.info({
    operation,
    duration,
    ...metadata,
  }, `Performance: ${operation} completed in ${duration}ms`);
};

/**
 * Log with timing - returns a function to end the timer
 */
export const startTimer = (operation: string, metadata?: Record<string, any>) => {
  const start = Date.now();
  
  return () => {
    const duration = Date.now() - start;
    logPerformance(operation, duration, metadata);
    return duration;
  };
};

// Export default logger
export default logger;
