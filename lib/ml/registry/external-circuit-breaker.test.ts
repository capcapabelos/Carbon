// lib/ml/registry/external-circuit-breaker.test.ts
//
// Locks the state-machine contract:
//   • Fresh circuit is closed and allows traffic
//   • N-1 failures don't trip; the Nth does
//   • Open blocks traffic for openDurationMs
//   • After the window, the next attempt transitions to half_open
//   • half_open + success → closed (counter reset)
//   • half_open + failure → open (fresh timer, counter incremented)
//   • Independent keys are independent
//   • reset() wipes all state

import { describe, expect, it } from 'vitest';

import {
  CircuitBreaker,
  externalCircuitKey,
} from './external-circuit-breaker';


/** Manual clock for deterministic time-window tests. */
class Clock {
  private t = 1_000_000;
  now(): number { return this.t; }
  advance(ms: number): void { this.t += ms; }
}


function freshBreaker(opts: { threshold?: number; durationMs?: number } = {}) {
  const clock = new Clock();
  const breaker = new CircuitBreaker(
    {
      failureThreshold: opts.threshold  ?? 5,
      openDurationMs:   opts.durationMs ?? 30_000,
    },
    () => clock.now(),
  );
  return { breaker, clock };
}


// ──────────────────────────────────────────────────────────────────
// Fresh state
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — fresh state', () => {
  it('starts closed and allows traffic', () => {
    const { breaker } = freshBreaker();
    expect(breaker.inspect('k').status).toBe('closed');
    expect(breaker.attempt('k')).toMatchObject({ allowed: true, status: 'closed' });
  });

  it('returns clean state for an unknown key without side effects', () => {
    const { breaker } = freshBreaker();
    breaker.inspect('never-touched');
    breaker.inspect('still-never-touched');
    expect(breaker.inspect('still-never-touched').consecutiveFailures).toBe(0);
  });
});


// ──────────────────────────────────────────────────────────────────
// closed → open transition
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — closed → open', () => {
  it('does NOT trip on threshold-1 failures', () => {
    const { breaker } = freshBreaker({ threshold: 5 });
    for (let i = 0; i < 4; i += 1) breaker.recordFailure('k');
    expect(breaker.inspect('k').status).toBe('closed');
    expect(breaker.inspect('k').consecutiveFailures).toBe(4);
    expect(breaker.attempt('k').allowed).toBe(true);
  });

  it('trips on the Nth failure', () => {
    const { breaker, clock } = freshBreaker({ threshold: 5 });
    for (let i = 0; i < 5; i += 1) breaker.recordFailure('k');
    const state = breaker.inspect('k');
    expect(state.status).toBe('open');
    expect(state.consecutiveFailures).toBe(5);
    expect(state.openedAt).toBe(clock.now());
  });

  it('blocks attempts immediately after tripping', () => {
    const { breaker } = freshBreaker({ threshold: 3 });
    for (let i = 0; i < 3; i += 1) breaker.recordFailure('k');
    const r = breaker.attempt('k');
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      expect(r.openSinceMs).toBe(0);
    }
  });
});


// ──────────────────────────────────────────────────────────────────
// open → half_open transition (time window elapsed)
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — open window', () => {
  it('stays open during the configured duration', () => {
    const { breaker, clock } = freshBreaker({ threshold: 1, durationMs: 30_000 });
    breaker.recordFailure('k');
    clock.advance(10_000);
    expect(breaker.attempt('k').allowed).toBe(false);
    clock.advance(10_000); // total 20s — still inside window
    expect(breaker.attempt('k').allowed).toBe(false);
  });

  it('transitions to half_open the first attempt AFTER the window elapses', () => {
    const { breaker, clock } = freshBreaker({ threshold: 1, durationMs: 30_000 });
    breaker.recordFailure('k');
    clock.advance(30_001);
    const r = breaker.attempt('k');
    expect(r).toMatchObject({ allowed: true, status: 'half_open' });
    expect(breaker.inspect('k').status).toBe('half_open');
  });

  it('surfaces the elapsed open duration in the blocked response (Retry-After hint)', () => {
    const { breaker, clock } = freshBreaker({ threshold: 1, durationMs: 30_000 });
    breaker.recordFailure('k');
    const t0 = clock.now();
    clock.advance(7_500);
    const r = breaker.attempt('k');
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      expect(r.openSinceMs).toBe(7_500);
      expect(r.openedAt).toBe(t0);
    }
  });
});


