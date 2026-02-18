// app/dashboard/integraciones/IntegracionesClient.tsx
/**
 * IntegracionesClient — v5.2 "Foundry"
 * CHANGE: Clicking existing source navigates to SourceDetailView
 *         instead of showing toast. Added previousViewRef for proper back nav.
 */

'use client';

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useSearchParams, useRouter } from 'next/navigation';
import Image from 'next/image';
import styles from './integrations.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser, useAuth } from '@clerk/nextjs';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';

// ── Registry ──
import {
  IntegrationRegistry,
  IntegrationDefinition,
} from './lib/registry';

// ── Subcomponents ──
import ConnectionOverview from '@/components/sources/ConnectionOverview';
import type { ConnectedSource } from '@/components/sources/ConnectionOverview';
import SourcesList from '@/components/sources/SourcesList';
import NewSourceSelector from '@/components/sources/NewSourceSelector';
import { PlusIcon, DatabaseIcon } from '@/components/sources/Icons';
import SourceSetupWizard from '@/components/sources/newsource/SourceSetupWizard';
import type { SourceConfig } from '@/components/sources/newsource/SourceSetupWizard';
import SourceDetailView from '@/components/sources/explore/SourceDetailView';

// ============================================================================
// TYPES
// ============================================================================

type ActiveView = 'overview' | 'sources' | 'new-source' | 'setup-source' | 'source-detail';

// ============================================================================
// NAV TABS
// ============================================================================

