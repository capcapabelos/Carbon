// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/jupyter/JupyterTab.tsx — PR-J3.2
//
// JupyterHub iframe bridge.
//
// The previous home-grown notebook editor is gone — we now embed the
// real JupyterHub deployed at NEXT_PUBLIC_JUPYTER_HOST. Auth flows from
// Clerk session → JWT → ?token= query param → ClerkAuthenticator on
// the Hub side validates against JWKS and provisions the kernel.
//
// Role gating mirrors the platform RBAC (PR5):
//   owner / admin / editor → spawn JupyterLab in iframe (full Hub UI)
//   viewer / guest         → read-only stub for now (real notebook
//                            viewer lands in PR-J3.4)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth, useOrganization, useUser } from '@clerk/nextjs';
import {
  buildJupyterIframeUrl,
  canSpawnJupyterKernel,
} from '@/lib/ml/jupyter/buildIframeUrl';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from './jupyter.module.css';


// ─────────────────────────────────────────────────────────────────
// Role normalisation
// ─────────────────────────────────────────────────────────────────


type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest';

function normaliseRole(raw: string | null | undefined): WorkspaceRole {
  const stripped = (raw ?? '').replace(/^org:/, '').toLowerCase();
  if (
    stripped === 'owner' ||
    stripped === 'admin' ||
    stripped === 'editor' ||
    stripped === 'viewer' ||
    stripped === 'guest'
  ) {
    return stripped;
  }
  // Clerk default org roles: admin | basic_member. Map basic_member →
  // editor since most platform roles default to editor-tier capability.
  return stripped === 'admin' ? 'admin' : 'editor';
}


// ─────────────────────────────────────────────────────────────────
// Component
// ─────────────────────────────────────────────────────────────────


interface JupyterTabProps {
  deepState?: Record<string, unknown>;
}


