// components/workspace/tabs/studio/mlclassic/overview/PhaseTimeline.test.ts
//
// Pure derivation tests for the SSE-driven phase timeline. The hook
// + JSX are exercised at integration time; here we lock in the
// "what status is each catalog phase in?" contract.

import { describe, expect, it } from 'vitest';
import type {
  RunSseError,
  RunTerminalEvent,
  RunTimelineEvent,
} from '@/lib/ml/runs/use-run-events';
import { derivePhaseStatuses } from './PhaseTimeline';

function evt(id: number, phase: string): RunTimelineEvent {
  return { id, phase, ts: '2026-05-26T00:00:00Z', payload: {} };
}

// ─────────────────────────────────────────────────────────────────
// Initial / streaming states
// ─────────────────────────────────────────────────────────────────

describe('derivePhaseStatuses — streaming', () => {
  it('reports every phase as pending when nothing has streamed yet', () => {
    const out = derivePhaseStatuses([], null, null);
    expect(out.every((p) => p.status === 'pending')).toBe(true);
    expect(out.length).toBe(9);
  });

  it('marks earlier phases done + last emitted phase active', () => {
    const events = [evt(1, 'claim'), evt(2, 'download'), evt(3, 'fit')];
    const out = derivePhaseStatuses(events, null, null);
    const byPhase = Object.fromEntries(out.map((p) => [p.phase, p.status]));
    expect(byPhase.claim).toBe('done');
    expect(byPhase.download).toBe('done');
    expect(byPhase.fit).toBe('active');
    expect(byPhase.eval).toBe('pending');
    expect(byPhase.upload).toBe('pending');
  });

  it('handles a phase emitted once + later moves on to the next', () => {
    // Phases emit multiple times in practice (load → load → load with
    // rows_loaded counts). The dedupe is irrelevant for derivation —
    // what matters is what the LAST phase emitted was.
    const events = [
      evt(1, 'claim'),
      evt(2, 'download'),
      evt(3, 'download'),
      evt(4, 'download'),
      evt(5, 'load'),
    ];
    const out = derivePhaseStatuses(events, null, null);
    const byPhase = Object.fromEntries(out.map((p) => [p.phase, p.status]));
    expect(byPhase.download).toBe('done'); // moved on
    expect(byPhase.load).toBe('active');
  });
});

// ─────────────────────────────────────────────────────────────────
// Terminal — succeeded
// ─────────────────────────────────────────────────────────────────

describe('derivePhaseStatuses — succeeded', () => {
  it('marks every phase done regardless of which actually emitted', () => {
    // The trainer may skip phases (e.g. no SHAP); on success the
    // timeline collapses to "all done" because the run produced a
    // complete result.
    const terminal: RunTerminalEvent = {
      status: 'succeeded', error: null, error_code: null,
      finished_at: 'now', duration_ms: 12345,
    };
    const out = derivePhaseStatuses(
      [evt(1, 'claim'), evt(2, 'fit')],   // only two events emitted
      terminal,
      null,
    );
    expect(out.every((p) => p.status === 'done')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────
// Terminal — failed
// ─────────────────────────────────────────────────────────────────

describe('derivePhaseStatuses — failed', () => {
  it('marks the last emitted phase as error, prior as done, later as pending', () => {
    const terminal: RunTerminalEvent = {
      status: 'failed', error: 'OOM in fit', error_code: 'OOM',
      finished_at: 'now', duration_ms: 4000,
    };
    const events = [evt(1, 'claim'), evt(2, 'download'), evt(3, 'fit')];
    const out = derivePhaseStatuses(events, terminal, null);
    const byPhase = Object.fromEntries(out.map((p) => [p.phase, p.status]));
    expect(byPhase.claim).toBe('done');
    expect(byPhase.download).toBe('done');
    expect(byPhase.fit).toBe('error');
    expect(byPhase.eval).toBe('pending');
  });

  it('handles failed runs with zero events (failed at claim)', () => {
    const terminal: RunTerminalEvent = {
      status: 'failed', error: 'snapshot missing', error_code: 'SNAPSHOT_MISSING',
      finished_at: 'now', duration_ms: 100,
    };
    const out = derivePhaseStatuses([], terminal, null);
    // No emitted phase → no "error" pill, just pending across the board.
    expect(out.every((p) => p.status === 'pending')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────
// Terminal — cancelled
// ─────────────────────────────────────────────────────────────────

describe('derivePhaseStatuses — cancelled', () => {
  it('shows the last emitted phase as error (treated like a failure)', () => {
    const terminal: RunTerminalEvent = {
      status: 'cancelled', error: 'user cancelled', error_code: null,
      finished_at: 'now', duration_ms: 200,
    };
    const events = [evt(1, 'claim'), evt(2, 'download')];
    const out = derivePhaseStatuses(events, terminal, null);
    const byPhase = Object.fromEntries(out.map((p) => [p.phase, p.status]));
    expect(byPhase.claim).toBe('done');
    expect(byPhase.download).toBe('error');
  });
});

// ─────────────────────────────────────────────────────────────────
// SSE-level error (no terminal)
// ─────────────────────────────────────────────────────────────────

describe('derivePhaseStatuses — SSE error', () => {
  it('treats an SSE error event same as a failed terminal', () => {
    const error: RunSseError = { code: 'STREAM_FAILURE', message: 'connection dropped' };
    const events = [evt(1, 'claim'), evt(2, 'fit')];
    const out = derivePhaseStatuses(events, null, error);
    const byPhase = Object.fromEntries(out.map((p) => [p.phase, p.status]));
    expect(byPhase.claim).toBe('done');
    expect(byPhase.fit).toBe('error');
    expect(byPhase.eval).toBe('pending');
  });
});

// ─────────────────────────────────────────────────────────────────
// Shape contract
// ─────────────────────────────────────────────────────────────────

describe('derivePhaseStatuses — shape', () => {
  it('returns 9 phases in canonical order', () => {
    const out = derivePhaseStatuses([], null, null);
    expect(out.map((p) => p.phase)).toEqual([
      'claim', 'download', 'load', 'fit', 'leaderboard',
      'eval', 'shap', 'persist', 'upload',
    ]);
  });

  it('every entry carries a human label', () => {
    const out = derivePhaseStatuses([], null, null);
    for (const p of out) {
      expect(p.label.length).toBeGreaterThan(0);
    }
  });
});
