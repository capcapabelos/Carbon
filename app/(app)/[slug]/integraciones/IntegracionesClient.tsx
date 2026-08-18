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
import topbarStyles from './topbar.module.css';
import { useDarkMode } from '@/context/DarkModeContext';
import { useUser, useAuth } from '@clerk/nextjs';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { Button, IconButton } from '@carbon/react';
import { Add, ArrowLeft, DataBase, Locked } from '@carbon/icons-react';
import { useSlidingTabIndicator } from '@/lib/hooks/useSlidingTabIndicator';

import { IntegrationRegistry, IntegrationDefinition } from './lib/registry';
import ConnectionOverview from '@/components/sources-carbon/ConnectionOverview';
import type { ConnectedSource } from '@/components/sources-carbon/ConnectionOverview';
import SourcesList from '@/components/sources-carbon/SourcesList';
import sourcesStyles from '@/components/sources-carbon/sources.module.css';
import NewSourceSelector, { getProtocolLabel } from '@/components/sources-carbon/NewSourceSelector';
import SourceSetupWizard from '@/components/sources-carbon/newsource/SourceSetupWizard';
import type { SourceConfig } from '@/components/sources-carbon/newsource/SourceSetupWizard';
import SourceDetailView from '@/components/sources-carbon/explore/SourceDetailView';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import PlatformSidebar, { PLATFORM_SIDEBAR_WIDTH, PLATFORM_SIDEBAR_WIDTH_COLLAPSED } from '@/components/platform-shell/PlatformSidebar';
import { usePersistedSidebarExpanded } from '@/components/platform-shell/usePersistedSidebarExpanded';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { platformNavHref } from '@/lib/workspace/openInWorkspaceShell';
import { buildWorkspacePath } from '@/lib/workspace/url';

// ============================================================================
// TYPES
// ============================================================================

type ActiveView = 'overview' | 'sources' | 'secrets' | 'new-source' | 'setup-source' | 'source-detail';

interface IntegracionesClientProps {
  initialView?: string;
  initialIntegrationId?: string | null;
  initialCredentialId?: string | null;
  /** Deep-link: land SourceDetailView on this tab (e.g. 'edit-syncs'). */
  initialDetailTab?: string | null;
  /** Deep-link: auto-focus this sync (its project_files id) inside Edit syncs. */
  initialFocusSyncId?: string | null;
  /** Deep-link: open this table export's detail view (its project_files id). */
  initialOpenExportFileId?: string | null;
  /** `true` cuando quien monta este componente YA aporta el chrome de la
   *  plataforma — hoy sólo `IntegrationsTab`, dentro de `WorkspaceShell`.
   *  Ver la nota de `chrome` en el cuerpo del componente: sin esto se pintan
   *  DOS `PlatformSidebar` superpuestos y la navegación se rompe. */
  embedded?: boolean;
  onViewChange?: (view: string, integrationId?: string | null, credentialId?: string | null) => void;
  /** "Subir datos estáticos" overview card → open Data Pipeline's create
   *  flow. Provided by IntegrationsTab (inside the workspace shell); omitted on
   *  the standalone route, where the card stays locked. */
  onUploadStatic?: () => void;
  /** "Generar datos de prueba" overview card → same create hand-off, opening
   *  the Enter-data-manually editor. Same shell-only availability. */
  onGenerateTestData?: () => void;
}

const MAIN_TABS: { id: ActiveView; label: string }[] = [
  { id: 'overview', label: 'Data Origins' },
  { id: 'sources', label: 'Sources' },
  { id: 'secrets', label: 'Secrets' },
];

