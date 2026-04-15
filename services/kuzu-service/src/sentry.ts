// services/kuzu-service/src/sentry.ts
// ═══════════════════════════════════════════════════════════════════
// Sentry initialization — same pattern as lib/monitoring/sentry.ts
// in the main app, scoped to this service.
// ═══════════════════════════════════════════════════════════════════

import * as Sentry from '@sentry/node';
import { config } from './config';
import { logger } from './logger';

export function initSentry(): void {
  if (!config.sentryDsn) {
    logger.warn('SENTRY_DSN not set — error tracking disabled');
    return;
  }

  Sentry.init({
    dsn: config.sentryDsn,
    environment: config.nodeEnv,
    sampleRate: 1.0,
    tracesSampleRate: config.nodeEnv === 'production' ? 0.1 : 1.0,
    initialScope: {
      tags: { service: 'kuzu-service' },
    },
  });

  logger.info('Sentry initialized');
}

export { Sentry };
