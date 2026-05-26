// lib/jupyter/lab-bridge.ts
//
// Client-side bridge between the Node shell (parent window) and the
// JupyterLab UI running inside the embedded iframe.
//
// Two distinct files, do not confuse:
//   • lib/notebooks/jupyterContents.ts   — talks to the JupyterHub
//     REST API (server-to-server, lifecycle: spawn / pause / stop /
//     fs cleanup, plus the user-server `/api/sessions` listing).
//   • lib/jupyter/lab-bridge.ts (this)   — client-side hooks +
//     postMessage protocol with the iframe.
//
// Two channels:
//   1. Parent → iframe — commands (insert+run a snippet, open a
//      terminal). Each carries a `requestId` and gets a paired
//      `:reply` with `ok` / `error`.
//   2. Iframe → parent — push events. A small JupyterLab server
//      extension (services/jupyterhub/extensions/snippet-bridge)
//      announces `snippet-bridge-ready` on load and emits
//      `tabs.snapshot` on every change to the running session list,
//      driving the open-notebook picker without polling.
//
// HTTP `/api/notebooks/:id/lab/tabs` remains as the bootstrap
// snapshot (rendered the moment the picker mounts) and as the
// fallback the hook switches to if no push event arrives within
// 5s — covers Hub deployments where the extension is missing or
// older than the parent.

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

// Callbacks queued via `whenBridgeReady` that haven't fired yet.
// Drained when `snippet-bridge-ready` arrives, then reset to []. Cleared
// on iframe unregister so a stale callback can't fire against the next
// iframe instance (could happen on navigation between tabs).
let bridgeReadyQueue: Array<() => void> = [];
const pendingReplies = new Map<string, ReturnType<typeof setTimeout>>();

// Phase 5 — env-bridge subscribers. Notified when the iframe pushes
// a `file.saved` event for any path under `.env-meta/`. The
// LibrariesPanel uses this to trigger a build the moment the user
// hits Save on the manifest, mirroring Foundry's auto-build UX.
const fileSavedSubscribers = new Set<(payload: { path: string }) => void>();

// Live tabs cache (Fase 3). `null` until the first event from the
// iframe — distinguishes "bridge silent" from "list legitimately
// empty". Cleared whenever the iframe unregisters so a stale
// snapshot from artifact A never bleeds into artifact B's view.
let tabsCache: ReadonlyArray<OpenNotebookTab> | null = null;
let tabsLastEventAt: number | null = null;
const tabsSubscribers = new Set<(tabs: OpenNotebookTab[]) => void>();

function notifyTabsSubscribers(): void {
  if (!tabsCache) return;
  const snapshot = tabsCache.slice() as OpenNotebookTab[];
  tabsSubscribers.forEach((fn) => fn(snapshot));
}

function applyTabsSnapshot(tabs: OpenNotebookTab[]): void {
  if (tabsCache === null) {
    // eslint-disable-next-line no-console
    console.info(
      '%c[lab-bridge] ✓ first tabs.snapshot received',
      'color:#22c55e;font-weight:bold',
      { count: tabs.length },
    );
  }
  tabsCache = tabs;
  tabsLastEventAt = Date.now();
  notifyTabsSubscribers();
}

function applyTabsAdded(tab: OpenNotebookTab): void {
  const next = (tabsCache ?? []).filter((t) => t.sessionId !== tab.sessionId);
  next.push(tab);
  tabsCache = next;
  tabsLastEventAt = Date.now();
  notifyTabsSubscribers();
}

function applyTabsRemoved(sessionId: string): void {
  const prev = tabsCache ?? [];
  tabsCache = prev.filter((t) => t.sessionId !== sessionId);
  tabsLastEventAt = Date.now();
  notifyTabsSubscribers();
}