// Stub — sin backend todavía (ver plan). Reutiliza el patrón de empty-state
// de SourcesList en vez de duplicar CSS o tocar el legacy integrations.module.css.
function SecretsEmptyState() {
  return (
    <div className={sourcesStyles.emptyStateFull}>
      <Locked size={32} className={sourcesStyles.emptyStateIcon} />
      <h3 className={sourcesStyles.emptyStateTitle}>Secrets</h3>
      <p className={sourcesStyles.emptyStateDesc}>
        Próximamente: guardá credenciales y tokens reutilizables para tus fuentes de datos.
      </p>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function IntegracionesClient({
  initialView,
  initialIntegrationId,
  initialCredentialId,
  initialDetailTab,
  initialFocusSyncId,
  initialOpenExportFileId,
  embedded = false,
  onViewChange,
  onUploadStatic,
  onGenerateTestData,
}: IntegracionesClientProps) {
  const { darkMode } = useDarkMode();
  const { isLoaded, user } = useUser();
  const { isSignedIn } = useAuth();
  const userId = user?.id;
  const searchParams = useSearchParams();
  const router = useRouter();
  const slug = useWorkspaceSlug();
  // PlatformSidebar mounted at the top level here too (same as Data Prep) —
  // this route has no shared layout with Data Prep (moving it under one
  // would touch dozens of legacy import paths), so each standalone Carbon
  // page mounts its own instance the same way, rather than the sidebar
  // disappearing entirely on this one.
  //
  // ⚠️ …pero SÓLO en la ruta suelta. Este componente tiene DOS anfitriones:
  // `/[slug]/integraciones/page.tsx` (sin chrome, lo pone él) y, dentro de
  // WorkspaceShell, `components/workspace/tabs/IntegrationsTab.tsx` — donde
  // el shell YA montó su PlatformSidebar. Montar el nuestro allí pintaba dos
  // `.cds--side-nav` (Carbon los fija en `left:0` con el mismo z-index: gana
  // el último del DOM y tapa al otro), sumaba las dos reservas de margen
  // —256 del shell + 48 nuestro = 304px, con 48px de hueco muerto entre nav
  // y contenido— y, lo peor, se comía los clics: `handleSidebarNavigate`
  // sólo conoce 5 de los 7 destinos, así que Files no abría nada (Warehouse
  // Explorer y SQL Editor ya están cubiertos). `embedded` es el interruptor
  // de ese chrome.
  const chrome = !embedded;
  const [sidebarExpanded, setSidebarExpanded] = usePersistedSidebarExpanded();
  // Sin chrome no reservamos margen: el shell ya desplazó su panel de
  // contenido por su propio rail.
  const contentOffset = chrome
    ? (sidebarExpanded ? PLATFORM_SIDEBAR_WIDTH : PLATFORM_SIDEBAR_WIDTH_COLLAPSED)
    : undefined;
  const handleSidebarNavigate = useCallback((id: string) => {
    const href = platformNavHref(id, slug);
    if (href) router.push(href);
  }, [router, slug]);

  // ── Navigation ──
  const canRestoreDeep = initialView === 'source-detail' && initialIntegrationId && initialCredentialId;
  const safeInitialView = (initialView === 'overview' || initialView === 'sources' || initialView === 'secrets' || initialView === 'new-source') ? initialView as ActiveView
    : canRestoreDeep ? 'source-detail' as ActiveView : 'overview';

  const [activeView, setActiveView] = useState<ActiveView>(safeInitialView);
  const mainTabsRef = useRef<HTMLElement>(null);
  const mainTabIndex = Math.max(0, MAIN_TABS.findIndex((t) => t.id === activeView));
  const mainTabIndicator = useSlidingTabIndicator(mainTabsRef, mainTabIndex);
  const [selectedIntegration, setSelectedIntegration] = useState<IntegrationDefinition | null>(() => {
    if (initialIntegrationId) {
      return IntegrationRegistry.getAll().find(i => i.id === initialIntegrationId) || null;
    }
    return null;
  });
  // Mirrors SourceSetupWizard's live sourceName (Step 2 input) so the
  // breadcrumb shows what the user actually typed instead of the static
  // integration name. Reset whenever a new integration enters the wizard.
  const [wizardSourceName, setWizardSourceName] = useState<string | null>(null);
  useEffect(() => { setWizardSourceName(null); }, [selectedIntegration?.id]);

  const [sourceConfig, setSourceConfig] = useState<SourceConfig | null>(() => {
    if (canRestoreDeep && initialIntegrationId) {
      const integration = IntegrationRegistry.getAll().find(i => i.id === initialIntegrationId);
      if (integration) {
        return { integrationId: initialIntegrationId, sourceName: `Data Gateway — ${integration.name}`, credentials: {} };
      }
    }
    return null;
  });
  const [oauthConnected, setOauthConnected] = useState(false);
  const [resumeWizardStep, setResumeWizardStep] = useState<string | undefined>(undefined);
  // Seed the breadcrumb sub-view when deep-linking into an export, so the
  // detail view stays open on mount (the source's sub-view reset effect
  // closes sub-views whenever subView is null).
  const [subView, setSubView] = useState<{ label: string; logo?: string } | null>(
    canRestoreDeep && initialOpenExportFileId ? { label: 'Export' } : null,
  );

  const previousViewRef = useRef<ActiveView>('overview');
  const [existingCredentialId, setExistingCredentialId] = useState<string | null>(
    canRestoreDeep ? (initialCredentialId || null) : null
  );

  // Initial tab for SourceDetailView. `null` means "let it pick its default".
  // Set by handleEditSource (→ Connection settings) or seeded from a deep-link
  // (e.g. opening a sync file lands on 'edit-syncs').
  const DETAIL_TABS = ['overview', 'connection', 'edit-syncs', 'explore', 'builds'] as const;
  type DetailTabValue = typeof DETAIL_TABS[number];
  const [detailInitialTab, setDetailInitialTab] = useState<DetailTabValue | null>(
    canRestoreDeep && initialDetailTab && (DETAIL_TABS as readonly string[]).includes(initialDetailTab)
      ? initialDetailTab as DetailTabValue
      : null,
  );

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

  // ── Trashed source credentials ──
  // The set of credential ids whose `source` project_files row is currently
  // in trash. Used by the SourcesList "trashed" badge. A source can be in
  // this set while still appearing as connected (the credential is alive,
  // only the filesystem entry was moved to trash). Refetched alongside
  // statusData / syncCounts on every event that could touch project_files.
  const [trashedCredentialIds, setTrashedCredentialIds] = useState<Set<string>>(new Set());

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

  const refetchTrashedSourceCredentials = useCallback(async () => {
    if (!userId) return;
    try {
      const resp = await fetch(`/api/projects?scope=trashed_source_credentials&userId=${userId}`);
      if (resp.ok) {
        const data = await resp.json();
        setTrashedCredentialIds(new Set(data.credentialIds || []));
      }
    } catch (err) {
      console.warn('[Integraciones] failed to fetch trashed source credentials:', err);
    }
  }, [userId]);

  useEffect(() => { refetchSyncCounts(); }, [refetchSyncCounts]);
  useEffect(() => { refetchTrashedSourceCredentials(); }, [refetchTrashedSourceCredentials]);

  // Cross-component refresh: ProjectDetailView dispatches these events
  // when it trashes / restores / permanently deletes a source file. We
  // listen so SourcesList stays in sync without coupling the two trees.
  useEffect(() => {
    const onSourceFilesChanged = () => {
      refetchTrashedSourceCredentials();
      refetchSyncCounts();
      statusData.refetch();
    };
    window.addEventListener('node:source-files-changed', onSourceFilesChanged);
    return () => window.removeEventListener('node:source-files-changed', onSourceFilesChanged);
  }, [refetchTrashedSourceCredentials, refetchSyncCounts, statusData]);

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
    s3: statusData.s3, snowflake: statusData.snowflake,
    hbase: statusData.hbase, kafka: statusData.kafka,
    jdbc: statusData.jdbc, restapi: statusData.restapi,
  }), [statusData]);

  const connectedSources: ConnectedSource[] = useMemo(() => {
    const rows: (ConnectedSource & { _ts: number })[] = [];
    const connectionTypeMap: Record<string, string> = { webhook: 'Webhook Worker', polling: 'Polling Worker', hybrid: 'Hybrid Worker' };

    IntegrationRegistry.getAll().forEach(integration => {
      // Protocol label follows the curated catalog convention (NewSourceSelector):
      // parenthesis only where it adds signal, suppressed otherwise.
      const protoLabel = getProtocolLabel(integration);
      const typeLabel = protoLabel ? `${integration.name} (${protoLabel})` : integration.name;

      // Credential services (databases, hubspot, excel, azure, ...) can have
      // more than one source of the same type — one row per credential
      // instance, each with its own real name.
      const instances = statusData.credentialsByService[integration.id];
      if (instances && instances.length > 0) {
        instances.forEach(cred => {
          if (cred.connected !== 'connected') return;
          rows.push({
            id: `${integration.id}-${cred.id}`,
            integrationId: integration.id,
            name: cred.name || `Data Gateway — ${integration.name}`,
            logo: integration.logo,
            type: typeLabel,
            syncCount: syncCounts[cred.id] || 0,
            connectionType: connectionTypeMap[integration.type] || 'Worker',
            credentialId: cred.id,
            isFavorite: false,
            trashed: trashedCredentialIds.has(cred.id),
            // credential.updated_at — most recent connect bubbles to the top of
            // "Recientes" so a just-created source isn't hidden past the cap.
            _ts: cred.lastUsed ? new Date(cred.lastUsed).getTime() : 0,
          });
        });
        return;
      }

      // OAuth services (shopify, microsoft, calendar) — single connection
      // per user, unchanged single-slot behavior.
      const status = statusMap[integration.id as keyof typeof statusMap];
      if (status?.connected === 'connected') {
        const credId = status.credentialId;
        rows.push({
          id: `${integration.id}-${credId || 'default'}`,
          integrationId: integration.id,
          name: `Data Gateway — ${integration.name}`,
          logo: integration.logo,
          type: typeLabel,
          syncCount: credId ? (syncCounts[credId] || 0) : 0,
          connectionType: connectionTypeMap[integration.type] || 'Worker',
          credentialId: credId,
          isFavorite: false,
          trashed: credId ? trashedCredentialIds.has(credId) : false,
          _ts: status.lastUsed ? new Date(status.lastUsed).getTime() : 0,
        });
      }
    });
    rows.sort((a, b) => b._ts - a._ts);
    return rows.map(({ _ts, ...s }) => s);
  }, [statusMap, statusData.credentialsByService, syncCounts, trashedCredentialIds]);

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
    // 2026-08-17: ya no aterriza en SourceDetailView — la conexión se guardó
    // en user_credentials (el wizard ya la creó) y se lista bajo "Connections"
    // en el sidebar del Warehouse Explorer. Volvemos directo al catálogo.
    setSourceConfig(config); setOauthConnected(false); setResumeWizardStep(undefined);
    router.push(buildWorkspacePath(slug, '/warehouse'));
  }, [router, slug]);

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

  // Move a source to trash. Two-step deletion model:
  //   Step 1 (this handler): soft-trash the `source` project_files row.
  //                          Reversible, no destructive side-effects.
  //                          The credential keeps working, syncs keep
  //                          running, datasets stay live.
  //   Step 2 (handleDisconnect via Project & Files trash): permanent delete
  //                          → orphans datasets/syncs, deletes credential,
  //                          deletes the source row from trash.
  //
  // We locate the source file via the `source_by_credential` API scope
  // (which we already use elsewhere) and then issue a soft-DELETE on the
  // returned id. Throws on failure so the modal can render an inline error.
  const handleMoveSourceToTrash = useCallback(async (source: ConnectedSource) => {
    if (!userId) throw new Error('You must be signed in to remove a source');
    if (!source.credentialId) throw new Error('Source has no credential id — cannot locate its file');

    // 1. Locate the source file in project_files
    const findResp = await fetch(
      `/api/projects?scope=source_by_credential&userId=${userId}&credentialId=${source.credentialId}`
    );
    if (!findResp.ok) throw new Error('Failed to locate the source in Project & Files');
    const { source: sourceFile } = await findResp.json();
    if (!sourceFile?.id) {
      throw new Error('Source is not registered in Project & Files yet');
    }

    // 2. Soft-trash it (no `permanent=true` flag)
    const delResp = await fetch(
      `/api/projects?userId=${userId}&id=${sourceFile.id}&type=file`,
      { method: 'DELETE' }
    );
    if (!delResp.ok) {
      const data = await delResp.json().catch(() => ({}));
      throw new Error(data.error || 'Failed to move source to trash');
    }

    toast.success(`${source.name} moved to trash`, {
      description: 'You can restore it from Project & Files trash.',
    });
    // The credential is still alive — we deliberately do NOT refetch
    // statusData or sync counts. We DO refetch the trashed-source set
    // so the row immediately renders the "trashed" badge, and broadcast
    // the same event the trash flow uses so any other listener (e.g. an
    // open Project & Files tab) also picks it up.
    refetchTrashedSourceCredentials();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('node:source-files-changed'));
    }
  }, [userId, refetchTrashedSourceCredentials]);

  // Permanently disconnect a source. Throws on failure so the caller (the
  // confirmation modal) can keep itself open and offer a retry. On success
  // it shows an honest toast that reflects the orphan paradigm — datasets
  // and syncs are preserved (not deleted) and merely become read-only.
  // This is invoked from the Project & Files trash → "Delete" button on
  // a source file, NOT from SourcesList directly.
  const handleDisconnect = useCallback(async (source: ConnectedSource) => {
    if (!userId) throw new Error('You must be signed in to remove a source');
    const response = await fetch(`/api/integrations/${source.integrationId}/disconnect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, credentialId: source.credentialId }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Failed to remove source');
    }
    const data: {
      datasetsFrozen?: number;
    } = await response.json().catch(() => ({}));

    const frozen = data.datasetsFrozen ?? 0;
    const detachSummary =
      frozen === 0
        ? 'Its tables remain in the Warehouse.'
        : `${frozen} table${frozen === 1 ? '' : 's'} kept in the Warehouse (auto-refresh stopped).`;

    toast.success(`${source.name} removed`, { description: detachSummary });
    statusData.refetch();
    refetchSyncCounts();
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
      <>
        {chrome && <PlatformSidebar activeId="data.ingestion" expanded={sidebarExpanded} onExpandedChange={setSidebarExpanded} onNavigate={handleSidebarNavigate} />}
        <div
          className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}
          style={{ marginInlineStart: contentOffset }}
        >
          <div className={styles.loadingState}><div className={styles.spinner} /><p>Cargando…</p></div>
        </div>
      </>
    );
  }

  if (!userId) {
    return (
      <>
        {chrome && <PlatformSidebar activeId="data.ingestion" expanded={sidebarExpanded} onExpandedChange={setSidebarExpanded} onNavigate={handleSidebarNavigate} />}
        <div
          className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}
          style={{ marginInlineStart: contentOffset }}
        >
          <div className={styles.loadingState}><p className={styles.loginPrompt}>Inicia sesión para gestionar tus conexiones</p></div>
        </div>
      </>
    );
  }

  // ============================================================================
  // RENDER
  // ============================================================================

  const navSegments: { label: string; logo?: string; onClick?: () => void }[] = [];

  if (activeView === 'overview' || activeView === 'sources' || activeView === 'secrets') {
    navSegments.push({ label: 'Data Origins' });
  } else if (activeView === 'new-source') {
    navSegments.push({ label: 'Data Origins', onClick: () => setActiveView('overview') });
    navSegments.push({ label: 'New Source' });
  } else if (activeView === 'setup-source' && selectedIntegration) {
    navSegments.push({ label: 'Data Origins', onClick: () => setActiveView('overview') });
    navSegments.push({ label: 'New Source', onClick: handleBackFromSetup });
    navSegments.push({ label: wizardSourceName || selectedIntegration.name, logo: selectedIntegration.logo });
  } else if (activeView === 'source-detail' && selectedIntegration) {
    navSegments.push({ label: 'Data Origins', onClick: handleBackFromDetail });
    navSegments.push({
      label: sourceConfig?.sourceName || selectedIntegration.name,
      logo: selectedIntegration.logo,
      onClick: subView ? () => setSubView(null) : undefined,
    });
    if (subView) navSegments.push({ label: subView.label, logo: subView.logo });
  }

  return (
    <>
      {chrome && <PlatformSidebar activeId="data.ingestion" expanded={sidebarExpanded} onExpandedChange={setSidebarExpanded} onNavigate={handleSidebarNavigate} />}
      <div
        className={`${styles.pageContainer} ${darkMode ? styles.dark : ''}`}
        style={{ marginInlineStart: contentOffset }}
      >
      {/* ── NAV BAR (normalized AppTopBar) ── */}
      <AppTopBar
        iconNode={<DataBase size={24} style={{ fill: '#2D8659' }} />}
        iconColor="#2D8659"
        content={
          <>
            {activeView !== 'overview' && activeView !== 'sources' && activeView !== 'secrets' && (
              <IconButton kind="ghost" size="sm" label="Back" onClick={handleNavBack} className={topbarStyles.backBtn}>
                <ArrowLeft size={16} />
              </IconButton>
            )}
            {(activeView === 'overview' || activeView === 'sources' || activeView === 'secrets') ? (
              <nav ref={mainTabsRef} role="tablist" aria-label="Ingestion sections" className={topbarStyles.tabs}>
                {MAIN_TABS.map(tab => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeView === tab.id}
                    className={`${topbarStyles.tab} ${activeView === tab.id ? topbarStyles.tabActive : ''}`}
                    onClick={() => setActiveView(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
                <span className={topbarStyles.tabIndicator} style={{ left: mainTabIndicator.left, width: mainTabIndicator.width }} />
              </nav>
            ) : (
              <nav className={topbarStyles.breadcrumb}>
                {navSegments.map((seg, i) => {
                  const isLast = i === navSegments.length - 1;
                  return (
                    <React.Fragment key={i}>
                      {i > 0 && <span className={topbarStyles.breadcrumbSep}>›</span>}
                      {seg.logo && <span className={topbarStyles.breadcrumbLogo}><Image src={seg.logo} alt="" fill style={{ objectFit: 'contain' }} /></span>}
                      {isLast ? (
                        <span className={topbarStyles.breadcrumbCurrent}>{seg.label}</span>
                      ) : (
                        <button className={topbarStyles.breadcrumbLink} onClick={seg.onClick}>{seg.label}</button>
                      )}
                    </React.Fragment>
                  );
                })}
              </nav>
            )}
          </>
        }
        right={
          <>
            {(activeView === 'overview' || activeView === 'sources') && (
              <Button kind="primary" size="sm" renderIcon={Add} onClick={handleNewSource}>New source</Button>
            )}
            {(activeView === 'new-source' || activeView === 'setup-source') && (
              <Button kind="ghost" size="sm" onClick={() => setActiveView('overview')}>Cancelar</Button>
            )}
          </>
        }
      />

      {/* ── CONTENT ── */}
      <div className={styles.contentArea}>
        {activeView === 'overview' && <ConnectionOverview recentSources={connectedSources} onNewSource={handleNewSource} onSelectSource={handleSelectExistingSource} onUploadStatic={onUploadStatic} onGenerateTestData={onGenerateTestData} />}
        {activeView === 'sources' && <SourcesList sources={connectedSources} onNewSource={handleNewSource} onSelectSource={handleSelectExistingSource} onEditSource={handleEditSource} onMoveToTrash={handleMoveSourceToTrash} onDisconnect={handleDisconnect} />}
        {activeView === 'secrets' && <SecretsEmptyState />}
        {activeView === 'new-source' && <NewSourceSelector onBack={handleBackFromSelector} onSelectSource={handleSelectSourceType} hideHeader />}
        {activeView === 'setup-source' && selectedIntegration && (
          <SourceSetupWizard integration={selectedIntegration} onBack={handleBackFromSetup} onComplete={handleSetupComplete} userId={userId} oauthConnected={oauthConnected} resumeStep={resumeWizardStep} hideHeader onSourceNameChange={setWizardSourceName} />
        )}
        {activeView === 'source-detail' && selectedIntegration && sourceConfig && userId && (
          <SourceDetailView integration={selectedIntegration} sourceConfig={sourceConfig} userId={userId} existingCredentialId={existingCredentialId} initialTab={detailInitialTab ?? undefined} initialFocusSyncId={canRestoreDeep ? initialFocusSyncId ?? null : null} initialExportFileId={canRestoreDeep ? initialOpenExportFileId ?? null : null} onBack={handleBackFromDetail} onSyncComplete={() => statusData.refetch()} hideHeader onSubViewChange={setSubView} subView={subView} onCredentialIdChange={(cid) => setExistingCredentialId(cid)} />
        )}
      </div>
      </div>
    </>
  );
}