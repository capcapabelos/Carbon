// components/workspace/tabs/jupyter/useNotebookServerLifecycle.ts
//
// React hook that owns the lifecycle of a notebook artifact's
// JupyterHub named server from the frontend's perspective.
//
// State machine (six states):
//
//   checking   — initial fetch in flight, no UI decision yet
//   running    — server is up; iframe should render normally
//   paused     — server is down (idle-culled or never spawned); show overlay
//   resuming   — POST in flight or Hub reports `pending=spawn`; show overlay+spinner
//   pausing    — DELETE in flight or Hub reports `pending=stop`; show overlay+spinner
//   error      — last operation failed; show overlay+retry; no auto-poll
//
// Polling cadence — adaptive so we are responsive when the user is
// actively waiting and quiet when there's nothing to watch:
//
//   running     → 60 000 ms  (background, catches idle culler)
//   paused      → 30 000 ms  (cheap, in case Hub spawned us externally)
//   resuming    →  1 500 ms  (user is waiting; need fast UI updates)
//   pausing     →  1 500 ms  (same)
//   checking    → no poll    (already in flight)
//   error       → no poll    (wait for user retry)
//
// On top of cadence-based polling, every `visibilitychange → visible`
// triggers an immediate refresh — that's what catches the
// "back-from-the-night" case where the page was hidden long enough
// for the Hub idle culler to stop the server.
//
// Auto-resume on entry: when refresh() discovers `paused` AND the
// caller signalled `autoResumeIfPaused: true` (mount + visibility
// crossings), the hook issues `resume()` immediately so the user
// never has to click the Resume button after the idle culler
// reaped the kernel. The flag is NOT passed by polling/Retry/
// mutation paths, so a manual pause-and-stay flow is respected
// (the polling tick that re-discovers paused doesn't unpause it).
//
// Mutations (resume / pause / restart) optimistically set a
// transitioning state, then issue the request; the server returns
// the fresh status so we apply it without an extra GET. Failures
// reset to 'error' with the message string.
//
// All async paths are guarded against unmount + notebookId change
// via AbortController + a mounted ref.

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  NamedServerInfo,
  NamedServerStatus,
} from '@/lib/notebooks/jupyterContents';

export type LifecycleStatus =
  | 'checking'
  | NamedServerStatus
  | 'error';

interface LifecycleState {
  status: LifecycleStatus;
  error: string | null;
}

export interface RefreshOptions {
  /** When true and the discovered status is 'paused', the hook
   *  immediately issues a resume() before returning. Caller-driven
   *  so polling cadence (which would unpause a manually-paused
   *  notebook) stays opted-out by default. */
  autoResumeIfPaused?: boolean;
}

export interface UseNotebookServerLifecycle {
  status: LifecycleStatus;
  error: string | null;
  /** Re-issue a status check without changing the local state first.
   *  Used by the UI's "Retry" button after errors. */
  refresh: (opts?: RefreshOptions) => Promise<void>;
  /** Resume / spawn. Idempotent on the server side. */
  resume: () => Promise<void>;
  /** Pause without removing the Hub record (preserves notebook_dir). */
  pause: () => Promise<void>;
  /** Pause + resume in one trip; same end-state as `resume()` from
   *  paused, but cleanly bounces a hung kernel. */
  restart: () => Promise<void>;
}

const POLL_INTERVAL_MS: Record<LifecycleStatus, number | null> = {
  checking: null,
  running:   60_000,
  paused:    30_000,
  resuming:    1_500,
  pausing:     1_500,
  error:    null,
};


