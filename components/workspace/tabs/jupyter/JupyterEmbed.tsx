// components/workspace/tabs/jupyter/JupyterEmbed.tsx
//
// The actual JupyterHub iframe — auth bridge + theme bridge + spinner
// while we mint a Clerk JWT and build the URL. This is the same
// machinery the previous JupyterTab had inline; it now takes an
// optional `notebookPath` so the home grid can route the embed to a
// specific .ipynb instead of the default Lab landing.

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { buildJupyterIframeUrl } from '@/lib/ml/jupyter/buildIframeUrl';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from './jupyter.module.css';

interface JupyterEmbedProps {
  hubUrl: string;
  /** JupyterHub named-server name (= the notebook artifact's UUID).
   *  Lands the iframe on /user-redirect/<serverName>/lab/ — the
   *  full Lab UI scoped to that named server's per-artifact filesystem. */
  serverName?: string;
  /** Forces remount of the iframe — pass the notebook id so going from
   *  notebook A → home → notebook B doesn't reuse A's bridge state. */
  embedKey?: string;
}

export default function JupyterEmbed({ hubUrl, serverName, embedKey }: JupyterEmbedProps) {
  const { getToken } = useAuth();
  const { darkMode } = useDarkMode();

  const [iframeUrl, setIframeUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeReadyRef = useRef<boolean>(false);
  const darkModeRef = useRef<boolean>(darkMode);
  useEffect(() => { darkModeRef.current = darkMode; }, [darkMode]);

  const sendThemeToIframe = (dark: boolean) => {
    const iframe = iframeRef.current;
    if (!iframe || !iframe.contentWindow || !hubUrl) return;
    iframe.contentWindow.postMessage({ type: 'storely:theme', dark }, hubUrl);
  };

  // Listen for the bridge's "ready" announcement so the FIRST theme
  // message lands after the iframe has the listener wired.
  useEffect(() => {
    if (!hubUrl) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== hubUrl) return;
      const data = event.data as { type?: string } | null;
      if (data?.type !== 'storely:theme-bridge-ready') return;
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

  // Mint Clerk token + build URL. Re-runs when serverName changes,
  // since the destination changes.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setIframeUrl(null);

    (async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('No Clerk session token — please sign in again.');
        const url = buildJupyterIframeUrl({ hubUrl, clerkToken: token, serverName });
        if (!cancelled) setIframeUrl(url);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Auth bridge failed');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [hubUrl, serverName, getToken]);

  if (error) {
    return (
      <div className={styles.statePanel}>
        <h3 className={styles.stateTitle}>Couldn't reach Jupyter</h3>
        <p className={styles.stateDesc}>{error}</p>
      </div>
    );
  }

  if (loading || !iframeUrl) {
    return (
      <div className={styles.statePanel}>
        <div className={styles.spinner} />
        <p className={styles.stateMessage}>Authenticating with Jupyter…</p>
      </div>
    );
  }

  return (
    <iframe
      ref={iframeRef}
      key={embedKey ?? iframeUrl}
      src={iframeUrl}
      title="JupyterLab"
      className={styles.iframe}
      onLoad={() => { bridgeReadyRef.current = false; }}
      // sandbox is intentionally NOT applied — JupyterLab needs full
      // capabilities (cookies, scripts, popups for completion docs,
      // form submission for save dialogs). The trust boundary is the
      // iframe's origin (our own JupyterHub) + its CSP frame-ancestors
      // restricting embedders to this app only.
      allow="clipboard-read; clipboard-write"
    />
  );
}
