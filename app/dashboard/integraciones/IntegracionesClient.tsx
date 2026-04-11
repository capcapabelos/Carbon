// app/dashboard/integraciones/IntegracionesClient.tsx
/**
 * IntegracionesClient — v5.4
 *
 * v5.4 CHANGES:
 *   - Added excel, azure to statusMap and protocolMap
 *   - All v5.3 features preserved
 *
 * v5.3: Accepts initialView, initialIntegrationId, onViewChange props
 * v5.2: Clicking existing source navigates to SourceDetailView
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

import { IntegrationRegistry, IntegrationDefinition } from './lib/registry';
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

interface IntegracionesClientProps {
  initialView?: string;
  initialIntegrationId?: string | null;
  initialCredentialId?: string | null;
  onViewChange?: (view: string, integrationId?: string | null, credentialId?: string | null) => void;
}

const MAIN_TABS: { id: ActiveView; label: string }[] = [
  { id: 'overview', label: 'Data Connection' },
  { id: 'sources', label: 'Sources' },
];

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function IntegracionesClient({
  initialView,
  initialIntegrationId,
  initialCredentialId,
  onViewChange,
}: IntegracionesClientProps) {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const { isSignedIn } = useAuth();
  const userId = user?.id;
  const searchParams = useSearchParams();
  const router = useRouter();

  // ── Navigation ──
  const canRestoreDeep = initialView === 'source-detail' && initialIntegrationId && initialCredentialId;
  const safeInitialView = (initialView === 'overview' || initialView === 'sources') ? initialView as ActiveView
    : canRestoreDeep ? 'source-detail' as ActiveView : 'overview';

  const [activeView, setActiveView] = useState<ActiveView>(safeInitialView);
  const [selectedIntegration, setSelectedIntegration] = useState<IntegrationDefinition | null>(() => {
    if (initialIntegrationId) {
      return IntegrationRegistry.getAll().find(i => i.id === initialIntegrationId) || null;
    }
    return null;
  });
  const [sourceConfig, setSourceConfig] = useState<SourceConfig | null>(() => {
    if (canRestoreDeep && initialIntegrationId) {
      const integration = IntegrationRegistry.getAll().find(i => i.id === initialIntegrationId);
      if (integration) {
        return { integrationId: initialIntegrationId, sourceName: `Data Connection — ${integration.name}`, credentials: {} };
      }
    }
    return null;
  });
  const [oauthConnected, setOauthConnected] = useState(false);
  const [resumeWizardStep, setResumeWizardStep] = useState<string | undefined>(undefined);
  const [subView, setSubView] = useState<{ label: string; logo?: string } | null>(null);

  const previousViewRef = useRef<ActiveView>('overview');
  const [existingCredentialId, setExistingCredentialId] = useState<string | null>(
    canRestoreDeep ? (initialCredentialId || null) : null
  );

  // Initial tab for SourceDetailView. `null` means "let it pick its default".
  // Set by handleEditSource to deep-link straight to Connection settings.
  const [detailInitialTab, setDetailInitialTab] = useState<'overview' | 'connection' | 'edit-syncs' | 'explore' | 'builds' | null>(null);

  // ── Report view changes upstream ──
  useEffect(() => {
    onViewChange?.(activeView, selectedIntegration?.id || null, existingCredentialId);
  }, [activeView, selectedIntegration, existingCredentialId, onViewChange]);

  // ── Status data ──
  const statusData = useIntegrationStatus(userId);

  // ── Sync counts per credential ──
  // Fetched once via /api/projects?scope=sync_counts. Single round trip,
  // returns { [credentialId]: number }. Refetched on view changes that may
  // invalidate counts (returning from source-detail, after disconnect).
  const [syncCounts, setSyncCounts] = useState<Record<string, number>>({});

  const refetchSyncCounts = useCallback(async () => {
    if (!userId) return;
    try {
      const resp = await fetch(`/api/projects?scope=sync_counts&userId=${userId}`);
      if (resp.ok) {
        const data = await resp.json();
        setSyncCounts(data.counts || {});
      }
    } catch (err) {
      console.warn('[Integraciones] failed to fetch sync counts:', err);
    }
  }, [userId]);

  useEffect(() => { refetchSyncCounts(); }, [refetchSyncCounts]);

  // ============================================================================
  // CONNECTED SOURCES
  // ============================================================================

  const statusMap = useMemo(() => ({
    shopify: statusData.shopify, microsoft: statusData.microsoft,
    calendar: statusData.calendar,
    oracle: statusData.oracle, mysql: statusData.mysql, postgresql: statusData.postgresql,
    supabase: statusData.supabase, dynamodb: statusData.dynamodb, sqlserver: statusData.sqlserver,
    hubspot: statusData.hubspot,
    excel: statusData.excel, azure: statusData.azure,
  }), [statusData]);

  const connectedSources: ConnectedSource[] = useMemo(() => {
    const sources: ConnectedSource[] = [];
    IntegrationRegistry.getAll().forEach(integration => {
      const status = statusMap[integration.id as keyof typeof statusMap];
      if (status?.connected === 'connected') {
        const connectionTypeMap: Record<string, string> = { webhook: 'Webhook Worker', polling: 'Polling Worker', hybrid: 'Hybrid Worker' };
        const protocolMap: Record<string, string> = {
          oracle: 'Oracle (JDBC)', mysql: 'MySQL (JDBC)', postgresql: 'PostgreSQL (JDBC)',
          supabase: 'Supabase (REST)', sqlserver: 'SQL Server (JDBC)', dynamodb: 'DynamoDB (AWS SDK)',
          microsoft: 'Microsoft 365 (OAuth)', calendar: 'Google Calendar (OAuth)',
          shopify: 'Shopify (OAuth)', hubspot: 'HubSpot (API)',
          excel: 'Microsoft Excel (OAuth/API)', azure: 'Microsoft Azure (OAuth/API)',
        };
        const credId = status.credentialId;
        sources.push({
          id: `${integration.id}-${credId || 'default'}`,
          integrationId: integration.id,
          name: `Data Connection — ${integration.name}`,
          logo: integration.logo,
          type: protocolMap[integration.id] || integration.name,
          syncCount: credId ? (syncCounts[credId] || 0) : 0,
          connectionType: connectionTypeMap[integration.type] || 'Worker',
          credentialId: credId,
          isFavorite: false,
        });
      }
    });
    return sources;
  }, [statusMap, syncCounts]);

  // ============================================================================
  // OAUTH CALLBACK
  // ============================================================================

  const oauthProcessedRef = useRef(false);

  useEffect(() => {
    if (oauthProcessedRef.current) return;
    const oauthCallback = searchParams.get('oauth_callback');
    const status = searchParams.get('status');
    if (!oauthCallback) return;
    oauthProcessedRef.current = true;

    const url = new URL(window.location.href);
    url.searchParams.delete('oauth_callback'); url.searchParams.delete('status');
    url.searchParams.delete('service'); url.searchParams.delete('message'); url.searchParams.delete('error');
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
            setTimeout(() => { toast.success(`${integration.name} conectado`, { description: 'Conexión OAuth establecida.', duration: 4000 }); }, 400);
            return;
          }
        }
      } catch {}
      const name = oauthCallback.charAt(0).toUpperCase() + oauthCallback.slice(1);
      toast.success(`${name} conectado`, { duration: 4000 });
    } else {
      const name = oauthCallback.charAt(0).toUpperCase() + oauthCallback.slice(1);
      toast.error(`Error de conexión con ${name}`, { description: searchParams.get('error') || 'Error al conectar', duration: 8000 });
      try {
        const saved = sessionStorage.getItem('sourceWizardState');
        if (saved) {
          const state = JSON.parse(saved);
          const integration = IntegrationRegistry.getAll().find(i => i.id === state.integrationId);
          if (integration) { setSelectedIntegration(integration); setResumeWizardStep('connection'); setActiveView('setup-source'); }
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

  const handleNewSource = useCallback(() => { setActiveView('new-source'); }, []);
  const handleBackFromSelector = useCallback(() => { setActiveView('overview'); }, []);

  const handleSelectSourceType = useCallback((integration: IntegrationDefinition) => {
    setSelectedIntegration(integration); setActiveView('setup-source');
  }, []);

  const handleBackFromSetup = useCallback(() => {
    setActiveView('new-source'); setSelectedIntegration(null);
    setOauthConnected(false); setResumeWizardStep(undefined);
  }, []);

  const handleSetupComplete = useCallback((config: SourceConfig) => {
    setSourceConfig(config); setOauthConnected(false); setResumeWizardStep(undefined);
    setExistingCredentialId(null);
    const integration = IntegrationRegistry.getAll().find(i => i.id === config.integrationId);
    if (integration) setSelectedIntegration(integration);
    previousViewRef.current = 'overview';
    setActiveView('source-detail');
  }, []);

  const handleBackFromDetail = useCallback(() => {
    setActiveView(previousViewRef.current || 'overview');
    setSelectedIntegration(null); setSourceConfig(null);
    setExistingCredentialId(null); setSubView(null);
    statusData.refetch();
    refetchSyncCounts();
  }, [statusData, refetchSyncCounts]);

  const handleSelectExistingSource = useCallback((source: ConnectedSource) => {
    const integration = IntegrationRegistry.getAll().find(i => i.id === source.integrationId);
    if (!integration) { toast.error('Integration not found', { description: source.integrationId }); return; }
    const config: SourceConfig = { integrationId: source.integrationId, sourceName: source.name, credentials: {} };
    previousViewRef.current = activeView;
    setSelectedIntegration(integration); setSourceConfig(config);
    setExistingCredentialId(source.credentialId || null);
    setDetailInitialTab(null);
    setActiveView('source-detail');
  }, [activeView]);

  // Edit from the row menu — same navigation as a normal click but lands
  // directly on the Connection settings tab instead of Overview.
  const handleEditSource = useCallback((source: ConnectedSource) => {
    const integration = IntegrationRegistry.getAll().find(i => i.id === source.integrationId);
    if (!integration) { toast.error('Integration not found', { description: source.integrationId }); return; }
    const config: SourceConfig = { integrationId: source.integrationId, sourceName: source.name, credentials: {} };
    previousViewRef.current = activeView;
    setSelectedIntegration(integration); setSourceConfig(config);
    setExistingCredentialId(source.credentialId || null);
    setDetailInitialTab('connection');
    setActiveView('source-detail');
  }, [activeView]);

  const handleDisconnect = useCallback(async (source: ConnectedSource) => {
    if (!userId) return;
    try {
      const response = await fetch(`/api/integrations/${source.integrationId}/disconnect`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId }),
      });
      if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Error al desconectar'); }
      toast.success(`${source.name} — Desconectado`, { description: 'Los datos sincronizados serán eliminados.' });
      statusData.refetch();
      refetchSyncCounts();
    } catch (error: any) { toast.error('Error', { description: error.message }); }
  }, [userId, statusData, refetchSyncCounts]);

  const handleNavBack = useCallback(() => {
    if (subView) { setSubView(null); }
    else if (activeView === 'new-source') handleBackFromSelector();
    else if (activeView === 'setup-source') handleBackFromSetup();
    else if (activeView === 'source-detail') handleBackFromDetail();
  }, [subView, activeView, handleBackFromSelector, handleBackFromSetup, handleBackFromDetail]);

  // ============================================================================
  // LOADING / AUTH
  // ============================================================================

  if (!isLoaded || (isSignedIn && !userId)) {
    return (
      <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}><div className={styles.spinner} /><p>Cargando…</p></div>
      </div>
    );
  }

  if (!userId) {
    return (
      <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
        <div className={styles.loadingState}><p className={styles.loginPrompt}>Inicia sesión para gestionar tus conexiones</p></div>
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
    if (subView) navSegments.push({ label: subView.label, logo: subView.logo });
  }

  return (
    <div className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}>
      {/* ── NAV BAR ── */}
      <div className={styles.topBar}>
        <div className={styles.topBarLeft}>
          {activeView !== 'overview' && activeView !== 'sources' && (
            <button className={styles.navBackBtn} onClick={handleNavBack} aria-label="Back">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M10 3L5 8l5 5" /></svg>
            </button>
          )}
          {(activeView === 'overview' || activeView === 'sources') ? (
            <>
              <DatabaseIcon size={20} className={styles.topBarIcon} />
              <nav className={styles.navTabs}>
                {MAIN_TABS.map(tab => (
                  <button key={tab.id} className={`${styles.navTab} ${activeView === tab.id ? styles.navTabActive : ''}`} onClick={() => setActiveView(tab.id)}>{tab.label}</button>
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
                    {seg.logo && <span className={styles.navBreadcrumbLogo}><Image src={seg.logo} alt="" width={16} height={16} style={{ objectFit: 'contain' }} /></span>}
                    {isLast ? (
                      <span className={styles.navBreadcrumbCurrent}>{seg.label}</span>
                    ) : (
                      <button className={styles.navBreadcrumbLink} onClick={seg.onClick}>{seg.label}</button>
                    )}
                  </React.Fragment>
                );
              })}
            </nav>
          )}
        </div>
        <div className={styles.topBarRight}>
          {(activeView === 'overview' || activeView === 'sources') && (
            <button className={styles.newSourceBtn} onClick={handleNewSource}><PlusIcon size={13} />New source</button>
          )}
          {(activeView === 'new-source' || activeView === 'setup-source') && (
            <button className={styles.navCancelBtn} onClick={() => setActiveView('overview')}>Cancelar</button>
          )}
        </div>
      </div>

      {/* ── CONTENT ── */}
      <div className={styles.contentArea}>
        {activeView === 'overview' && <ConnectionOverview recentSources={connectedSources} onNewSource={handleNewSource} onSelectSource={handleSelectExistingSource} />}
        {activeView === 'sources' && <SourcesList sources={connectedSources} onNewSource={handleNewSource} onSelectSource={handleSelectExistingSource} onEditSource={handleEditSource} onDisconnect={handleDisconnect} />}
        {activeView === 'new-source' && <NewSourceSelector onBack={handleBackFromSelector} onSelectSource={handleSelectSourceType} hideHeader />}
        {activeView === 'setup-source' && selectedIntegration && (
          <SourceSetupWizard integration={selectedIntegration} onBack={handleBackFromSetup} onComplete={handleSetupComplete} userId={userId} oauthConnected={oauthConnected} resumeStep={resumeWizardStep} hideHeader />
        )}
        {activeView === 'source-detail' && selectedIntegration && sourceConfig && userId && (
          <SourceDetailView integration={selectedIntegration} sourceConfig={sourceConfig} userId={userId} existingCredentialId={existingCredentialId} initialTab={detailInitialTab ?? undefined} onBack={handleBackFromDetail} onSyncComplete={() => statusData.refetch()} hideHeader onSubViewChange={setSubView} subView={subView} onCredentialIdChange={(cid) => setExistingCredentialId(cid)} />
        )}
      </div>
    </div>
  );
}