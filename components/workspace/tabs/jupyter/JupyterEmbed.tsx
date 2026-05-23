// components/workspace/tabs/jupyter/JupyterEmbed.tsx
//
// The actual JupyterHub iframe — auth bridge + theme bridge + spinner
// while we mint a Clerk JWT and build the URL. Plus, since L4, the
// server-lifecycle overlay: when the named server is paused / in
// transition / errored, an absolute overlay covers the iframe with
// the appropriate state, while the iframe itself stays mounted so
// JupyterLab keeps its sessionStorage state across overlays.
//
// On a paused → running transition we bump a local `reloadKey` that
// is concatenated into the iframe `key`. That force-remounts the
// iframe so a stale "Server not running" page from the Hub is
// replaced by a fresh /lab load against the now-running named server.
// The remount is invisible from the user's perspective because the
// overlay was covering the iframe during the transition anyway.

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { buildJupyterIframeUrl } from '@/lib/ml/jupyter/buildIframeUrl';
import { useDarkMode } from '@/context/DarkModeContext';
import { registerJupyterIframe, NODE_IFRAME_RELOAD_EVENT } from '@/lib/jupyter/lab-bridge';
import ServerStatusOverlay from './ServerStatusOverlay';
import type { LifecycleStatus } from './useNotebookServerLifecycle';
import styles from './jupyter.module.css';

interface JupyterEmbedProps {
  hubUrl: string;
  /** JupyterHub named-server name (= the notebook artifact's UUID).
   *  Lands the iframe on /user-redirect/<serverName>/lab/. */
  serverName?: string;
  /** Forces remount of the iframe — pass the notebook id so going from
   *  notebook A → home → notebook B doesn't reuse A's bridge state. */
  embedKey?: string;
  /** When set, the iframe lands on /lab/tree/<defaultTabPath> instead
   *  of the file-browser root. Used by canvas-side "Analyze in Jupyter"
   *  so the seeded `analysis.ipynb` opens directly. */
  defaultTabPath?: string | null;

  /** Lifecycle status from useNotebookServerLifecycle. Drives which
   *  overlay (if any) is rendered on top of the iframe. */
  lifecycleStatus: LifecycleStatus;
  /** Last lifecycle error message; only consumed when status='error'. */
  lifecycleError?: string | null;
  /** Called when the user clicks Resume in the paused overlay. */
  onResume: () => void;
  /** Called when the user clicks Retry in the error overlay. */
  onRetry: () => void;
}

