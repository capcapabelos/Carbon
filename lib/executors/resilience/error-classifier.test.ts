// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/error-classifier.test.ts — Fase 7.1
//
// Cubre los caminos deterministas de classify() — status → code
// canonical → retryable flag. Tests puros, sin I/O.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  classify,
  isRetryableCode,
  ClassifiedError,
  type ErrorCode,
} from './error-classifier';

describe('classify — by HTTP status', () => {
  it('429 → RATE_LIMIT (retryable)', () => {
    const c = classify({ status: 429, message: 'Too Many Requests' });
    expect(c.code).toBe('RATE_LIMIT');
    expect(c.retryable).toBe(true);
    expect(c.statusCode).toBe(429);
  });

  it('500 → TRANSIENT (retryable)', () => {
    const c = classify({ status: 500, message: 'Internal' });
    expect(c.code).toBe('TRANSIENT');
    expect(c.retryable).toBe(true);
  });

  it('504 → TIMEOUT (retryable)', () => {
    const c = classify({ status: 504, message: 'Gateway Timeout' });
    expect(c.code).toBe('TIMEOUT');
    expect(c.retryable).toBe(true);
  });

  it('401 → INVALID_CREDENTIALS (non-retryable)', () => {
    const c = classify({ status: 401, message: 'Unauthorized' });
    expect(c.code).toBe('INVALID_CREDENTIALS');
    expect(c.retryable).toBe(false);
  });

  it('404 → NOT_FOUND (non-retryable)', () => {
    const c = classify({ status: 404, message: 'Missing' });
    expect(c.code).toBe('NOT_FOUND');
    expect(c.retryable).toBe(false);
  });

  it('400 → VALIDATION (non-retryable)', () => {
    const c = classify({ status: 400, message: 'Bad Request' });
    expect(c.code).toBe('VALIDATION');
    expect(c.retryable).toBe(false);
  });
});

describe('classify — by runtime code', () => {
  it('ECONNRESET → TRANSIENT', () => {
    const err = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
    const c = classify(err);
    expect(c.code).toBe('TRANSIENT');
    expect(c.retryable).toBe(true);
  });

  it('ETIMEDOUT → TIMEOUT', () => {
    const err = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
    const c = classify(err);
    expect(c.code).toBe('TIMEOUT');
    expect(c.retryable).toBe(true);
  });
});

describe('classify — passthrough of ClassifiedError', () => {
  it('already-classified errors are returned unchanged', () => {
    const original = new ClassifiedError({
      code: 'RATE_LIMIT',
      retryable: true,
      message: 'already classified',
    });
    const c = classify(original);
    expect(c).toBe(original);
  });
});

describe('classify — unknown fallback', () => {
  it('bare Error → UNKNOWN (non-retryable)', () => {
    const c = classify(new Error('something weird'));
    expect(c.code).toBe('UNKNOWN');
    expect(c.retryable).toBe(false);
  });

  it('plain string → UNKNOWN', () => {
    const c = classify('weird string');
    expect(c.code).toBe('UNKNOWN');
  });
});

describe('isRetryableCode', () => {
  it('RATE_LIMIT/TRANSIENT/TIMEOUT are retryable', () => {
    expect(isRetryableCode('RATE_LIMIT')).toBe(true);
    expect(isRetryableCode('TRANSIENT')).toBe(true);
    expect(isRetryableCode('TIMEOUT')).toBe(true);
  });

  it('INVALID_CREDENTIALS/NOT_FOUND/VALIDATION/PERMANENT/UNKNOWN are not', () => {
    const nonRetryable: ErrorCode[] = ['INVALID_CREDENTIALS', 'NOT_FOUND', 'VALIDATION', 'PERMANENT', 'UNKNOWN'];
    for (const code of nonRetryable) {
      expect(isRetryableCode(code)).toBe(false);
    }
  });
});
