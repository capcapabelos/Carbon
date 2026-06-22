// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/IntegrationsTab.tsx — v2
// ═══════════════════════════════════════════════════════════════════
// Wraps IntegracionesClient with sessionStorage persistence.
// Saves activeView to session so user returns to same sub-view on refresh.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useRef } from 'react';
import IntegracionesClient from '@/app/(app)/[slug]/integraciones/IntegracionesClient';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';

const IT_SESSION_KEY = 'integrations_tab_nav';

interface IntNavState {
  activeView: string;
  integrationId: string | null;
  credentialId: string | null;
  /** Deep-link only: land SourceDetailView on this tab (e.g. 'edit-syncs'). */
  detailTab?: string | null;
  /** Deep-link only: auto-focus this sync (its project_files id) in Edit syncs. */
  focusSyncId?: string | null;
  /** Deep-link only: open this table export's detail view (its project_files id). */
  openExportFileId?: string | null;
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
export function prepareIntegrationsDeepLink(state: { activeView: string; integrationId?: string | null; credentialId?: string | null; detailTab?: string | null; focusSyncId?: string | null; openExportFileId?: string | null }) {
  saveIntNav({
    activeView: state.activeView,
    integrationId: state.integrationId ?? null,
    credentialId: state.credentialId ?? null,
    detailTab: state.detailTab ?? null,
    focusSyncId: state.focusSyncId ?? null,
    openExportFileId: state.openExportFileId ?? null,
  });
}

export default function IntegrationsTab() {
  const saved = useRef(restoreIntNav());
  const { navigateTo, currentView } = useWorkspace();

  // "Subir datos estáticos" overview card. Mirrors the Training Studio
  // "Create a pipeline" hand-off — minus the model: jump to Pipeline Builder
  // and pop its create flow (the uniform `create` deepState contract that
  // +New uses). No origin project/folder, so the create view falls back to
  // the favorite location. `uploadStatic` rides along so the freshly-created
  // pipeline opens its empty canvas with the Upload-files modal on top.
  const handleUploadStatic = useCallback(() => {
    navigateTo({
      type: 'pipelines',
      label: 'Pipeline Builder',
      deepState: { create: 'pipeline', uploadStatic: true },
    });
  }, [navigateTo]);

  // "Generar datos de prueba" overview card. Same hand-off as upload-static —
  // create a pipeline — but `enterDataManually` rides along so the fresh canvas
  // opens the Enter-data-manually table editor instead of the upload modal.
  const handleGenerateTestData = useCallback(() => {
    navigateTo({
      type: 'pipelines',
      label: 'Pipeline Builder',
      deepState: { create: 'pipeline', enterDataManually: true },
    });
  }, [navigateTo]);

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

  // A recent / deep-link can carry the export deep-link directly in nav.deepState
  // (e.g. clicking a table_export recent) — land on the export detail rather than
  // the persisted session state.
  const dsLink = (currentView as any)?.deepState;
  const initial = isOAuthReturn.current
    ? null
    : (dsLink?.openExportFileId
        ? {
            activeView: dsLink.activeView || 'source-detail',
            integrationId: dsLink.integrationId ?? null,
            credentialId: dsLink.credentialId ?? null,
            detailTab: dsLink.detailTab ?? null,
            focusSyncId: dsLink.focusSyncId ?? null,
            openExportFileId: dsLink.openExportFileId,
          }
        : saved.current);

  return (
    <div style={{ height: '100%', overflow: 'auto' }}>
      <IntegracionesClient
        initialView={initial?.activeView}
        initialIntegrationId={initial?.integrationId}
        initialCredentialId={initial?.credentialId}
        initialDetailTab={initial?.detailTab}
        initialFocusSyncId={initial?.focusSyncId}
        initialOpenExportFileId={initial?.openExportFileId}
        onViewChange={handleViewChange}
        onUploadStatic={handleUploadStatic}
        onGenerateTestData={handleGenerateTestData}
      />
    </div>
  );
}