export function useNotebookServerLifecycle(
  notebookId: string | null,
): UseNotebookServerLifecycle {
  const [state, setState] = useState<LifecycleState>({
    status: 'checking',
    error: null,
  });

  // Ref-based controls so async work can self-cancel without
  // dragging extra deps through the useCallback chain.
  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Cooldown guard for auto-resume: when mount + visibilitychange
  // race on first paint, both can land a refresh that returns
  // 'paused' before either's setState propagates. The ref dedupes
  // so we don't issue two POSTs back-to-back. Cleared when status
  // leaves 'paused' (the resume succeeded, or user paused again).
  const autoResumeInflightRef = useRef(false);

  // Track the latest notebookId so a stale in-flight response from a
  // previous notebook can't bleed into the new one's state.
  const activeNotebookIdRef = useRef<string | null>(notebookId);
  useEffect(() => { activeNotebookIdRef.current = notebookId; }, [notebookId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  // ── Status fetch (GET) ───────────────────────────────────
  const fetchStatus = useCallback(async (id: string): Promise<NamedServerInfo> => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const res = await fetch(`/api/notebooks/${id}/server`, {
      method: 'GET',
      cache: 'no-store',
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => ({} as any));
    if (!res.ok) {
      throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
    }
    return body as NamedServerInfo;
  }, []);

  // Forward-declared via ref so refresh() can trigger auto-resume
  // without depending on `resume`'s identity (which is itself a
  // useCallback declared later, closing over callMutation). The ref
  // is populated after resume() is defined; on first paint that's
  // by the very next render, before any refresh call lands.
  const resumeFnRef = useRef<(() => Promise<void>) | null>(null);

  const refresh = useCallback(async (opts?: RefreshOptions): Promise<void> => {
    const id = activeNotebookIdRef.current;
    if (!id) return;
    try {
      const info = await fetchStatus(id);
      if (!mountedRef.current || activeNotebookIdRef.current !== id) return;
      setState({ status: info.status, error: null });

      // Auto-resume on entry: when this refresh was driven by user
      // intent (mount or visibility crossing) and the server is down,
      // unpause it without making the user click. Polling/Retry never
      // pass the flag, so a deliberate pause-and-stay is respected.
      if (
        info.status === 'paused' &&
        opts?.autoResumeIfPaused === true &&
        !autoResumeInflightRef.current &&
        resumeFnRef.current
      ) {
        autoResumeInflightRef.current = true;
        // Fire-and-forget; resumeFnRef.current handles its own
        // optimistic state + error path.
        void resumeFnRef.current();
      } else if (info.status !== 'paused') {
        // Status drifted off 'paused' (resume succeeded, manual
        // restart, etc) — clear the cooldown so a future idle-cull
        // cycle can auto-resume again.
        autoResumeInflightRef.current = false;
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (!mountedRef.current || activeNotebookIdRef.current !== id) return;
      setState({
        status: 'error',
        error: err instanceof Error ? err.message : 'Status check failed',
      });
    }
  }, [fetchStatus]);

  // ── Mount + notebookId change: optimistic-resume on entry ─
  // The user just navigated into this notebook with intent to use it.
  // We POST /server straight away instead of GET-then-maybe-POST so
  // the iframe shows a spinner the instant the tab mounts rather than
  // flashing the "Server paused" overlay during the status roundtrip.
  //
  // POST /server is idempotent on the Hub side:
  //   • already running → response carries status='running', we land
  //     there without any spawn cost
  //   • paused          → kicks off spawn, response carries
  //     status='resuming', polling later flips to 'running'
  //
  // Visibility refresh + cadence polling below still detect drift
  // (idle-culler, external pause); this branch just removes the
  // mount-time GET that was making "instant open" feel laggy.
  useEffect(() => {
    if (!notebookId) {
      setState({ status: 'checking', error: null });
      return;
    }
    setState({ status: 'resuming', error: null });
    autoResumeInflightRef.current = true;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    fetch(`/api/notebooks/${notebookId}/server`, {
      method: 'POST',
      cache: 'no-store',
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const body = await res.json().catch(() => ({} as Record<string, unknown>));
        if (!res.ok) {
          const msg = typeof body.message === 'string' ? body.message
            : typeof body.error === 'string' ? body.error
            : `HTTP ${res.status}`;
          throw new Error(msg);
        }
        return body as NamedServerInfo;
      })
      .then((info) => {
        if (!mountedRef.current || activeNotebookIdRef.current !== notebookId) return;
        setState({ status: info.status, error: null });
      })
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (!mountedRef.current || activeNotebookIdRef.current !== notebookId) return;
        setState({
          status: 'error',
          error: err instanceof Error ? err.message : 'Resume failed',
        });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notebookId]);

  // ── Cadence-based polling ─────────────────────────────────
  // setInterval (not setTimeout) so the loop self-reprograms even
  // when refresh() doesn't change the state — without this, a long
  // `pausing` or `resuming` transition that returns the same status
  // on every poll would silently stop checking after the first
  // tick (React skips the re-render → useEffect doesn't re-run →
  // a setTimeout-based loop dies).
  useEffect(() => {
    if (!notebookId) return;
    const interval = POLL_INTERVAL_MS[state.status];
    if (interval == null) return;

    pollTimerRef.current = setInterval(() => {
      refresh();
    }, interval);

    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [notebookId, state.status, refresh]);

  // ── Visibility-based immediate check ──────────────────────
  // Catches the "tab hidden overnight, idle culler killed the
  // server" case: the moment the user comes back to the tab we
  // verify the status before they realise the iframe is broken.
  // Auto-resume the server if we find it paused — same intent
  // signal as initial mount: the user just turned attention back
  // to this tab, so they want it usable.
  useEffect(() => {
    if (!notebookId) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        refresh({ autoResumeIfPaused: true });
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [notebookId, refresh]);

  // ── Mutations (resume / pause / restart) ──────────────────
  const callMutation = useCallback(async (
    method: 'POST' | 'DELETE',
    pathSuffix: string,
    optimisticStatus: 'resuming' | 'pausing',
  ): Promise<void> => {
    const id = activeNotebookIdRef.current;
    if (!id) return;
    setState({ status: optimisticStatus, error: null });
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    try {
      const res = await fetch(`/api/notebooks/${id}/server${pathSuffix}`, {
        method,
        cache: 'no-store',
        signal: ctrl.signal,
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) {
        throw new Error(body?.message || body?.error || `HTTP ${res.status}`);
      }
      if (!mountedRef.current || activeNotebookIdRef.current !== id) return;
      const info = body as NamedServerInfo;
      setState({ status: info.status, error: null });
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      if (!mountedRef.current || activeNotebookIdRef.current !== id) return;
      setState({
        status: 'error',
        error: err instanceof Error ? err.message : 'Operation failed',
      });
    }
  }, []);

  const resume  = useCallback(() => callMutation('POST',   '',         'resuming'), [callMutation]);
  const pause   = useCallback(() => callMutation('DELETE', '',         'pausing'),  [callMutation]);
  const restart = useCallback(() => callMutation('POST',   '/restart', 'resuming'), [callMutation]);

  // Wire resume into the ref so refresh()'s auto-resume branch can
  // call it without a deps cycle. Updates whenever resume's identity
  // changes (currently only when callMutation does, which is never).
  useEffect(() => {
    resumeFnRef.current = resume;
  }, [resume]);

  return {
    status: state.status,
    error: state.error,
    refresh,
    resume,
    pause,
    restart,
  };
}
