// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/idempotency.test.ts — Fase 7.1
//
// Solo las helpers puras: clamp de TTL + timestamp derivation. Los
// wrappers RPC (compute_idempotency_key, compute_canonical_payload_hash)
// hitean Supabase — se cubren en integration tests.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import {
  resolveIdempotencyTtlSeconds,
  computeTtlExpiresAt,
  DEFAULT_IDEMPOTENCY_TTL_SECONDS,
  MIN_IDEMPOTENCY_TTL_SECONDS,
  MAX_IDEMPOTENCY_TTL_SECONDS,
} from './idempotency';

describe('resolveIdempotencyTtlSeconds', () => {
  it('returns default when not configured', () => {
    expect(resolveIdempotencyTtlSeconds({})).toBe(DEFAULT_IDEMPOTENCY_TTL_SECONDS);
  });

  it('returns configured value when valid', () => {
    expect(resolveIdempotencyTtlSeconds({ idempotencyTtlSeconds: 3600 })).toBe(3600);
  });

  it('clamps below MIN', () => {
    expect(resolveIdempotencyTtlSeconds({ idempotencyTtlSeconds: 10 })).toBe(MIN_IDEMPOTENCY_TTL_SECONDS);
  });

  it('clamps above MAX', () => {
    expect(resolveIdempotencyTtlSeconds({ idempotencyTtlSeconds: 999_999_999 })).toBe(MAX_IDEMPOTENCY_TTL_SECONDS);
  });

  it('falls back to default on non-number', () => {
    expect(resolveIdempotencyTtlSeconds({ idempotencyTtlSeconds: 'foo' as any })).toBe(DEFAULT_IDEMPOTENCY_TTL_SECONDS);
    expect(resolveIdempotencyTtlSeconds({ idempotencyTtlSeconds: NaN })).toBe(DEFAULT_IDEMPOTENCY_TTL_SECONDS);
  });

  it('floors fractional seconds', () => {
    expect(resolveIdempotencyTtlSeconds({ idempotencyTtlSeconds: 3600.9 })).toBe(3600);
  });
});

describe('computeTtlExpiresAt', () => {
  it('returns ISO ts default-seconds in the future', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const iso = computeTtlExpiresAt({}, now);
    expect(iso).toBe(new Date(now + DEFAULT_IDEMPOTENCY_TTL_SECONDS * 1000).toISOString());
  });

  it('honors custom TTL (clamped)', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    const iso = computeTtlExpiresAt({ idempotencyTtlSeconds: 120 }, now);
    expect(iso).toBe(new Date(now + 120 * 1000).toISOString());
  });

  it('returns null on invalid nowMs', () => {
    expect(computeTtlExpiresAt({}, NaN)).toBeNull();
    expect(computeTtlExpiresAt({}, Infinity)).toBeNull();
  });
});
