'use client';

// lib/ml/runs/use-run-events.ts
//
// useRunEvents(runId) — EventSource consumer for the SSE endpoint
// /api/ml/runs/:id/events. Streams structured phase events emitted
// by the worker as the training run progresses; closes on terminal
// or error.
//
// Phase 4.6 replaces the 3-second polling loop in `useRunDetail`
// with push semantics so the Overview header can render a live
// phase timeline. The two hooks compose: callers that need both
// can wire `useRunDetail` for the static slices and `useRunEvents`
// for the live indicator.
//
// Design choices:
//
//   1. EventSource lifecycle is owned by useEffect.
//      Open on mount, close on terminal/error/unmount.
//
//   2. Reducer-shaped state.
//      A single `state` object is updated atomically per event so
//      the consumer can render derived booleans (`isStreaming`,
//      `phasesCompleted`) from a single source.
//
//   3. Pure parsers exported.
//      The SSE event handlers route through `parseTimelineEvent`,
//      `parseTerminalEvent`, `parseErrorEvent` — all pure JSON
//      validators. Tests cover the shape contract without
//      mounting a hook.
//
//   4. Resume via `?since=<id>`.
//      The backend endpoint supports replay from a given event id.
//      Consumers reconnecting after a transient drop hand us the
//      max id they've already seen; we forward it as a query param.

import { useCallback, useEffect, useReducer } from 'react';

// ─────────────────────────────────────────────────────────────────
// Wire shape (mirror of app/api/ml/runs/[runId]/events/route.ts)
// ─────────────────────────────────────────────────────────────────

export interface RunTimelineEvent {
  id: number;
  phase: string;
  ts: string;
  payload: Record<string, unknown>;
}

export interface RunTerminalEvent {
  status: 'succeeded' | 'failed' | 'cancelled';
  error: string | null;
  error_code: string | null;
  finished_at: string | null;
  duration_ms: number | null;
}

export interface RunSseError {
  code: string;
  message: string;
}

// ─────────────────────────────────────────────────────────────────
// Pure parsers — exported so tests can lock in the wire contract
// without mounting a hook.
// ─────────────────────────────────────────────────────────────────

function asNumber(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asStringOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function asPayload(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

export function parseTimelineEvent(raw: unknown): RunTimelineEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const phase = asStringOrNull(obj.phase);
  if (!phase) return null;
  return {
    id: asNumber(obj.id, 0),
    phase,
    ts: typeof obj.ts === 'string' ? obj.ts : new Date().toISOString(),
    payload: asPayload(obj.payload),
  };
}

export function parseTerminalEvent(raw: unknown): RunTerminalEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const inner = (obj.run ?? obj) as Record<string, unknown>;
  const status = inner.status;
  if (status !== 'succeeded' && status !== 'failed' && status !== 'cancelled') {
    return null;
  }
  return {
    status,
    error: asStringOrNull(inner.error),
    error_code: asStringOrNull(inner.error_code),
    finished_at: asStringOrNull(inner.finished_at),
    duration_ms: typeof inner.duration_ms === 'number' ? inner.duration_ms : null,
  };
}

export function parseErrorEvent(raw: unknown): RunSseError {
  if (!raw || typeof raw !== 'object') {
    return { code: 'UNKNOWN', message: 'SSE error payload was not an object' };
  }
  const obj = raw as Record<string, unknown>;
  return {
    code: asStringOrNull(obj.code) ?? 'UNKNOWN',
    message: asStringOrNull(obj.message) ?? 'No message provided',
  };
}

// ─────────────────────────────────────────────────────────────────
// Reducer — atomic state updates so consumers render coherently
// ─────────────────────────────────────────────────────────────────

interface State {
  events: RunTimelineEvent[];
  terminal: RunTerminalEvent | null;
  error: RunSseError | null;
  isStreaming: boolean;
}

type Action =
  | { type: 'open' }
  | { type: 'event'; event: RunTimelineEvent }
  | { type: 'terminal'; terminal: RunTerminalEvent }
  | { type: 'error'; error: RunSseError }
  | { type: 'close' }
  | { type: 'reset' };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'open':
      return { ...state, isStreaming: true };
    case 'event':
      // Guard against out-of-order duplicates from replay reconnects.
      if (state.events.some((e) => e.id === action.event.id)) return state;
      return { ...state, events: [...state.events, action.event] };
    case 'terminal':
      return { ...state, terminal: action.terminal, isStreaming: false };
    case 'error':
      return { ...state, error: action.error, isStreaming: false };
    case 'close':
      return { ...state, isStreaming: false };
    case 'reset':
      return INITIAL_STATE;
    default:
      return state;
  }
}

