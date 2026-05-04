// lib/jupyter/lab-bridge.ts
//
// Communication contract between the Node shell (parent window) and
// the JupyterLab UI inside the embedded iframe.
//
// Two distinct roles, do not confuse:
//   • lib/notebooks/jupyterContents.ts   — talks to the JupyterHub
//     REST API (server-to-server, lifecycle: spawn / pause / stop /
//     fs cleanup, plus the user-server `/api/sessions` listing).
//   • lib/jupyter/lab-bridge.ts (this)   — client-side hooks that
//     consume the bridge endpoints and surface state to React.
//
// Today the only signal we expose is "what notebooks are open in
// JupyterLab right now". It comes from the user-server's REST
// `/api/sessions` proxied through `/api/notebooks/:id/lab/tabs`.
// Terminals / consoles / raw-file widgets are filtered server-side.
//
// Future: a JupyterLab extension will posture-message back richer
// state (active cell, focused tab, run results). When that lands,
// new hooks live here next to this one.

'use client';

import { useEffect, useState } from 'react';

// ─────────────────────────────────────────────────────────────────
// Iframe registry — module-level singleton
// ─────────────────────────────────────────────────────────────────
//
// Only one Jupyter iframe is mounted at a time (the shell renders
// one workspace tab at a time, and notebook tabs reuse the same
// iframe with a remount-key). JupyterEmbed registers its
// contentWindow + origin on load; the snippet bridge reads them
// when the user picks a tab. A React Context is overkill for a
// single-instance signal that crosses one or two component
// boundaries; the module-level ref keeps call sites trivial.

interface JupyterIframeRegistration {
  window: Window;
  origin: string;
}

let registered: JupyterIframeRegistration | null = null;
let snippetBridgeReady = false;
const pendingReplies = new Map<string, ReturnType<typeof setTimeout>>();

export function registerJupyterIframe(window: Window | null, origin: string | null): void {
  registered = window && origin ? { window, origin } : null;
  if (!registered) snippetBridgeReady = false;
}

export function getRegisteredJupyterIframe(): JupyterIframeRegistration | null {
  return registered;
}

// ─────────────────────────────────────────────────────────────────
// Reply listener — installed once per page on module load
// ─────────────────────────────────────────────────────────────────
//
// All diagnostic chatter from the iframe-side extension comes through
// here (the `snippet-bridge-ready` announcement on load, and the
// `:reply` events tagged with the original requestId). Logging in
// the parent's console — instead of the iframe's — keeps the
// debugging session in one place; cross-frame DevTools navigation
// is a notorious DX pitfall.

interface InboundBridgeMessage {
  ns?: unknown;
  type?: unknown;
  requestId?: unknown;
  ok?: unknown;
  error?: unknown;
}

function installBridgeListeners(): void {
  if (typeof window === 'undefined') return;
  const flag = '__nodeLabBridgeListenersInstalled' as const;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if ((window as any)[flag]) return;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any)[flag] = true;

  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as InboundBridgeMessage | null;
    if (!data || data.ns !== 'node') return;

    if (data.type === 'snippet-bridge-ready') {
      snippetBridgeReady = true;
      // eslint-disable-next-line no-console
      console.info('%c[lab-bridge] ✓ snippet-bridge-ready', 'color:#22c55e;font-weight:bold', {
        origin: event.origin,
      });
      return;
    }

    if (
      data.type === 'snippet.insertAndRun:reply' ||
      data.type === 'terminal.openAndRun:reply'
    ) {
      const requestId = typeof data.requestId === 'string' ? data.requestId : '<no-id>';
      const ok = data.ok === true;
      const errMsg = typeof data.error === 'string' ? data.error : null;
      const timer = pendingReplies.get(requestId);
      if (timer) {
        clearTimeout(timer);
        pendingReplies.delete(requestId);
      }
      const color = ok ? '#22c55e' : '#ef4444';
      const tag = ok ? '✓ ok' : `✗ ${errMsg ?? 'failed'}`;
      // eslint-disable-next-line no-console
      console.info(
        `%c[lab-bridge] ← ${data.type} ${tag}`,
        `color:${color};font-weight:bold`,
        { requestId, origin: event.origin },
      );
      return;
    }
  });

  // Convenience: expose a manual diagnostics helper on `window` so
  // anyone debugging in the console can peek at the bridge state.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).__nodeLabBridgeDiag = () => {
    // eslint-disable-next-line no-console
    console.group('[lab-bridge] diagnostics');
    // eslint-disable-next-line no-console
    console.log('iframe registered :', !!registered);
    if (registered) {
      // eslint-disable-next-line no-console
      console.log('  origin           :', registered.origin);
    }
    // eslint-disable-next-line no-console
    console.log('snippet-bridge-ready announced:', snippetBridgeReady);
    // eslint-disable-next-line no-console
    console.log('pending requests :', pendingReplies.size);
    // eslint-disable-next-line no-console
    console.groupEnd();
  };
}

// Run once on first import in the browser.
installBridgeListeners();

export interface OpenNotebookTab {
  /** Jupyter session id. */
  sessionId: string;
  /** Path of the .ipynb relative to the named server's notebook_dir. */
  path: string;
  /** Display name (basename of `path`). */
  name: string;
  /** Kernel name, e.g. 'python3'. Null when the session has no kernel. */
  kernelName: string | null;
  /** 'idle' | 'busy' | 'starting' | 'unknown' | etc. */
  kernelStatus: string | null;
  /** ISO timestamp of last kernel activity, when reported. */
  lastActivity: string | null;
}

export interface OpenNotebookTabsState {
  tabs: OpenNotebookTab[];
  loading: boolean;
  error: string | null;
}

