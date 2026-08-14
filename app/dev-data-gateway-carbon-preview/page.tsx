'use client';
// RUTA DESECHABLE de QA visual — no forma parte de la app, bórrala al
// terminar. Monta la fase 1 de la migración de Data Gateway a Carbon
// (ConnectionOverview / SourcesList / NewSourceSelector) con datos de
// muestra — sin Clerk ni credenciales reales detrás, así que las fuentes
// "conectadas" son inventadas mientras que el catálogo de integraciones
// (logos, nombres, protocolo) sale del registro real, que es estático.
import { useState } from 'react';
import dynamic from 'next/dynamic';
import { useDarkMode } from '@/context/DarkModeContext';
import { IntegrationRegistry, type IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import ConnectionOverview, { type ConnectedSource } from '@/components/sources-carbon/ConnectionOverview';
import SourcesList from '@/components/sources-carbon/SourcesList';
import NewSourceSelector from '@/components/sources-carbon/NewSourceSelector';
// ⛔ ESTE IMPORT TUMBABA EL BUILD DE PRODUCCIÓN — y sólo allí.
//
// Al prerenderizar esta página, Vercel moría con `ReferenceError: Security is not
// defined` (`ConnectionDetailsStep.tsx`, que cuelga del wizard, importa ese icono de
// `@carbon/icons-react`). Tres deploys seguidos en Error por esto, y **el mensaje no
// nombra esta página como culpable en ningún sitio salvo el log de build de Vercel**.
//
// ⚠️ Lo desconcertante, y por eso queda escrito: el icono **existe** en la versión
// instalada (11.85.0, fijada en el lock), el fichero desplegado es idéntico al local, y
// `npm run build` en local **pasa**. Así que la causa está en el bundle del servidor de
// Vercel, no en el código — no está cerrada.
//
// ⇒ Se carga en cliente para que **no se prerenderice**. Es la vía equivalente a
// `export const dynamic = 'force-dynamic'`, que aquí no vale: Next prohíbe exportar la
// configuración de segmento desde un fichero `'use client'`. Para una ruta de QA visual
// no se pierde nada: el wizard se sigue viendo igual al abrirla.
const SourceSetupWizard = dynamic(
  () => import('@/components/sources-carbon/newsource/SourceSetupWizard'),
  { ssr: false },
);
import SourceDetailView from '@/components/sources-carbon/explore/SourceDetailView';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import { Button } from '@carbon/react';
import { Add } from '@carbon/icons-react';

function mockSource(integrationId: string, name: string, syncCount: number, connectionType: string): ConnectedSource | null {
  const integration = IntegrationRegistry.getAll().find((i) => i.id === integrationId);
  if (!integration) return null;
  return {
    id: `${integrationId}-mock`,
    integrationId,
    name,
    logo: integration.logo,
    type: integration.name,
    syncCount,
    connectionType,
    lastEdited: '2 days ago',
    lastViewed: '5 hours ago',
    credentialId: `${integrationId}-cred`,
  };
}

const MOCK_SOURCES: ConnectedSource[] = [
  mockSource('postgresql', 'Data Gateway — PostgreSQL', 4, 'Polling Worker'),
  mockSource('s3', 'Data Gateway — S3', 12, 'Polling Worker'),
  mockSource('hubspot', 'Data Gateway — HubSpot', 0, 'Webhook Worker'),
  mockSource('snowflake', 'Data Gateway — Snowflake', 2, 'Polling Worker'),
].filter((s): s is ConnectedSource => s !== null);

type View = 'overview' | 'sources' | 'new-source' | 'setup-source' | 'detail';

export default function DevDataGatewayCarbonPreview() {
  const { darkMode: dark, toggleDarkMode } = useDarkMode();
  const [view, setView] = useState<View>('overview');
  const [lastAction, setLastAction] = useState('');
  const [wizardIntegration, setWizardIntegration] = useState<IntegrationDefinition | null>(null);
  const [detailSource, setDetailSource] = useState<ConnectedSource | null>(null);

  const openDetail = (s: ConnectedSource) => { setDetailSource(s); setView('detail'); };
  const detailIntegration = detailSource ? IntegrationRegistry.getAll().find((i) => i.id === detailSource.integrationId) ?? null : null;

  return (
    <div style={{ height: '100vh', overflow: 'auto', background: 'var(--cds-background)', color: 'var(--cds-text-primary)', display: 'flex', flexDirection: 'column' }}>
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

      <div style={{
        position: 'fixed', bottom: 16, left: 16, zIndex: 999, display: 'flex', gap: 8,
        fontFamily: 'var(--font-ibm-plex-sans)', fontSize: 12, color: 'var(--cds-text-secondary)',
      }}>
        <span>view: <strong>{view}</strong></span>
        {lastAction && <span>· last action: <strong>{lastAction}</strong></span>}
      </div>

      {/* AppTopBar (Carbon) — mismo uso que IntegracionesClient real */}
      <AppTopBar
        icon="database"
        iconColor="#2D8659"
        shadedIcon
        content={
          view === 'overview' || view === 'sources' ? (
            <nav style={{ display: 'flex', gap: 4 }}>
              {(['overview', 'sources'] as View[]).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  style={{
                    height: 32, padding: '0 12px', fontSize: 13, fontWeight: 500, fontFamily: 'inherit', cursor: 'pointer',
                    border: 'none', background: 'transparent',
                    color: view === v ? 'var(--cds-text-primary)' : 'var(--cds-text-secondary)',
                    borderBottom: view === v ? '2px solid var(--cds-border-interactive)' : '2px solid transparent',
                  }}
                >
                  {v === 'overview' ? 'Ingestion Pipeline' : 'Sources'}
                </button>
              ))}
            </nav>
          ) : (
            <span style={{ fontSize: 13, color: 'var(--cds-text-secondary)' }}>
              Ingestion Pipeline <span style={{ margin: '0 6px' }}>›</span>
              <span style={{ color: 'var(--cds-text-primary)', fontWeight: 600 }}>{view}</span>
            </span>
          )
        }
        right={
          (view === 'overview' || view === 'sources') ? (
            <Button kind="primary" size="sm" renderIcon={Add} onClick={() => setView('new-source')}>New source</Button>
          ) : (view === 'new-source' || view === 'setup-source') ? (
            <Button kind="ghost" size="sm" onClick={() => setView('overview')}>Cancelar</Button>
          ) : undefined
        }
      />

      {view === 'overview' && (
        <ConnectionOverview
          recentSources={MOCK_SOURCES}
          onNewSource={() => setView('new-source')}
          onSelectSource={(s) => openDetail(s)}
          onUploadStatic={() => setLastAction('upload static')}
          onGenerateTestData={() => setLastAction('generate test data')}
        />
      )}

      {view === 'sources' && (
        <SourcesList
          sources={MOCK_SOURCES}
          onNewSource={() => setView('new-source')}
          onSelectSource={(s) => openDetail(s)}
          onEditSource={(s) => openDetail(s)}
          onMoveToTrash={async (s) => { setLastAction(`trashed ${s.name}`); }}
          onToggleFavorite={(id) => setLastAction(`toggle favorite ${id}`)}
        />
      )}

      {view === 'detail' && detailSource && detailIntegration && (
        <SourceDetailView
          integration={detailIntegration}
          sourceConfig={{
            integrationId: detailIntegration.id,
            sourceName: detailSource.name,
            credentials: { host: 'localhost', port: 5432, database: 'demo', user: 'demo' },
          }}
          userId="preview-user"
          existingCredentialId={detailSource.credentialId ?? null}
          onBack={() => setView('sources')}
        />
      )}

      {view === 'new-source' && (
        <NewSourceSelector
          onBack={() => setView('overview')}
          onSelectSource={(i: IntegrationDefinition) => { setWizardIntegration(i); setView('setup-source'); }}
        />
      )}

      {view === 'setup-source' && wizardIntegration && (
        <SourceSetupWizard
          integration={wizardIntegration}
          userId="preview-user"
          onBack={() => setView('new-source')}
          onComplete={(config) => { setLastAction(`wizard complete: ${config.sourceName}`); setView('overview'); }}
        />
      )}

      <div style={{
        position: 'fixed', top: 16, left: 16, zIndex: 999, display: 'flex', gap: 8,
      }}>
        {(['overview', 'sources', 'new-source'] as View[]).map((v) => (
          <button
            key={v}
            onClick={() => setView(v)}
            style={{
              height: 28, padding: '0 12px', fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
              border: '1px solid var(--cds-border-subtle-01)',
              background: view === v ? 'var(--cds-layer-selected-01)' : 'var(--cds-layer-01)',
              color: 'var(--cds-text-primary)',
            }}
          >
            {v}
          </button>
        ))}
      </div>
    </div>
  );
}
