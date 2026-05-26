// lib/ml/runs/use-run-events.test.ts
//
// Pure-parser coverage for the SSE consumer. The hook itself is
// composed of three exported parsers + a reducer; we exercise the
// parsers here. The EventSource lifecycle is generic and well-tested
// upstream — what we own is the wire-shape contract.

import { describe, expect, it } from 'vitest';
import {
  parseErrorEvent,
  parseTerminalEvent,
  parseTimelineEvent,
} from './use-run-events';

// ─────────────────────────────────────────────────────────────────
// parseTimelineEvent
// ─────────────────────────────────────────────────────────────────

describe('parseTimelineEvent', () => {
  it('returns a typed event on a well-formed payload', () => {
    const out = parseTimelineEvent({
      id: 42,
      phase: 'fit',
      ts: '2026-05-26T18:00:00Z',
      payload: { engine: 'autogluon-tabular', stage: 'refit_full' },
    });
    expect(out).toEqual({
      id: 42,
      phase: 'fit',
      ts: '2026-05-26T18:00:00Z',
      payload: { engine: 'autogluon-tabular', stage: 'refit_full' },
    });
  });

  it('returns null when phase is missing or empty', () => {
    expect(parseTimelineEvent({ id: 1, ts: 'x' })).toBeNull();
    expect(parseTimelineEvent({ id: 1, phase: '', ts: 'x' })).toBeNull();
  });

  it('falls back to id=0 + empty payload for missing fields', () => {
    const out = parseTimelineEvent({ phase: 'claim' });
    expect(out?.id).toBe(0);
    expect(out?.payload).toEqual({});
    expect(out?.ts).toBeDefined();
  });

  it('returns null for primitives and arrays', () => {
    expect(parseTimelineEvent(null)).toBeNull();
    expect(parseTimelineEvent('hi')).toBeNull();
    expect(parseTimelineEvent([])).toBeNull();
  });

  it('coerces non-object payload to {} silently', () => {
    const out = parseTimelineEvent({ phase: 'fit', payload: 'not an object' });
    expect(out?.payload).toEqual({});
  });

  it('rejects an array as payload (only plain objects)', () => {
    const out = parseTimelineEvent({ phase: 'fit', payload: [1, 2] });
    expect(out?.payload).toEqual({});
  });
});

// ─────────────────────────────────────────────────────────────────
// parseTerminalEvent
// ─────────────────────────────────────────────────────────────────

describe('parseTerminalEvent', () => {
  it('parses the inner run object on the standard "terminal" payload', () => {
    const out = parseTerminalEvent({
      run: {
        status: 'succeeded',
        error: null,
        error_code: null,
        finished_at: '2026-05-26T18:05:00Z',
        duration_ms: 300_000,
      },
    });
    expect(out).toEqual({
      status: 'succeeded',
      error: null,
      error_code: null,
      finished_at: '2026-05-26T18:05:00Z',
      duration_ms: 300_000,
    });
  });

  it('tolerates a flat payload (no `run` wrapper)', () => {
    const out = parseTerminalEvent({
      status: 'failed',
      error: 'PG cursor closed',
      error_code: 'PERSIST_FAILED',
      finished_at: null,
      duration_ms: null,
    });
    expect(out?.status).toBe('failed');
    expect(out?.error).toBe('PG cursor closed');
    expect(out?.error_code).toBe('PERSIST_FAILED');
  });

  it('returns null when status is missing or not a terminal value', () => {
    expect(parseTerminalEvent({ status: 'running' })).toBeNull();
    expect(parseTerminalEvent({})).toBeNull();
    expect(parseTerminalEvent(null)).toBeNull();
    expect(parseTerminalEvent({ run: { status: 'pending' } })).toBeNull();
  });

  it('handles all three terminal states', () => {
    expect(parseTerminalEvent({ status: 'succeeded' })?.status).toBe('succeeded');
    expect(parseTerminalEvent({ status: 'failed' })?.status).toBe('failed');
    expect(parseTerminalEvent({ status: 'cancelled' })?.status).toBe('cancelled');
  });

  it('coerces non-number duration_ms to null', () => {
    expect(parseTerminalEvent({
      status: 'succeeded', duration_ms: 'not a number',
    })?.duration_ms).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────────
// parseErrorEvent
// ─────────────────────────────────────────────────────────────────

describe('parseErrorEvent', () => {
  it('returns the typed shape on a well-formed payload', () => {
    expect(parseErrorEvent({ code: 'STREAM_TIMEOUT', message: 'connection cap' })).toEqual({
      code: 'STREAM_TIMEOUT',
      message: 'connection cap',
    });
  });

  it('falls back to UNKNOWN for non-object input', () => {
    expect(parseErrorEvent(null)).toEqual({
      code: 'UNKNOWN',
      message: 'SSE error payload was not an object',
    });
    expect(parseErrorEvent('garbage')).toEqual({
      code: 'UNKNOWN',
      message: 'SSE error payload was not an object',
    });
  });

  it('fills missing fields with placeholders rather than throwing', () => {
    expect(parseErrorEvent({})).toEqual({
      code: 'UNKNOWN',
      message: 'No message provided',
    });
    expect(parseErrorEvent({ code: 'BUSY' })).toEqual({
      code: 'BUSY',
      message: 'No message provided',
    });
  });
});