/**
 * Subscribe to the open notebook tabs of the named server backing
 * this artifact. Re-fetches on each `notebookId` change. The picker
 * mounts only while the dropdown is open, so the fetch fires when
 * the user actually wants to see the list.
 */
export function useOpenNotebookTabs(notebookId: string): OpenNotebookTabsState {
  const [state, setState] = useState<OpenNotebookTabsState>({
    tabs: [],
    loading: true,
    error: null,
  });

  useEffect(() => {
    if (!notebookId) {
      setState({ tabs: [], loading: false, error: null });
      return;
    }
    const ac = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: null }));

    fetch(`/api/notebooks/${notebookId}/lab/tabs`, { signal: ac.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ tabs: OpenNotebookTab[]; error?: string; message?: string }>;
      })
      .then((body) => {
        if (ac.signal.aborted) return;
        setState({
          tabs: Array.isArray(body.tabs) ? body.tabs : [],
          loading: false,
          // Hub-level soft errors arrive as 200 with an `error` field;
          // surface the message but don't throw.
          error: body.error ? body.message ?? body.error : null,
        });
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        setState({
          tabs: [],
          loading: false,
          error: err instanceof Error ? err.message : 'failed to load tabs',
        });
      });

    return () => ac.abort();
  }, [notebookId]);

  return state;
}

// ─────────────────────────────────────────────────────────────────
// Snippet bridge — parent → iframe postMessage
// ─────────────────────────────────────────────────────────────────
//
// Wire-protocol contract (must stay in sync with the iframe-side
// extension at services/jupyterhub/extensions/snippet-bridge):
//
//   parent → iframe : {
//     ns: 'node',
//     type: 'snippet.insertAndRun',
//     target: { path: <ipynb path> },
//     code: <string>,
//     requestId: <uuid>,
//   }
//   iframe → parent : {
//     ns: 'node',
//     type: 'snippet.insertAndRun:reply',
//     requestId: <uuid>,
//     ok: <boolean>,
//     error: <string|null>,
//   }
//
// Today we fire-and-forget: the user sees the cell appear in the
// iframe directly. A reply listener can be added later for richer
// UX (toasts, retry, "extension not installed" warnings).

export interface SnippetTarget {
  /** .ipynb path as reported by /api/sessions for the target tab. */
  tabPath: string;
}

export interface SendSnippetResult {
  /** False when the iframe hasn't registered yet — caller should
   *  surface "open a notebook first" or similar. */
  delivered: boolean;
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function trackReply(requestId: string, kind: string, timeoutMs = 5000): void {
  const timer = setTimeout(() => {
    if (pendingReplies.delete(requestId)) {
      // eslint-disable-next-line no-console
      console.warn(
        `%c[lab-bridge] ✗ no reply for ${kind} after ${timeoutMs / 1000}s`,
        'color:#f59e0b;font-weight:bold',
        {
          requestId,
          likelyCauses: [
            'origin not in iframe allowlist (STORELY_SNIPPET_BRIDGE_ORIGINS) — most common when the parent runs on localhost but the deployed Hub only allows the prod URL',
            'extension not installed in the running Hub container',
            'targetOrigin mismatches the iframe origin (postMessage dropped by browser)',
          ],
          snippetBridgeReadyEverAnnounced: snippetBridgeReady,
        },
      );
    }
  }, timeoutMs);
  pendingReplies.set(requestId, timer);
}

export function sendSnippetToTab(opts: {
  tabPath: string;
  code: string;
}): SendSnippetResult {
  const reg = getRegisteredJupyterIframe();
  if (!reg) {
    // eslint-disable-next-line no-console
    console.warn('[lab-bridge] sendSnippetToTab: no iframe registered yet — message dropped');
    return { delivered: false };
  }
  if (!snippetBridgeReady) {
    // eslint-disable-next-line no-console
    console.warn(
      '[lab-bridge] sendSnippetToTab: iframe registered but snippet-bridge-ready never received — extension may not be installed in the running container, or it loaded before the parent was ready to listen',
    );
  }
  const requestId = newRequestId();
  // eslint-disable-next-line no-console
  console.info('[lab-bridge] → snippet.insertAndRun', {
    targetOrigin: reg.origin,
    tabPath: opts.tabPath,
    requestId,
  });
  trackReply(requestId, 'snippet.insertAndRun');
  reg.window.postMessage(
    {
      ns: 'node',
      type: 'snippet.insertAndRun',
      target: { path: opts.tabPath },
      code: opts.code,
      requestId,
    },
    reg.origin,
  );
  return { delivered: true };
}

/**
 * Open a fresh terminal tab in JupyterLab and run a shell command in
 * it. Handler lives in the same iframe-side extension as
 * `sendSnippetToTab` (see services/jupyterhub/extensions/snippet-bridge).
 *
 * Used by the "Install" section's Run button — running `pip install`
 * in a side terminal keeps the install output visible without
 * polluting the active notebook.
 */
export function openTerminalAndRun(opts: { command: string }): SendSnippetResult {
  const reg = getRegisteredJupyterIframe();
  if (!reg) {
    // eslint-disable-next-line no-console
    console.warn('[lab-bridge] openTerminalAndRun: no iframe registered yet — message dropped');
    return { delivered: false };
  }
  const requestId = newRequestId();
  // eslint-disable-next-line no-console
  console.info('[lab-bridge] → terminal.openAndRun', {
    targetOrigin: reg.origin,
    command: opts.command,
    requestId,
  });
  trackReply(requestId, 'terminal.openAndRun');
  reg.window.postMessage(
    {
      ns: 'node',
      type: 'terminal.openAndRun',
      command: opts.command,
      requestId,
    },
    reg.origin,
  );
  return { delivered: true };
}