export default function JupyterEmbed({
  hubUrl, serverName, embedKey, defaultTabPath,
  lifecycleStatus, lifecycleError, onResume, onRetry,
}: JupyterEmbedProps) {
  const { getToken } = useAuth();
  const { darkMode } = useDarkMode();

  const [iframeUrl, setIframeUrl] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  /** Bumped when status transitions from down→running so the iframe
   *  reloads against a freshly-spawned server. */
  const [reloadKey, setReloadKey] = useState<number>(0);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeReadyRef = useRef<boolean>(false);
  const darkModeRef = useRef<boolean>(darkMode);
  useEffect(() => { darkModeRef.current = darkMode; }, [darkMode]);

  const sendThemeToIframe = (dark: boolean) => {
    const iframe = iframeRef.current;
    if (!iframe || !iframe.contentWindow || !hubUrl) return;
    iframe.contentWindow.postMessage({ type: 'node:theme', dark }, hubUrl);
  };

  // Listen for the bridge's "ready" announcement so the FIRST theme
  // message lands after the iframe has the listener wired.
  useEffect(() => {
    if (!hubUrl) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== hubUrl) return;
      const data = event.data as { type?: string } | null;
      if (data?.type !== 'node:theme-bridge-ready') return;
      bridgeReadyRef.current = true;
      sendThemeToIframe(darkModeRef.current);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hubUrl]);

  // Reactive: every flip of the parent's darkMode posts again.
  useEffect(() => {
    if (!bridgeReadyRef.current) return;
    sendThemeToIframe(darkMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [darkMode]);

  // Unregister on unmount so the snippet bridge doesn't try to
  // postMessage to a torn-down iframe (notebook switch / tab close).
  useEffect(() => {
    return () => registerJupyterIframe(null, null);
  }, []);

  // External remount request — used by the side-panel picker as the
  // fallback when the iframe-side extension is missing: after a
  // server-side .ipynb write, the YDoc view doesn't pick up the
  // change unless the iframe reloads. Bumping reloadKey triggers a
  // React-driven remount which loads fresh state from disk.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = () => setReloadKey((k) => k + 1);
    window.addEventListener(NODE_IFRAME_RELOAD_EVENT, handler);
    return () => window.removeEventListener(NODE_IFRAME_RELOAD_EVENT, handler);
  }, []);

  // Mint Clerk token + build URL. Re-runs when serverName or
  // defaultTabPath changes — the latter is set on the deep-link path
  // (canvas Analyze in Jupyter), so a deep-linked open and a manual
  // home-grid open produce different iframe targets.
  useEffect(() => {
    let cancelled = false;
    setAuthLoading(true);
    setAuthError(null);
    setIframeUrl(null);

    (async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('No Clerk session token — please sign in again.');
        const url = buildJupyterIframeUrl({
          hubUrl,
          clerkToken: token,
          serverName,
          ipynbPath: defaultTabPath ?? undefined,
        });
        if (!cancelled) setIframeUrl(url);
      } catch (err) {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Auth bridge failed');
        }
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [hubUrl, serverName, defaultTabPath, getToken]);

  // Detect down → running transitions and force-reload the iframe so
  // a stale "Server not running" page is replaced by a fresh /lab.
  const prevLifecycleRef = useRef<LifecycleStatus>(lifecycleStatus);
  useEffect(() => {
    const prev = prevLifecycleRef.current;
    const wasDown =
      prev === 'paused' || prev === 'pausing' || prev === 'resuming';
    if (wasDown && lifecycleStatus === 'running') {
      setReloadKey((k) => k + 1);
    }
    prevLifecycleRef.current = lifecycleStatus;
  }, [lifecycleStatus]);

  // ── Auth bridge gates rendering BEFORE the iframe exists at all ──
  // (iframe URL needs the token; without it there's nothing to render)
  if (authError) {
    return (
      <div className={styles.statePanel}>
        <h3 className={styles.stateTitle}>Couldn't reach Jupyter</h3>
        <p className={styles.stateDesc}>{authError}</p>
      </div>
    );
  }

  if (authLoading || !iframeUrl) {
    return (
      <div className={styles.statePanel}>
        <div className={styles.spinner} />
        <p className={styles.stateMessage}>Authenticating with Jupyter…</p>
      </div>
    );
  }

  // ── Auth bridge OK: iframe always mounts; overlay floats on top ──
  //
  // Critical: only point the iframe at the Hub URL when the named
  // server is actually serving (`running` or in the brief `pausing`
  // window where it's still up). In any other state the Hub returns
  // a 404 / "Server not running" page that bleeds through the
  // overlay's blur. `about:blank` keeps the iframe mounted so the
  // theme bridge / refs stay alive without leaking that 404.
  const iframeAllowedToLoad =
    lifecycleStatus === 'running' || lifecycleStatus === 'pausing';
  const iframeSrc = iframeAllowedToLoad ? iframeUrl : 'about:blank';

  return (
    <>
      <iframe
        ref={iframeRef}
        key={`${embedKey ?? iframeUrl}-${reloadKey}`}
        src={iframeSrc}
        title="JupyterLab"
        className={styles.iframe}
        onLoad={() => {
          bridgeReadyRef.current = false;
          // Register the iframe with the snippet bridge ONLY when it's
          // the real JupyterLab URL — about:blank loads (paused state)
          // don't expose a usable target.
          const win = iframeRef.current?.contentWindow ?? null;
          if (iframeAllowedToLoad && win && hubUrl) {
            registerJupyterIframe(win, hubUrl);
          } else {
            registerJupyterIframe(null, null);
          }
        }}
        // sandbox is intentionally NOT applied — JupyterLab needs full
        // capabilities (cookies, scripts, popups for completion docs,
        // form submission for save dialogs). The trust boundary is the
        // iframe's origin (our own JupyterHub) + its CSP frame-ancestors
        // restricting embedders to this app only.
        allow="clipboard-read; clipboard-write"
      />

      {/* Lifecycle overlay — covers the iframe per status. `checking`
          and `running` deliberately render nothing here; the auth-
          bridge spinner already covers `checking`, and `running` is
          the desired clean state. */}
      {lifecycleStatus === 'paused' && (
        <ServerStatusOverlay kind="paused" onResume={onResume} />
      )}
      {lifecycleStatus === 'resuming' && (
        <ServerStatusOverlay kind="resuming" />
      )}
      {lifecycleStatus === 'pausing' && (
        <ServerStatusOverlay kind="pausing" />
      )}
      {lifecycleStatus === 'error' && (
        <ServerStatusOverlay
          kind="error"
          errorMessage={lifecycleError ?? null}
          onRetry={onRetry}
        />
      )}
    </>
  );
}
