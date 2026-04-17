// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/IntegrationsTab.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Wraps IntegracionesClient with sessionStorage persistence.
// Saves activeView to session so user returns to same sub-view on refresh.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useRef } from 'react';
import IntegracionesClient from '@/app/(app)/[slug]/integraciones/IntegracionesClient';

const IT_SESSION_KEY = 'integrations_tab_nav';

interface IntNavState {
  activeView: string;
  integrationId: string | null;
  credentialId: string | null;
}

function saveIntNav(state: IntNavState) {
  try { sessionStorage.setItem(IT_SESSION_KEY, JSON.stringify(state)); } catch {}
}

function restoreIntNav(): IntNavState | null {
  try {
    const raw = sessionStorage.getItem(IT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.activeView === 'string') return parsed;
  } catch {}
  return null;
}

/** Public deep-link helper: writes the IntegrationsTab session state so that
 *  the next time the tab mounts it lands directly on the requested view.
 *  Callers should call this BEFORE navigating to type:'integrations'. */
export function prepareIntegrationsDeepLink(state: { activeView: string; integrationId?: string | null; credentialId?: string | null }) {
  saveIntNav({
    activeView: state.activeView,
    integrationId: state.integrationId ?? null,
    credentialId: state.credentialId ?? null,
  });
}

export default function IntegrationsTab() {
  const saved = useRef(restoreIntNav());

  // If returning from OAuth callback, skip session restore —
  // let IntegracionesClient handle the callback directly
  const isOAuthReturn = useRef(false);
  if (typeof window !== 'undefined' && !isOAuthReturn.current) {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('oauth_callback')) isOAuthReturn.current = true;
    } catch {}
  }

  const handleViewChange = useCallback((view: string, integrationId?: string | null, credentialId?: string | null) => {
    saveIntNav({ activeView: view, integrationId: integrationId || null, credentialId: credentialId || null });
  }, []);

  const initial = isOAuthReturn.current ? null : saved.current;

  return (
    <div style={{ height: '100%', overflow: 'auto' }}>
      <IntegracionesClient
        initialView={initial?.activeView}
        initialIntegrationId={initial?.integrationId}
        initialCredentialId={initial?.credentialId}
        onViewChange={handleViewChange}
      />
    </div>
  );
}
