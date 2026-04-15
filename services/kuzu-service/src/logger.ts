// services/kuzu-service/src/logger.ts
// ═══════════════════════════════════════════════════════════════════
// Pino logger — mirrors lib/logger/index.ts conventions from the
// main app. Structured JSON in prod, base fields per service.
// ═══════════════════════════════════════════════════════════════════

import pino from 'pino';
import { config } from './config';

export const logger = pino({
  level: config.logLevel,
  base: {
    env: config.nodeEnv,
    service: 'kuzu-service',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
  serializers: {
    error: pino.stdSerializers.err,
    req: pino.stdSerializers.req,
    res: pino.stdSerializers.res,
  },
  redact: {
    paths: [
      'authorization',
      'cookie',
      'secret',
      'apiKey',
      'api_key',
      'req.headers.authorization',
      'req.headers["x-kuzu-auth"]',
    ],
    remove: true,
  },
});