// ──────────────────────────────────────────────────────────────────
// half_open → closed / open
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — half_open resolution', () => {
  it('closes on a successful probe and resets the counter', () => {
    const { breaker, clock } = freshBreaker({ threshold: 1, durationMs: 30_000 });
    breaker.recordFailure('k');
    clock.advance(30_001);
    breaker.attempt('k');     // enters half_open
    breaker.recordSuccess('k');
    expect(breaker.inspect('k')).toMatchObject({
      status: 'closed',
      consecutiveFailures: 0,
      openedAt: null,
    });
  });

  it('re-opens on a failed probe with a fresh timer', () => {
    const { breaker, clock } = freshBreaker({ threshold: 1, durationMs: 30_000 });
    breaker.recordFailure('k');
    const firstOpenedAt = breaker.inspect('k').openedAt!;
    clock.advance(30_001);
    breaker.attempt('k');     // enters half_open
    clock.advance(5_000);
    breaker.recordFailure('k');
    const state = breaker.inspect('k');
    expect(state.status).toBe('open');
    expect(state.openedAt).toBe(clock.now());
    expect(state.openedAt).toBeGreaterThan(firstOpenedAt);
    expect(state.consecutiveFailures).toBe(2);
  });
});


// ──────────────────────────────────────────────────────────────────
// Recovery in closed state (success resets a partial failure run)
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — recovery in closed state', () => {
  it('resets the consecutive-failure counter on success', () => {
    const { breaker } = freshBreaker({ threshold: 5 });
    breaker.recordFailure('k');
    breaker.recordFailure('k');
    breaker.recordFailure('k');
    expect(breaker.inspect('k').consecutiveFailures).toBe(3);
    breaker.recordSuccess('k');
    expect(breaker.inspect('k')).toMatchObject({
      status: 'closed',
      consecutiveFailures: 0,
    });
  });
});


// ──────────────────────────────────────────────────────────────────
// Key isolation
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — key isolation', () => {
  it('failures on one key never trip another key', () => {
    const { breaker } = freshBreaker({ threshold: 1 });
    breaker.recordFailure('a');
    expect(breaker.inspect('a').status).toBe('open');
    expect(breaker.inspect('b').status).toBe('closed');
    expect(breaker.attempt('b').allowed).toBe(true);
  });
});


// ──────────────────────────────────────────────────────────────────
// reset()
// ──────────────────────────────────────────────────────────────────


describe('CircuitBreaker — reset', () => {
  it('wipes all keys back to clean state', () => {
    const { breaker } = freshBreaker({ threshold: 1 });
    breaker.recordFailure('a');
    breaker.recordFailure('b');
    expect(breaker.inspect('a').status).toBe('open');
    expect(breaker.inspect('b').status).toBe('open');
    breaker.reset();
    expect(breaker.inspect('a').status).toBe('closed');
    expect(breaker.inspect('b').status).toBe('closed');
  });
});


// ──────────────────────────────────────────────────────────────────
// externalCircuitKey
// ──────────────────────────────────────────────────────────────────


describe('externalCircuitKey', () => {
  it('separates state by every tuple component', () => {
    const a = externalCircuitKey('ws-1', 'm-1', 'production');
    const b = externalCircuitKey('ws-1', 'm-1', 'staging');
    const c = externalCircuitKey('ws-1', 'm-2', 'production');
    const d = externalCircuitKey('ws-2', 'm-1', 'production');
    const all = new Set([a, b, c, d]);
    expect(all.size).toBe(4);
  });
});