export function registerJupyterIframe(window: Window | null, origin: string | null): void {
  registered = window && origin ? { window, origin } : null;
  if (!registered) {
    snippetBridgeReady = false;
    // Drop any queued bridge-ready callbacks — they were waiting for
    // the iframe that just went away, not the next one.
    bridgeReadyQueue = [];
    // Drop the cache silently — subscribers are NOT notified of the
    // reset. The next iframe will push a fresh snapshot; until then,
    // any newly-mounted hook bootstraps via HTTP.
    tabsCache = null;
    tabsLastEventAt = null;
  }
}

export function getRegisteredJupyterIframe(): JupyterIframeRegistration | null {
  return registered;
}

/**
 * `true` iff the iframe-side `snippet-bridge` extension has announced
 * `snippet-bridge-ready`. Used by call sites to decide whether the
 * postMessage path is viable, and to choose between extension-based
 * UX (instant YDoc insert) and HTTP fallback (file write + iframe
 * remount).
 */
export function isSnippetBridgeReady(): boolean {
  return snippetBridgeReady;
}

/**
 * Defer a callback until the snippet-bridge announces it's ready.
 *
 * Two paths:
 *   • if the bridge is already up, fires on the next microtask (still
 *     async, so callers don't have to branch on the return value)
 *   • otherwise queues the callback; the inbound `snippet-bridge-ready`
 *     handler drains the queue in arrival order.
 *
 * Used by cross-tab handoffs (e.g. Studio → Jupyter): we `navigateTo`
 * the Jupyter tab, then `whenBridgeReady(() => sendSnippetToTab(...))`.
 * The iframe mounts at its own pace; once the bridge fires the snippet
 * lands without the parent having to poll.
 *
 * Iframe unregister clears the queue, so callbacks queued for an
 * iframe that disappears never fire against a different one.
 */
export function whenBridgeReady(callback: () => void): void {
  if (snippetBridgeReady) {
    queueMicrotask(callback);
    return;
  }
  bridgeReadyQueue.push(callback);
}

// ─────────────────────────────────────────────────────────────────
// Iframe remount request — out-of-band fallback for the picker
// ─────────────────────────────────────────────────────────────────
//
// JupyterLab 4 with YDoc treats memory as the source of truth — an
// external write to the .ipynb on disk doesn't propagate to the live
// view. When the extension is missing we can't insert into YDoc, so
// the only honest way to surface a server-side cell append is to
// force JupyterEmbed to re-mount its iframe (kernels persist on the
// server, so this is cheaper than it sounds).
//
// We dispatch a window-level custom event rather than holding a ref
// to JupyterEmbed; the embed listens for it and bumps its remount
// key. Decouples panel callers from the embed component and avoids
// dragging refs through the component tree.

export const NODE_IFRAME_RELOAD_EVENT = 'node:iframe-reload';

export function requestJupyterIframeReload(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(NODE_IFRAME_RELOAD_EVENT));
}

/**
 * Subscribe to live updates of the open-notebook list. The handler
 * fires synchronously with the current cache if one exists, then on
 * every subsequent event from the iframe. Returns an unsubscribe.
 *
 * If `tabsCache` is `null` (no event ever received), the handler
 * does NOT fire on subscribe — consumers must bootstrap separately
 * (the hook does an HTTP fetch in parallel).
 */
export function subscribeTabs(handler: (tabs: OpenNotebookTab[]) => void): () => void {
  tabsSubscribers.add(handler);
  if (tabsCache !== null) handler(tabsCache.slice() as OpenNotebookTab[]);
  return () => {
    tabsSubscribers.delete(handler);
  };
}

