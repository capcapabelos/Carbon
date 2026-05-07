// components/workspace/tabs/jupyter/side-panel/environment/useEnvironment.ts
//
// Adaptive-polling hook for the Libraries panel. Mirrors the
// shape of useNotebookServerLifecycle so the two feel like a
// pair: GET on mount, polling tied to status, visibility-driven
// re-check, AbortController guard against unmount + id swaps.
//
// Status → poll cadence (matches the env-builder's expected
// throughput, NOT Hub spawn which is much faster):
//
//   ready    → no poll (steady state)
//   idle     → no poll (waiting on user)
//   failed   → no poll (waiting on user retry)
//   queued   → 2_000 ms
//   solving  → 2_000 ms
//   building → 1_000 ms
//
// On `visibilitychange → visible` we always re-fetch immediately,
// catching the case where the user tabbed away during a build.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type {
  EnvBuildStatus,
  NotebookEnvironment,
} from '@/lib/notebooks/environments/types';

const POLL_MS: Record<EnvBuildStatus, number | null> = {
  idle: null,
  ready: null,
  failed: null,
  queued: 2_000,
  solving: 2_000,
  building: 1_000,
};

export interface UseEnvironmentState {
  environment: NotebookEnvironment | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
}

export function useEnvironment(
  notebookId: string | null,
): UseEnvironmentState {
  const [environment, setEnvironment] = useState<NotebookEnvironment | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeIdRef = useRef<string | null>(notebookId);
  useEffect(() => { activeIdRef.current = notebookId; }, [notebookId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  const fetchOnce = useCallback(async (id: string): Promise<void> => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const res = await fetch(
        `/api/notebooks/${encodeURIComponent(id)}/environment`,
        { method: 'GET', cache: 'no-store', signal: ctrl.signal },
      );
      const body = await res.json().catch(() => ({} as any));
      if (!mountedRef.current || activeIdRef.current !== id) return;
      if (!res.ok) {
        setError(body?.message || body?.error || `HTTP ${res.status}`);
        return;
      }
      setEnvironment(body.environment ?? null);
      setError(null);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (!mountedRef.current || activeIdRef.current !== id) return;
      setError(err instanceof Error ? err.message : 'Environment fetch failed');
    }
  }, []);

  const reload = useCallback(async (): Promise<void> => {
    const id = activeIdRef.current;
    if (!id) return;
    await fetchOnce(id);
  }, [fetchOnce]);

  // ── Initial fetch + notebook-swap reset ───────────────────────
  useEffect(() => {
    if (!notebookId) {
      setEnvironment(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    fetchOnce(notebookId).finally(() => {
      if (mountedRef.current && activeIdRef.current === notebookId) {
        setLoading(false);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId]);

  // ── Adaptive polling tied to current status ──────────────────
  useEffect(() => {
    if (!notebookId || !environment) return;
    const interval = POLL_MS[environment.buildStatus];
    if (interval == null) return;

    pollTimerRef.current = setInterval(() => {
      void fetchOnce(notebookId);
    }, interval);

    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [notebookId, environment?.buildStatus, environment, fetchOnce]);

  // ── Visibility-driven refresh ─────────────────────────────────
  useEffect(() => {
    if (!notebookId) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void fetchOnce(notebookId);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [notebookId, fetchOnce]);

  return { environment, loading, error, reload };
}