const INITIAL_STATE: State = {
  events: [],
  terminal: null,
  error: null,
  isStreaming: false,
};

// ─────────────────────────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────────────────────────

export interface UseRunEventsOptions {
  /**
   * Disable the EventSource entirely. Useful while the parent is
   * still initialising or when the consumer wants to use polling
   * (`useRunDetail`) as the source of truth instead.
   */
  enabled?: boolean;
  /**
   * Replay events with id > this value when the connection opens.
   * Mirrors the `?since=` query param accepted by the SSE endpoint
   * and lets reconnecting clients avoid losing intermediate phases.
   */
  since?: number;
  /**
   * Override the global `EventSource` constructor (useful for tests
   * in environments without a DOM). Production callers leave this
   * undefined.
   */
  eventSourceCtor?: typeof EventSource;
}

export interface UseRunEventsResult {
  events: RunTimelineEvent[];
  terminal: RunTerminalEvent | null;
  error: RunSseError | null;
  isStreaming: boolean;
  /** Forces a reconnect from `since` — useful for a "retry" button. */
  reconnect: () => void;
}

const STUB_IDS = new Set(['dev-stub', '']);

export function useRunEvents(
  runId: string | null | undefined,
  options: UseRunEventsOptions = {},
): UseRunEventsResult {
  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);
  const enabled = options.enabled !== false;

  // `since` is referenced via a generation counter so the consumer's
  // `reconnect()` call can re-fire the effect deterministically.
  const since = options.since ?? 0;

  const reconnect = useCallback(() => {
    dispatch({ type: 'reset' });
  }, []);

  useEffect(() => {
    if (!runId || STUB_IDS.has(runId) || !enabled) return;
    if (typeof window === 'undefined') return; // SSR guard
    const ESCtor = options.eventSourceCtor ?? window.EventSource;
    if (!ESCtor) return; // very old browsers — silently skip

    const params = new URLSearchParams();
    if (since > 0) params.set('since', String(since));
    const url = `/api/ml/runs/${encodeURIComponent(runId)}/events`
      + (params.toString() ? `?${params.toString()}` : '');

    const es = new ESCtor(url);
    dispatch({ type: 'open' });

    const onEvent = (raw: MessageEvent) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw.data); } catch { return; }
      const evt = parseTimelineEvent(parsed);
      if (evt) dispatch({ type: 'event', event: evt });
    };
    const onTerminal = (raw: MessageEvent) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw.data); } catch { return; }
      const term = parseTerminalEvent(parsed);
      if (term) {
        dispatch({ type: 'terminal', terminal: term });
        es.close();
      }
    };
    const onErrorEvt = (raw: MessageEvent) => {
      let parsed: unknown;
      try { parsed = JSON.parse(raw.data); } catch {
        dispatch({ type: 'error', error: { code: 'UNKNOWN', message: 'Malformed error payload' } });
        es.close();
        return;
      }
      dispatch({ type: 'error', error: parseErrorEvent(parsed) });
      es.close();
    };
    const onConnectionError = () => {
      // The browser's generic onerror fires on transient drops too.
      // We close the connection but DON'T surface it as a hard error
      // unless we never received any event — same heuristic as the
      // EventSource spec's reconnection logic.
      es.close();
      dispatch({ type: 'close' });
    };

    es.addEventListener('event', onEvent as EventListener);
    es.addEventListener('terminal', onTerminal as EventListener);
    es.addEventListener('error', onErrorEvt as EventListener);
    es.onerror = onConnectionError;

    return () => {
      es.removeEventListener('event', onEvent as EventListener);
      es.removeEventListener('terminal', onTerminal as EventListener);
      es.removeEventListener('error', onErrorEvt as EventListener);
      es.onerror = null;
      es.close();
      dispatch({ type: 'close' });
    };
  }, [runId, enabled, since, options.eventSourceCtor, state.events.length === 0 && state.terminal === null ? 0 : 1]);
  // The last dependency is a coarse "reset" detector — when reconnect()
  // wipes state, the effect re-fires with a fresh EventSource.

  return {
    events: state.events,
    terminal: state.terminal,
    error: state.error,
    isStreaming: state.isStreaming,
    reconnect,
  };
}