const MAIN_TABS: { id: ActiveView; label: string }[] = [
  { id: 'overview', label: 'Data Connection' },
  { id: 'sources', label: 'Sources' },
];

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function IntegracionesClient() {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const { isSignedIn } = useAuth();
  const userId = user?.id;
  const searchParams = useSearchParams();
  const router = useRouter();

  // ── Navigation ──
  const [activeView, setActiveView] = useState<ActiveView>('overview');
  const [selectedIntegration, setSelectedIntegration] = useState<IntegrationDefinition | null>(null);
  const [sourceConfig, setSourceConfig] = useState<SourceConfig | null>(null);
  const [oauthConnected, setOauthConnected] = useState(false);
  const [resumeWizardStep, setResumeWizardStep] = useState<string | undefined>(undefined);
  const [subView, setSubView] = useState<{ label: string; logo?: string } | null>(null);

  // Track where user came from before entering source-detail
  const previousViewRef = useRef<ActiveView>('overview');
  // credentialId for existing sources (not from wizard)
  const [existingCredentialId, setExistingCredentialId] = useState<string | null>(null);

  // ── Status data ──
  const statusData = useIntegrationStatus(userId);

  // ============================================================================
  // BUILD CONNECTED SOURCES LIST
  // ============================================================================

  const statusMap = useMemo(() => ({
    gmail: statusData.gmail,
    shopify: statusData.shopify,
    meta: statusData.meta,
    notion: statusData.notion,
    drive: statusData.drive,
    microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    slack: statusData.slack,
    box: statusData.box,
    oracle: statusData.oracle,
    mysql: statusData.mysql,
    postgresql: statusData.postgresql,
    supabase: statusData.supabase,
    dynamodb: statusData.dynamodb,
    sqlserver: statusData.sqlserver,
    cloudflare: statusData.cloudflare,
    hubspot: statusData.hubspot,
    figma: statusData.figma,
  }), [statusData]);

  const connectedSources: ConnectedSource[] = useMemo(() => {
    const sources: ConnectedSource[] = [];

    IntegrationRegistry.getAll().forEach(integration => {
      const status = statusMap[integration.id as keyof typeof statusMap];
      if (status?.connected === 'connected') {
        const connectionTypeMap: Record<string, string> = {
          webhook: 'Webhook Worker',
          polling: 'Polling Worker',
          hybrid: 'Hybrid Worker',
        };

        const protocolMap: Record<string, string> = {
          oracle: 'Oracle (JDBC)',
          mysql: 'MySQL (JDBC)',
          postgresql: 'PostgreSQL (JDBC)',
          supabase: 'Supabase (REST)',
          sqlserver: 'SQL Server (JDBC)',
          dynamodb: 'DynamoDB (AWS SDK)',
          gmail: 'Gmail (OAuth)',
          slack: 'Slack (OAuth)',
          drive: 'Google Drive (OAuth)',
          notion: 'Notion (OAuth)',
          microsoft: 'Microsoft 365 (OAuth)',
          calendar: 'Google Calendar (OAuth)',
          meta: 'Meta (OAuth)',
          shopify: 'Shopify (OAuth)',
          box: 'Box (OAuth)',
          cloudflare: 'Cloudflare (API)',
          hubspot: 'HubSpot (API)',
          figma: 'Figma (API)',
        };

        sources.push({
          id: `${integration.id}-${status.credentialId || 'default'}`,
          integrationId: integration.id,
          name: `Data Connection — ${integration.name}`,
          logo: integration.logo,
          type: protocolMap[integration.id] || integration.name,
          syncCount: integration.type === 'webhook' ? 1 : 0,
          connectionType: connectionTypeMap[integration.type] || 'Worker',
          credentialId: status.credentialId,
          isFavorite: false,
        });
      }
    });

    return sources;
  }, [statusMap]);

  // ============================================================================
  // OAUTH CALLBACK DETECTION
  // ============================================================================

  const oauthProcessedRef = useRef(false);

  useEffect(() => {
    if (oauthProcessedRef.current) return;

    const oauthCallback = searchParams.get('oauth_callback');
    const status = searchParams.get('status');
    if (!oauthCallback) return;

    oauthProcessedRef.current = true;

    const url = new URL(window.location.href);
    url.searchParams.delete('oauth_callback');
    url.searchParams.delete('status');
    url.searchParams.delete('service');
    url.searchParams.delete('message');
    url.searchParams.delete('error');
    router.replace(url.pathname, { scroll: false });

    if (status === 'success') {
      try {
        const saved = sessionStorage.getItem('sourceWizardState');
        if (saved) {
          const state = JSON.parse(saved);
          const integration = IntegrationRegistry.getAll().find(i => i.id === state.integrationId);
          if (integration) {
            setSelectedIntegration(integration);
            setOauthConnected(true);
            setResumeWizardStep('connection');
            setActiveView('setup-source');

            setTimeout(() => {
              toast.success(`${integration.name} conectado`, {
                description: 'Conexión OAuth establecida. Continúa la configuración.',
                duration: 4000,
              });
            }, 400);
            return;
          }
        }
      } catch {}

      const name = oauthCallback.charAt(0).toUpperCase() + oauthCallback.slice(1);
      toast.success(`${name} conectado`, { duration: 4000 });
    } else {
      const name = oauthCallback.charAt(0).toUpperCase() + oauthCallback.slice(1);
      toast.error(`Error de conexión con ${name}`, {
        description: searchParams.get('error') || 'Error al conectar',
        duration: 8000,
      });

      try {
        const saved = sessionStorage.getItem('sourceWizardState');
        if (saved) {
          const state = JSON.parse(saved);
          const integration = IntegrationRegistry.getAll().find(i => i.id === state.integrationId);
          if (integration) {
            setSelectedIntegration(integration);
            setResumeWizardStep('connection');
            setActiveView('setup-source');
          }
        }
      } catch {}
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const legacyProcessedRef = useRef(false);

  useEffect(() => {
    if (!userId || legacyProcessedRef.current) return;

    const status = searchParams.get('status');
    const message = searchParams.get('message') || '';
    const tab = searchParams.get('tab');

    if (!tab || tab !== 'connections' || !status) return;

    legacyProcessedRef.current = true;

    const cleanUrl = () => {
      const url = new URL(window.location.href);
      ['status', 'service', 'message', 'error', 'tab'].forEach(p => url.searchParams.delete(p));
      router.replace(url.pathname, { scroll: false });
    };

    if (status === 'error' && message) {
      toast.error('Error de conexión', { description: decodeURIComponent(message), duration: 8000 });
      cleanUrl();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, searchParams]);

  // ============================================================================
  // HANDLERS
  // ============================================================================

  const handleNewSource = useCallback(() => {
    setActiveView('new-source');
  }, []);

  const handleBackFromSelector = useCallback(() => {
    setActiveView('overview');
  }, []);

  const handleSelectSourceType = useCallback((integration: IntegrationDefinition) => {
    setSelectedIntegration(integration);
    setActiveView('setup-source');
  }, []);

  const handleBackFromSetup = useCallback(() => {
    setActiveView('new-source');
    setSelectedIntegration(null);
    setOauthConnected(false);
    setResumeWizardStep(undefined);
  }, []);

  const handleSetupComplete = useCallback((config: SourceConfig) => {
    setSourceConfig(config);
    setOauthConnected(false);
    setResumeWizardStep(undefined);
    setExistingCredentialId(null);
    const integration = IntegrationRegistry.getAll().find(i => i.id === config.integrationId);
    if (integration) {
      setSelectedIntegration(integration);
    }
    previousViewRef.current = 'overview';
    setActiveView('source-detail');
  }, []);

  const handleBackFromDetail = useCallback(() => {
    setActiveView(previousViewRef.current || 'overview');
    setSelectedIntegration(null);
    setSourceConfig(null);
    setExistingCredentialId(null);
    setSubView(null);
    statusData.refetch();
  }, [statusData]);

  /** Navigate to SourceDetailView for an existing connected source */
  const handleSelectExistingSource = useCallback((source: ConnectedSource) => {
    const integration = IntegrationRegistry.getAll().find(i => i.id === source.integrationId);
    if (!integration) {
      toast.error('Integration not found', { description: source.integrationId });
      return;
    }

    const config: SourceConfig = {
      integrationId: source.integrationId,
      sourceName: source.name,
      credentials: {},
      outputFolder: null,
    };

    previousViewRef.current = activeView;
    setSelectedIntegration(integration);
    setSourceConfig(config);
    setExistingCredentialId(source.credentialId || null);
    setActiveView('source-detail');
  }, [activeView]);

  const handleDisconnect = useCallback(async (source: ConnectedSource) => {
    if (!userId) return;
    try {
      const response = await fetch(`/api/integrations/${source.integrationId}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Error al desconectar');
      }
      toast.success(`${source.name} — Desconectado`, {
        description: 'Los datos sincronizados serán eliminados.',
      });
      statusData.refetch();
    } catch (error: any) {
      toast.error('Error', { description: error.message });
    }
  }, [userId, statusData]);

  const handleNavBack = useCallback(() => {
    if (subView) {
      setSubView(null);
    } else if (activeView === 'new-source') {
      handleBackFromSelector();
    } else if (activeView === 'setup-source') {
      handleBackFromSetup();
    } else if (activeView === 'source-detail') {
      handleBackFromDetail();
    }
  }, [subView, activeView, handleBackFromSelector, handleBackFromSetup, handleBackFromDetail]);

  // ============================================================================
  // LOADING / AUTH STATES
  // ============================================================================

  if (!isLoaded || (isSignedIn && !userId)) {
    return (
      <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}>
          <div className={styles.spinner} />
          <p>Cargando…</p>
        </div>
      </div>
    );
  }

  if (!userId) {
    return (
      <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}>
          <p className={styles.loginPrompt}>Inicia sesión para gestionar tus conexiones</p>
        </div>
      </div>
    );
  }

  // ============================================================================
  // RENDER
  // ============================================================================

  const navSegments: { label: string; logo?: string; onClick?: () => void }[] = [];

  if (activeView === 'overview' || activeView === 'sources') {
    navSegments.push({ label: 'Data Connection' });
  } else if (activeView === 'new-source') {
    navSegments.push({ label: 'Data Connection', onClick: () => setActiveView('overview') });
    navSegments.push({ label: 'New Source' });
  } else if (activeView === 'setup-source' && selectedIntegration) {
    navSegments.push({ label: 'Data Connection', onClick: () => setActiveView('overview') });
    navSegments.push({ label: 'New Source', onClick: handleBackFromSetup });
    navSegments.push({ label: selectedIntegration.name, logo: selectedIntegration.logo });
  } else if (activeView === 'source-detail' && selectedIntegration) {
    navSegments.push({ label: 'Data Connection', onClick: handleBackFromDetail });
    navSegments.push({
      label: sourceConfig?.sourceName || selectedIntegration.name,
      logo: selectedIntegration.logo,
      onClick: subView ? () => setSubView(null) : undefined,
    });
    if (subView) {
      navSegments.push({ label: subView.label, logo: subView.logo });
    }
  }

  return (
    <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>

      {/* ── PERSISTENT NAV BAR ── */}
      <div className={styles.topBar}>
        <div className={styles.topBarLeft}>
          {activeView !== 'overview' && activeView !== 'sources' && (
            <button
              className={styles.navBackBtn}
              onClick={handleNavBack}
              aria-label="Back"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                <path d="M10 3L5 8l5 5" />
              </svg>
            </button>
          )}

          {(activeView === 'overview' || activeView === 'sources') ? (
            <>
              <DatabaseIcon size={18} className={styles.topBarIcon} />
              <nav className={styles.navTabs}>
                {MAIN_TABS.map(tab => (
                  <button
                    key={tab.id}
                    className={`${styles.navTab} ${activeView === tab.id ? styles.navTabActive : ''}`}
                    onClick={() => setActiveView(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </nav>
            </>
          ) : (
            <nav className={styles.navBreadcrumb}>
              {navSegments.map((seg, i) => {
                const isLast = i === navSegments.length - 1;
                return (
                  <React.Fragment key={i}>
                    {i > 0 && <span className={styles.navBreadcrumbSep}>›</span>}
                    {seg.logo && (
                      <span className={styles.navBreadcrumbLogo}>
                        <Image src={seg.logo} alt="" width={16} height={16} style={{ objectFit: 'contain' }} />
                      </span>
                    )}
                    {isLast ? (
                      <span className={styles.navBreadcrumbCurrent}>{seg.label}</span>
                    ) : (
                      <button className={styles.navBreadcrumbLink} onClick={seg.onClick}>
                        {seg.label}
                      </button>
                    )}
                  </React.Fragment>
                );
              })}
            </nav>
          )}
        </div>

        <div className={styles.topBarRight}>
          {(activeView === 'overview' || activeView === 'sources') && (
            <button className={styles.newSourceBtn} onClick={handleNewSource}>
              <PlusIcon size={13} />
              New source
            </button>
          )}
          {(activeView === 'new-source' || activeView === 'setup-source') && (
            <button className={styles.navCancelBtn} onClick={() => setActiveView('overview')}>
              Cancelar
            </button>
          )}
        </div>
      </div>

      {/* ── CONTENT AREA ── */}
      <div className={styles.contentArea}>
        {activeView === 'overview' && (
          <ConnectionOverview
            recentSources={connectedSources}
            onNewSource={handleNewSource}
            onSelectSource={handleSelectExistingSource}
          />
        )}

        {activeView === 'sources' && (
          <SourcesList
            sources={connectedSources}
            onNewSource={handleNewSource}
            onSelectSource={handleSelectExistingSource}
            onDisconnect={handleDisconnect}
          />
        )}

        {activeView === 'new-source' && (
          <NewSourceSelector
            onBack={handleBackFromSelector}
            onSelectSource={handleSelectSourceType}
            hideHeader
          />
        )}

        {activeView === 'setup-source' && selectedIntegration && (
          <SourceSetupWizard
            integration={selectedIntegration}
            onBack={handleBackFromSetup}
            onComplete={handleSetupComplete}
            userId={userId}
            oauthConnected={oauthConnected}
            resumeStep={resumeWizardStep}
            hideHeader
          />
        )}

        {activeView === 'source-detail' && selectedIntegration && sourceConfig && userId && (
          <SourceDetailView
            integration={selectedIntegration}
            sourceConfig={sourceConfig}
            userId={userId}
            existingCredentialId={existingCredentialId}
            onBack={handleBackFromDetail}
            onSyncComplete={() => statusData.refetch()}
            hideHeader
            onSubViewChange={setSubView}
            subView={subView}
          />
        )}
      </div>
    </div>
  );
}