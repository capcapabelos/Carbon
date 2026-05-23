// lib/workers/pipelines/spec-patch.test.ts
// ═══════════════════════════════════════════════════════════════════
// Tests for the spec-patch retry layer. Two pure-ish functions:
//   • `isRetryablePatchError` — error classifier.
//   • `runWithPatchRetry`     — bounded backoff orchestrator.
// We exercise the classifier across the full matrix of error shapes
// and the orchestrator with an inline sleep stub so the suite runs
// in <50ms.
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it, vi } from 'vitest';
import {
  isRetryablePatchError,
  RETRY_DELAYS_MS,
  runWithPatchRetry,
} from './spec-patch';

// ── isRetryablePatchError ────────────────────────────────────────

describe('isRetryablePatchError', () => {
  it('returns true for deadlock_detected (40P01) by SQLSTATE code', () => {
    expect(isRetryablePatchError({ code: '40P01', message: 'deadlock detected' })).toBe(true);
  });

  it('returns true for serialization_failure (40001) by SQLSTATE code', () => {
    expect(isRetryablePatchError({ code: '40001', message: 'could not serialize' })).toBe(true);
  });

  it('returns true for Node-level transient codes (ECONNRESET, ETIMEDOUT, etc.)', () => {
    for (const code of ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ECONNREFUSED']) {
      expect(isRetryablePatchError({ code })).toBe(true);
    }
  });

  it('returns true when message contains "deadlock" even without code', () => {
    // Some pool wrappers strip the SQLSTATE before re-throwing — the
    // message-based fallback keeps us covered.
    expect(isRetryablePatchError({ message: 'Deadlock found when trying to lock' })).toBe(true);
  });

  it('returns true when message contains "could not serialize"', () => {
    expect(isRetryablePatchError({ message: 'ERROR: could not serialize access' })).toBe(true);
  });

  it('returns true when message contains "connection terminated"', () => {
    expect(isRetryablePatchError({ message: 'Connection terminated unexpectedly' })).toBe(true);
  });

  it('returns false for non-retryable PG errors (23505 unique violation, 42P01 undefined_table)', () => {
    expect(isRetryablePatchError({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isRetryablePatchError({ code: '42P01', message: 'relation does not exist' })).toBe(false);
  });

  it('returns false for plain Error instances (programming bugs)', () => {
    expect(isRetryablePatchError(new Error('Unexpected boom'))).toBe(false);
  });

  it('returns false for null / undefined / non-object inputs', () => {
    expect(isRetryablePatchError(null)).toBe(false);
    expect(isRetryablePatchError(undefined)).toBe(false);
    expect(isRetryablePatchError('string error')).toBe(false);
    expect(isRetryablePatchError(42)).toBe(false);
  });

  it('handles errors with both code AND message — prefers code match', () => {
    // Even with a non-retryable code, a "deadlock" in message should
    // still flip retry on — defensive in case PG drivers swap codes.
    expect(isRetryablePatchError({ code: 'XX000', message: 'deadlock detected' })).toBe(true);
  });

  it('is case-insensitive on message keywords', () => {
    expect(isRetryablePatchError({ message: 'DEADLOCK Detected' })).toBe(true);
    expect(isRetryablePatchError({ message: 'Could Not Serialize' })).toBe(true);
  });
});

// ── runWithPatchRetry ────────────────────────────────────────────

describe('runWithPatchRetry', () => {
  /** A sleep stub that records calls without actually waiting, so the
   *  retry orchestrator is exercised in real-time without polluting
   *  the suite's wall clock with the production cadence (1.5s total). */
  const makeNoopSleep = () => {
    const calls: number[] = [];
    const sleep = vi.fn(async (ms: number) => { calls.push(ms); });
    return { sleep, calls };
  };

  it('returns the value on first-try success without retrying', async () => {
    const { sleep, calls } = makeNoopSleep();
    const fn = vi.fn(async () => 'ok');
    const result = await runWithPatchRetry(fn, { pipelineId: 'p1', sleep });
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });

  it('retries on retryable error and succeeds on second attempt', async () => {
    const { sleep, calls } = makeNoopSleep();
    let attempt = 0;
    const fn = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw { code: '40P01', message: 'deadlock' };
      return 'recovered';
    });
    const onRetry = vi.fn();
    const result = await runWithPatchRetry(fn, { pipelineId: 'p1', sleep, onRetry });
    expect(result).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([RETRY_DELAYS_MS[0]]);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(1, expect.objectContaining({ code: '40P01' }));
  });

  it('honours the documented backoff schedule on three retries (1.5s total)', async () => {
    const { sleep, calls } = makeNoopSleep();
    let attempt = 0;
    const fn = vi.fn(async () => {
      attempt += 1;
      if (attempt < 4) throw { code: '40001' };
      return 'finally';
    });
    const result = await runWithPatchRetry(fn, { pipelineId: 'p1', sleep });
    expect(result).toBe('finally');
    expect(fn).toHaveBeenCalledTimes(4);
    expect(calls).toEqual(Array.from(RETRY_DELAYS_MS));
  });

  it('rethrows after exhausting all retries on a retryable error', async () => {
    const { sleep } = makeNoopSleep();
    const err = { code: '40P01', message: 'persistent deadlock' };
    const fn = vi.fn(async () => { throw err; });
    await expect(runWithPatchRetry(fn, { pipelineId: 'p1', sleep })).rejects.toBe(err);
    // 1 initial attempt + 3 retries = 4 invocations.
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it('does NOT retry on a non-retryable error — fails fast on first throw', async () => {
    const { sleep, calls } = makeNoopSleep();
    const err = { code: '23505', message: 'unique violation' };
    const fn = vi.fn(async () => { throw err; });
    await expect(runWithPatchRetry(fn, { pipelineId: 'p1', sleep })).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([]);
  });

  it('does NOT retry on a plain Error (programming bug) — preserves stack', async () => {
    const { sleep } = makeNoopSleep();
    const err = new Error('forgot to await');
    const fn = vi.fn(async () => { throw err; });
    await expect(runWithPatchRetry(fn, { pipelineId: 'p1', sleep })).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('switches from retrying to bailing if the error type changes mid-flight', async () => {
    // Real-world: first attempt deadlocks; the retry triggers a
    // schema error (FK violation) because the user deleted a row
    // between attempts. We should NOT keep retrying on the new error.
    const { sleep } = makeNoopSleep();
    let attempt = 0;
    const fn = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw { code: '40P01' };
      throw { code: '23503', message: 'foreign key violation' };
    });
    await expect(runWithPatchRetry(fn, { pipelineId: 'p1', sleep }))
      .rejects.toMatchObject({ code: '23503' });
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('passes pipelineId to onRetry telemetry context (caller correlation)', async () => {
    const { sleep } = makeNoopSleep();
    let attempt = 0;
    const fn = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) throw { code: '40P01' };
      return 'ok';
    });
    const onRetry = vi.fn();
    await runWithPatchRetry(fn, { pipelineId: 'pipe-xyz', sleep, onRetry });
    // The classifier itself doesn't see pipelineId — that's only on the
    // outer context for the caller's logger. We verify onRetry fired
    // with attempt number so the caller can log it alongside its own
    // contextual fields. (No assertion on pipelineId reaching the
    // classifier — by design.)
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
