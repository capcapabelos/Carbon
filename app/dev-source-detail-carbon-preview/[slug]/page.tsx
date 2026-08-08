'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al
// terminar. Vive bajo [slug] únicamente para que useWorkspaceSlug() resuelva
// (SourceDetailView la requiere) y envuelve un WorkspaceContext mock mínimo
// (sólo navigateTo/trackRecent importan para este componente) para que
// useWorkspace() no explote fuera de WorkspaceShell real.
import { useState } from 'react';
import { useDarkMode } from '@/context/DarkModeContext';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { WorkspaceContext } from '@/components/workspace/WorkspaceShell';
import SourceDetailView from '@/components/sources-carbon/explore/SourceDetailView';

const MOCK_WORKSPACE_CTX = {
  currentView: {},
  navigateTo: () => {},
  trackRecent: () => {},
  recents: [],
  openObject: () => {},
  openExplorer: () => {},
  openGraph: () => {},
  openWorkflows: () => {},
  openIntegrations: () => {},
  openFiles: () => {},
  openModel: () => {},
  openTwin: () => {},
  openStudio: () => {},
  openDashboards: () => {},
  openPages: () => {},
  openDatasets: () => {},
  openOrganization: () => {},
  openJupyter: () => {},
  openPipelines: () => {},
  openMap: () => {},
  openObjectExplorer: () => {},
  openVSCode: () => {},
  openGlobalSearch: () => {},
  appDefinitions: [],
  favorites: [],
  toggleFavorite: () => {},
  openApp: () => {},
  openApplicationsModal: () => {},
  activePanel: null,
  setActivePanel: () => {},
  togglePanel: () => {},
  railExpanded: false,
  setRailExpanded: () => {},
  tabs: [],
  activeTabId: '',
  setActiveTab: () => {},
  openTab: () => {},
  closeTab: () => {},
  closeOtherTabs: () => {},
  closeAllTabs: () => {},
  pinTab: () => {},
  unpinTab: () => {},
  updateTab: () => {},
} as any;

const SOURCES = [
  { integrationId: 'postgresql', name: 'Data Gateway — PostgreSQL' },
  { integrationId: 's3', name: 'Data Gateway — S3' },
  { integrationId: 'hubspot', name: 'Data Gateway — HubSpot' },
];

export default function DevSourceDetailCarbonPreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();
  const [selected, setSelected] = useState(SOURCES[0]);

  const integration = IntegrationRegistry.getAll().find((i) => i.id === selected.integrationId)!;

  return (
    <WorkspaceContext.Provider value={MOCK_WORKSPACE_CTX}>
      <div style={{ height: '100vh', overflow: 'hidden', background: 'var(--cds-background)', color: 'var(--cds-text-primary)' }}>
        <button
          onClick={toggleDarkMode}
          style={{
            position: 'fixed', bottom: 16, right: 16, zIndex: 999, height: 32, padding: '0 16px',
            border: 0, background: 'var(--cds-button-primary)', color: 'var(--cds-text-on-color)',
            fontFamily: 'inherit', fontSize: 14, cursor: 'pointer',
          }}
        >
          {dark ? 'g100 → white' : 'white → g100'}
        </button>

        <div style={{ position: 'fixed', top: 16, left: 16, zIndex: 999, display: 'flex', gap: 8 }}>
          {SOURCES.map((s) => (
            <button
              key={s.integrationId}
              onClick={() => setSelected(s)}
              style={{
                height: 28, padding: '0 12px', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
                border: '1px solid var(--cds-border-subtle-01)',
                background: selected.integrationId === s.integrationId ? 'var(--cds-layer-selected-01)' : 'var(--cds-layer-01)',
                color: 'var(--cds-text-primary)',
              }}
            >
              {s.integrationId}
            </button>
          ))}
        </div>

        <SourceDetailView
          integration={integration}
          sourceConfig={{
            integrationId: integration.id,
            sourceName: selected.name,
            credentials: { host: 'localhost', port: 5432, database: 'demo', user: 'demo' },
          }}
          userId="preview-user"
          existingCredentialId={`${integration.id}-cred`}
          onBack={() => {}}
        />
      </div>
    </WorkspaceContext.Provider>
  );
}
