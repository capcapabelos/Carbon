// services/kuzu-service/src/server.ts
// ═══════════════════════════════════════════════════════════════════
// Kuzu Service entrypoint — Express server.
//
// Public surface:
//   GET  /health          → liveness + cache stats (open)
//   GET  /metrics         → Prometheus scrape (open)
//   POST /query           → run cypher against a hydrated graph (HMAC)
//   POST /query/scoped    → run cypher against an ephemeral guided DB (HMAC)
//   POST /evict           → force-evict a graph from cache (HMAC)
// ═══════════════════════════════════════════════════════════════════

import express, { type Request, type Response, type NextFunction } from 'express';
import pinoHttp, { type Options as PinoHttpOptions } from 'pino-http';
import { register, collectDefaultMetrics } from 'prom-client';

import { config } from './config';
import { logger } from './logger';
import { initSentry, Sentry } from './sentry';
import { graphManager } from './graph-manager';
import { shutdownClients } from './clients';
import { verifyHmac } from './http/hmac';
import { apiRateLimiter } from './http/rate-limit';
import { HttpError } from './http/errors';
import { queryRouter } from './routes/query';
import { evictRouter } from './routes/evict';
import { startInvalidationSubscriber, stopInvalidationSubscriber } from './subscribers/invalidation';
import { shutdownRedis } from './redis';

// ── Boot ────────────────────────────────────────────────────────
initSentry();
collectDefaultMetrics({ prefix: 'kuzu_service_' });

const app = express();

// Parse JSON bodies (queries + cypher payloads). Limit defends
// against accidentally huge requests; real cypher fits in << 1 MB.
// `verify` captures the raw bytes for HMAC verification — must match
// exactly what the client signed.
app.use(
  express.json({
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as Request).rawBody = buf;
    },
  }),
);

// Structured per-request logs. Mirror the prod log format used in workers.
// Cast: pino-http v10 narrows logger level union; our base pino logger
// uses default levels which are compatible at runtime but mistyped here.
const httpLoggerOpts = {
  logger,
  customLogLevel: (_req: unknown, res: { statusCode: number }, err: Error | undefined) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
} as unknown as PinoHttpOptions;

app.use(pinoHttp(httpLoggerOpts));

// ── Open routes ─────────────────────────────────────────────────

app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'kuzu-service',
    version: process.env.npm_package_version ?? '0.1.0',
    uptime: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    cache: graphManager.stats(),
  });
});

app.get('/metrics', async (_req: Request, res: Response) => {
  res.setHeader('Content-Type', register.contentType);
  res.send(await register.metrics());
});

// ── Authenticated routes — rate-limit first (cheap), then HMAC ────
// Rate limit runs before HMAC so a flood of unauthenticated garbage
// can't waste CPU on signature verification.

app.use(apiRateLimiter);
app.use(verifyHmac);
app.use(queryRouter);
app.use(evictRouter);

// 404
app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'not_found', path: req.path });
});

// Centralized error handler — last middleware. Distinguishes typed
// HttpError (expected client/protocol errors) from anything else (5xx).
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) {
    if (err.status >= 500 && config.sentryDsn) Sentry.captureException(err);
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }
  logger.error({ err }, 'Unhandled request error');
  if (config.sentryDsn) Sentry.captureException(err);
  res.status(500).json({ error: 'internal_error', message: err.message });
});

// ── Listen ──────────────────────────────────────────────────────

const server = app.listen(config.port, () => {
  logger.info(
    {
      port: config.port,
      env: config.nodeEnv,
      memoryBudgetMb: config.kuzuMemoryBudgetMb,
      maxGraphs: config.kuzuMaxGraphs,
    },
    'kuzu-service listening',
  );
});

// Start invalidation subscriber. We don't await — Redis ready event
// fires async; HTTP can serve before it's ready, and the worst case is
// briefly stale data on a graph that just got re-imported.
startInvalidationSubscriber().catch((err) => {
  logger.error({ err }, 'invalidation subscriber failed to start');
  if (config.sentryDsn) Sentry.captureException(err);
});

// ── Graceful shutdown ───────────────────────────────────────────

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'Shutting down kuzu-service');

  server.close(() => {
    logger.info('HTTP server closed');
  });

  await stopInvalidationSubscriber().catch(() => undefined);
  logger.info('Subscribers stopped');

  await graphManager.shutdown();
  logger.info('GraphManager drained');

  await shutdownRedis();
  await shutdownClients();
  logger.info('Clients closed');

  if (config.sentryDsn) {
    await Sentry.close(2000);
  }

  // Give in-flight requests up to 10s to drain before hard exit
  setTimeout(() => {
    logger.warn('Forced exit after shutdown timeout');
    process.exit(0);
  }, 10_000).unref();
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaughtException');
  if (config.sentryDsn) Sentry.captureException(err);
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.fatal({ reason }, 'unhandledRejection');
  if (config.sentryDsn) Sentry.captureException(reason);
  process.exit(1);
});
