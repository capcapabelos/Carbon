// services/kuzu-service/src/http/hmac.ts
// ═══════════════════════════════════════════════════════════════════
// HMAC-SHA256 request authentication.
//
// The Vercel client sends:
//   X-Kuzu-Auth: <hex hmac of raw request body, key = KUZU_AUTH_SECRET>
//   X-Kuzu-Timestamp: <unix-ms when the request was signed>
//
// This middleware:
//   1. Validates timestamp is within ±5 minutes (replay protection)
//   2. Recomputes HMAC over `${timestamp}.${rawBody}` and compares
//      using timingSafeEqual (no early-exit side channels)
//
// The raw body is captured by express.json's `verify` hook in server.ts
// and stashed on req.rawBody.
// ═══════════════════════════════════════════════════════════════════

import { createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { config } from '../config';
import { unauthorized } from './errors';

const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

declare module 'express-serve-static-core' {
  interface Request {
    rawBody?: Buffer;
  }
}

function computeSignature(timestamp: string, rawBody: Buffer): string {
  return createHmac('sha256', config.authSecret)
    .update(timestamp)
    .update('.')
    .update(rawBody)
    .digest('hex');
}

export function verifyHmac(req: Request, _res: Response, next: NextFunction): void {
  const provided = req.header('x-kuzu-auth');
  const ts = req.header('x-kuzu-timestamp');

  if (!provided || !ts) {
    return next(unauthorized('missing signature headers'));
  }

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) {
    return next(unauthorized('invalid timestamp'));
  }

  if (Math.abs(Date.now() - tsNum) > MAX_CLOCK_SKEW_MS) {
    return next(unauthorized('signature expired or clock skew too large'));
  }

  if (!req.rawBody) {
    // express.json() must run with `verify` capturing rawBody before this
    return next(unauthorized('raw body unavailable'));
  }

  const expected = computeSignature(ts, req.rawBody);
  const a = Buffer.from(provided, 'hex');
  const b = Buffer.from(expected, 'hex');

  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return next(unauthorized());
  }

  next();
}

/** Exported so a test or a CLI tool can sign a payload identically. */
export function signPayload(timestamp: number, rawBody: string | Buffer): string {
  const buf = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  return computeSignature(String(timestamp), buf);
}
