// services/kuzu-service/src/http/rate-limit.ts
// ═══════════════════════════════════════════════════════════════════
// Per-IP rate limiting for the kuzu-service public endpoints.
//
// In-memory limiter (default express-rate-limit store) is enough for
// a single-pod deployment. When we horizontally scale to multiple
// pods we'll switch to rate-limit-redis so limits are enforced
// globally — the Redis connection is already available.
//
// Budget: 300 req/min per IP. Legit traffic comes from a small pool
// of Vercel edge IPs, so this is generous for a shared client.
// Abusive clients still get 429 quickly.
// ═══════════════════════════════════════════════════════════════════

import rateLimit from 'express-rate-limit';
import type { Request, Response } from 'express';
import { logger } from '../logger';

const WINDOW_MS = 60 * 1000;     // 1 minute
const MAX_PER_WINDOW = 300;      // 300 req/min/IP

export const apiRateLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: MAX_PER_WINDOW,
  standardHeaders: 'draft-7',    // RateLimit-* headers
  legacyHeaders: false,          // no X-RateLimit-* (deprecated)
  handler: (req: Request, res: Response) => {
    logger.warn(
      { ip: req.ip, path: req.path },
      'rate limit exceeded',
    );
    res.status(429).json({
      error: 'rate_limited',
      message: 'Too many requests. Please retry after a short delay.',
    });
  },
  // Count only POST (our query/evict surface). Health + metrics pass through.
  skip: (req) => req.method !== 'POST',
});