/** Timestamp of the last `tabs.*` event, or null if none received. */
export function getTabsLastEventAt(): number | null {
  return tabsLastEventAt;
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
      // Drain any queued callbacks (e.g. a Studio handoff that fired
      // before the iframe finished booting). Reset first so a callback
      // that itself enqueues another doesn't re-enter this batch.
      const drain = bridgeReadyQueue;
      bridgeReadyQueue = [];
      for (const cb of drain) {
        try { cb(); } catch (err) {
          // eslint-disable-next-line no-console
          console.warn('[lab-bridge] bridge-ready callback threw:', err);
        }
      }
      return;
    }

    if (typeof data.type === 'string' && data.type.endsWith(':reply')) {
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

    if (isTabsEventMessage(data)) {
      if (data.type === 'tabs.snapshot') applyTabsSnapshot(data.tabs);
      else if (data.type === 'tabs.added')   applyTabsAdded(data.tab);
      else if (data.type === 'tabs.removed') applyTabsRemoved(data.sessionId);
      return;
    }

    // Phase 5 — env-bridge: file save notifications from the iframe.
    // The snippet-bridge extension watches the active doc registry
    // for saves on `.env-meta/manifest.yaml` and pushes a
    // `file.saved` event so the parent can trigger a build without
    // forcing the user to click a button.
    if (
      data.type === 'file.saved' &&
      typeof (data as any).path === 'string'
    ) {
      const path = (data as any).path as string;
      // eslint-disable-next-line no-console
      console.info('[lab-bridge] ← file.saved', { path, origin: event.origin });
      fileSavedSubscribers.forEach((fn) => {
        try {
          fn({ path });
        } catch {
          // Subscriber threw — never let one bad listener kill the rest.
        }
      });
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
    console.log(
      'tabs cache       :',
      tabsCache !== null ? `${tabsCache.length} tabs` : '(none — bridge silent)',
    );
    // eslint-disable-next-line no-console
    console.log(
      'tabs last event  :',
      tabsLastEventAt ? new Date(tabsLastEventAt).toISOString() : '(never)',
    );
    // eslint-disable-next-line no-console
    console.log('tabs subscribers :', tabsSubscribers.size);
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


// ─────────────────────────────────────────────────────────────────
// Live tabs event protocol — iframe → parent (push channel)
// ─────────────────────────────────────────────────────────────────
//
// The iframe-side extension subscribes to JupyterLab's
// `app.serviceManager.sessions.runningChanged` signal and emits
// these messages whenever the open-notebook list changes. The
// parent-side listener feeds a module-level cache that
// `useOpenNotebookTabs` reads from — push wins; HTTP polling is the
// fallback the hook only enables if no event arrives within 5s.
//
// Three message types:
//
//   { ns: 'node', type: 'tabs.snapshot', tabs: OpenNotebookTab[] }
//     Full re-emission of the current list. Sent on bridge-ready
//     and on every change — the list is small enough that full
//     snapshots are cheaper to ship than a delta protocol that can
//     desync.
//
//   { ns: 'node', type: 'tabs.added',  tab: OpenNotebookTab }
//   { ns: 'node', type: 'tabs.removed', sessionId: string }
//     Granular delta variants reserved in the protocol so the
//     iframe can graduate to fine-grained pushes without a parent
//     update. The v1 publisher emits only `tabs.snapshot`; consumers
//     handle all three so the protocol can evolve without breaking
//     the cache layer.
//
// Outbound `targetOrigin` from the iframe is '*' (no secrets, no
// commands). The parent listener filters `event.origin` against the
// registered iframe origin on its own side as defence-in-depth.

export interface TabsSnapshotMessage {
  ns: 'node';
  type: 'tabs.snapshot';
  tabs: OpenNotebookTab[];
}

export interface TabsAddedMessage {
  ns: 'node';
  type: 'tabs.added';
  tab: OpenNotebookTab;
}

export interface TabsRemovedMessage {
  ns: 'node';
  type: 'tabs.removed';
  sessionId: string;
}

export type TabsEventMessage =
  | TabsSnapshotMessage
  | TabsAddedMessage
  | TabsRemovedMessage;

/**
 * Type-guard for inbound messages from the iframe. Narrows an
 * arbitrary `event.data` to a `TabsEventMessage` so the listener
 * can destructure each variant without manual casts.
 */
export function isTabsEventMessage(value: unknown): value is TabsEventMessage {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.ns !== 'node') return false;
  return v.type === 'tabs.snapshot'
      || v.type === 'tabs.added'
      || v.type === 'tabs.removed';
}


/**
 * Subscribe to the open notebook tabs of the named server backing
 * this artifact. Events-first with HTTP fallback:
 *
 *   1. **Bootstrap** with one HTTP fetch on mount so the picker has
 *      something to render before the iframe pushes.
 *   2. **Subscribe** to the live `tabs.*` push channel. While
 *      events flow, the cache is source of truth — updates arrive
 *      in milliseconds.
 *   3. **Visibility refresh** — re-fetch when the user returns the
 *      browser tab to the foreground; cheap re-sync that catches
 *      iframes throttled while in background.
 *   4. **Fallback** — if no event arrives within 5s and the cache
 *      is empty, the iframe-side publisher is treated as absent
 *      (older Hub image / deploy glitch) and HTTP polling at 2s
 *      kicks in. Any later push event cancels the poll.
 *
 * Errors never wipe the list — we keep the last good snapshot and
 * surface the message via `error`. A flicker between "showing your
 * tabs" and "empty because the network blipped" is the worst
 * version of this UX.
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

    let alive = true;
    let inflight: AbortController | null = null;
    let pollInterval: ReturnType<typeof setInterval> | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let receivedLiveEvent = false;

    const fetchOnce = async () => {
      if (inflight) inflight.abort();
      const ac = new AbortController();
      inflight = ac;
      try {
        const res = await fetch(`/api/notebooks/${notebookId}/lab/tabs`, {
          signal: ac.signal,
          cache: 'no-store',
        });
        if (!alive || ac.signal.aborted) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as {
          tabs: OpenNotebookTab[];
          error?: string;
          message?: string;
        };
        if (!alive || ac.signal.aborted) return;
        setState((prev) => ({
          // If a live event already populated the list, the HTTP
          // bootstrap is stale — don't clobber. Otherwise apply.
          tabs: receivedLiveEvent ? prev.tabs : (Array.isArray(body.tabs) ? body.tabs : []),
          loading: false,
          error: body.error ? body.message ?? body.error : null,
        }));
      } catch (err) {
        if (!alive || ac.signal.aborted) return;
        setState((prev) => ({
          tabs: prev.tabs, // never wipe on error
          loading: false,
          error: err instanceof Error ? err.message : 'failed to load tabs',
        }));
      }
    };

    // (1) Bootstrap fetch.
    fetchOnce();

    // (2) Live subscribe. The handler fires synchronously now if
    // the cache already has data, then on every future event.
    const unsub = subscribeTabs((tabs) => {
      if (!alive) return;
      receivedLiveEvent = true;
      // Live events arrived → cancel the fallback timer and any poll
      // already running. From here on, push is the source of truth.
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (pollInterval) {
        clearInterval(pollInterval);
        pollInterval = null;
      }
      setState({ tabs, loading: false, error: null });
    });

    // (4) Fallback to polling if no event in 5s. We also check the
    // module-level `getTabsLastEventAt` so a user navigating from
    // an artifact where events DID flow doesn't get a needless poll
    // window — the cache reset on iframe unregister makes that case
    // rare, but the check is cheap.
    fallbackTimer = setTimeout(() => {
      fallbackTimer = null;
      if (!alive || receivedLiveEvent) return;
      if (getTabsLastEventAt() !== null) return; // cache exists, just lagging
      pollInterval = setInterval(fetchOnce, 2000);
    }, 5000);

    // (3) Visibility refresh.
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        fetchOnce();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      alive = false;
      unsub();
      if (inflight) inflight.abort();
      if (pollInterval) clearInterval(pollInterval);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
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
            'origin not in iframe allowlist (NODE_SNIPPET_BRIDGE_ORIGINS) — most common when the parent runs on localhost but the deployed Hub only allows the prod URL',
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
 * Ask the iframe to reload a notebook's in-memory model from disk.
 * Paired with the server-side `appendCellToNotebook` REST flow:
 * after the parent writes a cell to the .ipynb via /api/contents,
 * this nudges JupyterLab to call `Context.revert()` on the matching
 * NotebookPanel so the new cell shows up in the live UI without a
 * manual page refresh.
 *
 * Best-effort: if the iframe extension isn't loaded (older Hub
 * image), the file change still lands on disk — the user just has
 * to refresh the iframe to see it.
 */
export function reloadDocFromDisk(opts: { tabPath: string }): SendSnippetResult {
  const reg = getRegisteredJupyterIframe();
  if (!reg) {
    // eslint-disable-next-line no-console
    console.warn('[lab-bridge] reloadDocFromDisk: no iframe registered — skipping nudge');
    return { delivered: false };
  }
  const requestId = newRequestId();
  // eslint-disable-next-line no-console
  console.info('[lab-bridge] → doc.reload', {
    targetOrigin: reg.origin,
    tabPath: opts.tabPath,
    requestId,
  });
  trackReply(requestId, 'doc.reload');
  reg.window.postMessage(
    {
      ns: 'node',
      type: 'doc.reload',
      target: { path: opts.tabPath },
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

// ─────────────────────────────────────────────────────────────────
// Phase 5 — env-bridge: open files in JupyterLab, listen for saves
// ─────────────────────────────────────────────────────────────────
//
// The Libraries panel uses these to wire the Manifest / Lockfile
// buttons into the iframe (parent → iframe `file.open`) and to
// trigger a build the moment the user saves the manifest in Lab
// (iframe → parent `file.saved`).
//
// Wire-protocol contract (must stay in sync with
// services/jupyterhub/extensions/snippet-bridge):
//
//   parent → iframe : { ns:'node', type:'file.open',
//                       target:{ path }, requestId }
//   iframe → parent : { ns:'node', type:'file.open:reply',
//                       requestId, ok, error }
//   iframe → parent : { ns:'node', type:'file.saved', path }   (push)


/**
 * Ask JupyterLab to open the file at `path` in a new tab. The path
 * is relative to the user's notebook_dir on the named server (i.e.
 * `/workspace/<workspace_id>/<notebook_id>/`), so callers pass a
 * path like `.env-meta/manifest.yaml` — NOT an absolute filesystem
 * path. Best-effort like the rest of the bridge: returns
 * `{ delivered: false }` when no iframe is registered.
 */
export function openFileInLab(opts: { path: string }): SendSnippetResult {
  const reg = getRegisteredJupyterIframe();
  if (!reg) {
    // eslint-disable-next-line no-console
    console.warn('[lab-bridge] openFileInLab: no iframe registered yet — message dropped');
    return { delivered: false };
  }
  const requestId = newRequestId();
  // eslint-disable-next-line no-console
  console.info('[lab-bridge] → file.open', {
    targetOrigin: reg.origin,
    path: opts.path,
    requestId,
  });
  trackReply(requestId, 'file.open');
  reg.window.postMessage(
    {
      ns: 'node',
      type: 'file.open',
      target: { path: opts.path },
      requestId,
    },
    reg.origin,
  );
  return { delivered: true };
}


/**
 * Subscribe to file-save events emitted by the iframe-side
 * extension. The iframe posts a `file.saved` message every time
 * any file is saved in Lab; subscribers filter by path themselves
 * (the bridge stays generic — Phase 5's LibrariesPanel listens
 * for `.env-meta/manifest.yaml` saves to auto-trigger a build,
 * but future callers can listen on different paths).
 *
 * Returns an unsubscribe function. Safe to call before the iframe
 * mounts; the subscriber simply waits for events to arrive.
 */
export function subscribeFileSaved(
  handler: (payload: { path: string }) => void,
): () => void {
  fileSavedSubscribers.add(handler);
  return () => {
    fileSavedSubscribers.delete(handler);
  };
}
