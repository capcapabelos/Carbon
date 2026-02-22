// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/IntegrationsTab.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Wraps IntegracionesClient with sessionStorage persistence.
// Saves activeView to session so user returns to same sub-view on refresh.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import IntegracionesClient from '@/app/dashboard/integraciones/IntegracionesClient';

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

export default function IntegrationsTab() {
  const saved = useRef(restoreIntNav());

  const handleViewChange = useCallback((view: string, integrationId?: string | null, credentialId?: string | null) => {
    saveIntNav({ activeView: view, integrationId: integrationId || null, credentialId: credentialId || null });
  }, []);

  return (
    <div style={{ height: '100%', overflow: 'auto' }}>
      <IntegracionesClient
        initialView={saved.current?.activeView}
        initialIntegrationId={saved.current?.integrationId}
        initialCredentialId={saved.current?.credentialId}
        onViewChange={handleViewChange}
      />
    </div>
  );
}