export default function JupyterTab({ deepState: _deepState }: JupyterTabProps) {
  const { user, isLoaded: userLoaded } = useUser();
  const { organization, membership, isLoaded: orgLoaded } = useOrganization();
  const { getToken } = useAuth();
  const { darkMode } = useDarkMode();

  const role = useMemo(
    () => normaliseRole(membership?.role),
    [membership?.role],
  );
  const canSpawn = canSpawnJupyterKernel(role);

  const hubUrl = process.env.NEXT_PUBLIC_JUPYTER_HOST?.trim()
    ? `https://${process.env.NEXT_PUBLIC_JUPYTER_HOST.trim()}`
    : '';

  const [iframeUrl, setIframeUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenLoading, setTokenLoading] = useState<boolean>(false);

  // ── Theme bridge: parent useDarkMode() → JupyterLab IThemeManager ──
  // The iframe's storely-jupyter-theme-bridge extension listens for
  // `{type:'storely:theme', dark}` and validates `event.origin` against
  // an allowlist. We post (a) once the bridge announces it's ready and
  // (b) every time `darkMode` flips. `targetOrigin` is the exact iframe
  // origin (NEVER `*`) so a hijacked subframe can't snoop the message.
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const bridgeReadyRef = useRef<boolean>(false);

  // Latest-darkMode ref, kept in sync below. The bridge-ready listener
  // is attached once and would otherwise close over a stale `darkMode`
  // if the user toggles between mount and ready arrival.
  const darkModeRef = useRef<boolean>(darkMode);
  useEffect(() => { darkModeRef.current = darkMode; }, [darkMode]);

  const sendThemeToIframe = (dark: boolean) => {
    const iframe = iframeRef.current;
    if (!iframe || !iframe.contentWindow || !hubUrl) return;
    iframe.contentWindow.postMessage(
      { type: 'storely:theme', dark },
      hubUrl,
    );
  };

  // Listen for the bridge's "ready" announcement so the FIRST theme
  // message lands after the iframe has the listener wired. The handler
  // reads `darkModeRef.current` (not the closure-captured value) so a
  // toggle between mount and ready still gets the current colour.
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

  // Reactive: every flip of the parent's darkMode posts again. No-op
  // until the bridge announced ready — guarded so we don't spam the
  // lab during its own bootstrap window (the post-ready listener above
  // is responsible for the very first send).
  useEffect(() => {
    if (!bridgeReadyRef.current) return;
    sendThemeToIframe(darkMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [darkMode]);

  // ── Fetch Clerk token + build iframe URL on mount ──
  useEffect(() => {
    if (!userLoaded || !orgLoaded) return;
    if (!canSpawn) return;             // viewer/guest path, no kernel
    if (!hubUrl) {
      setError('Jupyter is not configured for this deployment.');
      return;
    }

    let cancelled = false;
    setTokenLoading(true);
    setError(null);

    (async () => {
      try {
        const token = await getToken();
        if (!token) {
          throw new Error('No Clerk session token — please sign in again.');
        }
        const url = buildJupyterIframeUrl({ hubUrl, clerkToken: token });
        if (!cancelled) {
          setIframeUrl(url);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Auth bridge failed');
        }
      } finally {
        if (!cancelled) {
          setTokenLoading(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [userLoaded, orgLoaded, canSpawn, hubUrl, getToken, organization?.id]);

  // ── Loading: Clerk hydration ──
  if (!userLoaded || !orgLoaded) {
    return (
      <Shell>
        <Loading message="Loading workspace…" />
      </Shell>
    );
  }

  // ── No active org → nothing meaningful to show ──
  if (!organization || !user) {
    return (
      <Shell>
        <Empty
          title="No active workspace"
          desc="Select a workspace to access Jupyter."
        />
      </Shell>
    );
  }

  // ── Read-only roles: stub for now, real viewer in PR-J3.4 ──
  if (!canSpawn) {
    return (
      <Shell>
        <ReadOnlyStub role={role} />
      </Shell>
    );
  }

  // ── Error state (token fetch failed, hub not configured, etc.) ──
  if (error) {
    return (
      <Shell>
        <ErrorPanel
          message={error}
          onRetry={() => {
            // Force re-run of the effect
            setError(null);
            setIframeUrl(null);
            setTokenLoading(true);
            (async () => {
              try {
                const token = await getToken();
                if (!token) throw new Error('No Clerk session token');
                const url = buildJupyterIframeUrl({ hubUrl, clerkToken: token });
                setIframeUrl(url);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Auth bridge failed');
              } finally {
                setTokenLoading(false);
              }
            })();
          }}
        />
      </Shell>
    );
  }

  // ── Loading the iframe URL ──
  if (tokenLoading || !iframeUrl) {
    return (
      <Shell>
        <Loading message="Authenticating with Jupyter…" />
      </Shell>
    );
  }

  // ── Happy path: full JupyterLab embedded ──
  return (
    <Shell>
      <iframe
        ref={iframeRef}
        key={iframeUrl}
        src={iframeUrl}
        title="JupyterLab"
        className={styles.iframe}
        // Reset bridge-ready when the iframe URL changes (e.g. after
        // an Auth retry) — the new lab instance will re-announce.
        onLoad={() => { bridgeReadyRef.current = false; }}
        // sandbox is intentionally NOT applied — JupyterLab needs full
        // capabilities (cookies, scripts, popups for completion docs,
        // form submission for save dialogs). The trust boundary is the
        // iframe's origin (our own JupyterHub) + its CSP frame-ancestors
        // restricting embedders to this app only.
        allow="clipboard-read; clipboard-write"
      />
    </Shell>
  );
}


// ─────────────────────────────────────────────────────────────────
// Sub-components — kept local; small and JupyterTab-specific
// ─────────────────────────────────────────────────────────────────


function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.container}>
      <div className={styles.topNav}>
        <span className={styles.topNavIcon}>
          <img src="/logos/jupyter.svg" alt="" width={20} height={20} />
        </span>
        <span className={styles.topNavTitle}>Jupyter</span>
      </div>
      <div className={styles.body}>{children}</div>
    </div>
  );
}


function Loading({ message }: { message: string }) {
  return (
    <div className={styles.statePanel}>
      <div className={styles.spinner} />
      <p className={styles.stateMessage}>{message}</p>
    </div>
  );
}


function Empty({ title, desc }: { title: string; desc: string }) {
  return (
    <div className={styles.statePanel}>
      <h3 className={styles.stateTitle}>{title}</h3>
      <p className={styles.stateDesc}>{desc}</p>
    </div>
  );
}


function ErrorPanel({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className={styles.statePanel}>
      <h3 className={styles.stateTitle}>Couldn't reach Jupyter</h3>
      <p className={styles.stateDesc}>{message}</p>
      <button className={styles.stateAction} type="button" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}


function ReadOnlyStub({ role }: { role: WorkspaceRole }) {
  return (
    <div className={styles.statePanel}>
      <img src="/logos/jupyter.svg" alt="" width={48} height={48} className={styles.stateIcon} />
      <h3 className={styles.stateTitle}>Read-only access</h3>
      <p className={styles.stateDesc}>
        Your role <code className={styles.roleCode}>{role}</code> doesn't have
        Jupyter execution privileges. Notebooks created by your team will be
        viewable here once the read-only viewer ships.
      </p>
      <p className={styles.stateDescSubtle}>
        Ask a workspace admin to upgrade your role to <code className={styles.roleCode}>editor</code> or
        higher to run notebooks.
      </p>
    </div>
  );
}
