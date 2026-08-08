// components/sources-carbon/explore/SourceDetailView.tsx
// Version Carbon de components/sources/explore/SourceDetailView.tsx — mismo
// contrato de props y EXACTAMENTE la misma logica de negocio (fetch de
// recursos/syncs/exports/CDC/media-syncs, creacion y polling de syncs,
// Camino Z de source file + sync files, navegacion a Project & Files, etc.)
// Todos los tabs (Overview, "Explore source", "Connection settings",
// "Webhooks", "CDC syncs", "Builds", "Edit syncs") y el contenedor
// (breadcrumb + tabs) estan migrados a Carbon (Tabs, DataTable, Tile, Tag,
// TreeView, TabsVertical, Accordion, Dropdown, ProgressBar, CodeSnippet,
// ContentSwitcher, CopyButton, InlineNotification — ver ./ExploreSourceTab.tsx,
// ./SyncPanel.tsx, ./ResourceTreeSidebar.tsx, ./ConnectionSettingsTab.tsx,
// ./WebhooksTab.tsx, ./CDCSyncsTab.tsx, ./BuildView.tsx, ./EditSyncsTab.tsx).
// Sub-vistas que aun no se migraron (siguen en components/sources/explore/,
// se abren como pantalla completa desde estos tabs): NewTableExportView,
// NewCDCSyncView, NewMediaSetSyncView, DatasetDetailView, WebhookSetupWizard.
// El picker de carpeta de salida (ProjectLocationPicker) tampoco esta
// migrado — es un modal compartido por el resto de la app.

'use client';

import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import Image from 'next/image';
import {
  Tabs, TabList, Tab, Tile, Tag, Button,
  Table, TableHead, TableRow, TableHeader, TableBody, TableCell, TableContainer,
} from '@carbon/react';
import { Add, Renew, CloudUpload, Webhook, Export as ExportIcon, DataViewAlt, MediaLibrary, Compare } from '@carbon/icons-react';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { useRouter } from 'next/navigation';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { toast } from 'sonner';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import dstyles from './sourceDetail.module.css';
import type { IntegrationDefinition } from '@/app/(app)/[slug]/integraciones/lib/registry';
import type { SourceConfig } from '@/components/sources-carbon/newsource/SourceSetupWizard';
import ExploreSourceTab from '@/components/sources-carbon/explore/ExploreSourceTab';
import type { SourceResource } from '@/components/sources-carbon/explore/ExploreSourceTab';
import ConnectionSettingsTab from '@/components/sources-carbon/explore/ConnectionSettingsTab';
import EditSyncsTab from '@/components/sources-carbon/explore/EditSyncsTab';
import type { SyncItem, SyncSchedule } from '@/components/sources-carbon/explore/EditSyncsTab';
import BuildView from '@/components/sources-carbon/explore/BuildView';
import type { BuildInfo } from '@/components/sources-carbon/explore/BuildView';
import NewTableExportView from '@/components/sources/explore/NewTableExportView';
import NewCDCSyncView from '@/components/sources/explore/NewCDCSyncView';
import NewMediaSetSyncView from '@/components/sources/explore/NewMediaSetSyncView';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { openProjectFile } from '@/components/workspace/tabs/projects/openProjectFile';
import CDCSyncsTab from '@/components/sources-carbon/explore/CDCSyncsTab';
import WebhooksTab from '@/components/sources-carbon/explore/WebhooksTab';
import { sourceSupportsCdc } from '@/lib/cdc/source-profiles';
import { DatasetDetailView } from '@/components/sources/explore/actions';
import type { DatasetInfo } from '@/components/sources/explore/actions';

// ============================================================================
// CONSTANTS
// ============================================================================

const OAUTH_SERVICES = new Set([
  'microsoft', 'calendar', 'shopify',
]);

// ============================================================================
// TYPES
// ============================================================================

interface SourceDetailViewProps {
  integration: IntegrationDefinition;
  sourceConfig: SourceConfig;
  userId: string;
  /** If set, this is an EXISTING source — skip POST /connect */
  existingCredentialId?: string | null;
  /**
   * Optional initial tab to land on when the view mounts. When omitted,
   * defaults to 'overview' for existing sources and 'explore' for new ones.
   * Used by the row "Edit" action to deep-link straight to Connection settings.
   */
  initialTab?: DetailTab;
  onBack: () => void;
  onSyncComplete?: () => void;
  hideHeader?: boolean;
  onSubViewChange?: (subView: { label: string; logo?: string } | null) => void;
  /** Current subView from parent — when set to null, close internal sub-views */
  subView?: { label: string; logo?: string } | null;
  /** Notify parent when credentialId is resolved (for session persistence) */
  onCredentialIdChange?: (credentialId: string) => void;
  /** Deep-link: auto-focus this sync (its project_files id) in Edit syncs on
   *  mount — used when a sync artifact is opened from Project & Files. */
  initialFocusSyncId?: string | null;
  /** Deep-link: open this table export's detail view on mount — used when a
   *  table_export artifact is opened from Project & Files. */
  initialExportFileId?: string | null;
}

type DetailTab = 'overview' | 'connection' | 'webhooks' | 'cdc-syncs' | 'edit-syncs' | 'explore' | 'builds';

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'connection', label: 'Connection settings' },
  { id: 'webhooks', label: 'Webhooks' },
  { id: 'cdc-syncs', label: 'CDC syncs' },
  { id: 'edit-syncs', label: 'Edit syncs' },
  { id: 'explore', label: 'Explore source' },
  { id: 'builds', label: 'Builds' },
];

// REST API is an egress/code source — not a data-pull source — so its detail
// view exposes only these tabs (no Edit syncs / Explore / Builds / CDC).
const RESTAPI_TABS: DetailTab[] = ['overview', 'connection', 'webhooks'];

// ============================================================================
// OVERVIEW — small presentational helpers (Carbon)
// ============================================================================

type RunStatus = 'succeeded' | 'running' | 'queued' | 'failed' | 'cancelled' | 'pending' | 'never-ran';

function StatusBadge({ status, meta }: { status: RunStatus; meta?: string }) {
  return (
    <div className={dstyles.statusCell}>
      <span className={dstyles.statusRow}>
        {status === 'succeeded' && (
          <svg width="14" height="14" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
            <circle cx="12" cy="12" r="10" fill="#238551" />
            <polyline points="8 12 11 15 16 9" fill="none" stroke="#fff" strokeWidth="2" />
          </svg>
        )}
        {status === 'never-ran' && (
          <svg width="14" height="14" viewBox="0 0 24 24" style={{ flexShrink: 0 }}>
            <circle cx="12" cy="12" r="10" fill="#cd4246" />
            <path d="M12 7v6" stroke="#fff" strokeWidth="2" strokeLinecap="round" />
            <circle cx="12" cy="16.4" r="1.2" fill="#fff" />
          </svg>
        )}
        <span className={
          status === 'succeeded' ? dstyles.statusSucceeded
            : status === 'running' || status === 'queued' ? dstyles.statusRunning
            : status === 'failed' || status === 'cancelled' || status === 'never-ran' ? dstyles.statusFailed
            : dstyles.statusPending
        }>
          {status === 'succeeded' ? 'Succeeded'
            : status === 'running' ? 'Running…'
            : status === 'queued' ? 'Running…'
            : status === 'failed' || status === 'cancelled' ? 'Failed'
            : status === 'never-ran' ? 'Never ran'
            : 'Pending'}
        </span>
      </span>
      {meta && <span className={dstyles.statusMeta}>{meta}</span>}
    </div>
  );
}

function NextRunTag({ children, accent }: { children: React.ReactNode; accent?: boolean }) {
  return <span className={`${dstyles.nextRunTag} ${accent ? dstyles.nextRunTagAccent : ''}`}>{children}</span>;
}

function SectionHeader({
  title, count, onNew, newLabel = 'New', description,
}: { title: string; count?: number; onNew?: () => void; newLabel?: string; description?: string }) {
  return (
    <>
      <div className={dstyles.sectionHeaderRow}>
        <h3 className={dstyles.sectionTitle}>
          {title}
          {typeof count === 'number' && count > 0 && <Tag type="gray" size="sm">{count}</Tag>}
        </h3>
        {onNew && <Button kind="ghost" size="sm" renderIcon={Add} onClick={onNew}>{newLabel}</Button>}
      </div>
      {description && <p className={dstyles.sectionDesc}>{description}</p>}
    </>
  );
}

function CapabilityCard({
  icon: Icon, iconColor, title, desc, actionLabel, onAction, disabled, disabledTitle,
}: {
  icon: React.ComponentType<{ size?: number }>;
  iconColor?: string;
  title: string;
  desc: string;
  actionLabel: string;
  onAction?: () => void;
  disabled?: boolean;
  disabledTitle?: string;
}) {
  return (
    <Tile className={dstyles.capabilityCard}>
      <div className={dstyles.capabilityIcon}>
        <Icon size={24} {...(iconColor ? { style: { fill: iconColor } } as any : {})} />
      </div>
      <div className={dstyles.capabilityBody}>
        <div className={dstyles.capabilityTitleRow}>
          <span className={dstyles.capabilityTitle}>{title}</span>
        </div>
        <p className={dstyles.capabilityDesc}>{desc}</p>
      </div>
      <Button
        kind="ghost"
        size="sm"
        className={dstyles.capabilityAction}
        disabled={disabled}
        title={disabled ? disabledTitle : undefined}
        onClick={onAction}
      >
        {actionLabel}
      </Button>
    </Tile>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function SourceDetailView({
  integration,
  sourceConfig,
  userId,
  existingCredentialId,
  initialTab,
  onBack,
  onSyncComplete,
  hideHeader,
  onSubViewChange,
  subView,
  onCredentialIdChange,
  initialFocusSyncId,
  initialExportFileId,
}: SourceDetailViewProps) {
  const isExisting = !!existingCredentialId;
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const { navigateTo, trackRecent } = useWorkspace();
  const [activeTab, setActiveTab] = useState<DetailTab>(
    initialTab ?? (isExisting ? 'overview' : 'explore'),
  );
  const [resources, setResources] = useState<SourceResource[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [syncs, setSyncs] = useState<SyncItem[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const [exportViewOpen, setExportViewOpen] = useState(!!initialExportFileId);
  const [exportLoadFileId, setExportLoadFileId] = useState<string | null>(initialExportFileId ?? null);
  // CDC sync sub-view (Change Data Capture → output stream). UI-first; no backend yet.
  const [cdcViewOpen, setCdcViewOpen] = useState(false);
  const [cdcLoadFileId, setCdcLoadFileId] = useState<string | null>(null);
  // "New media set sync" sub-view (S3 + other media-capable sources). UI-first —
  // no media-sync backend yet, so there's no list to fetch (unlike exports/CDC).
  const [mediaSyncViewOpen, setMediaSyncViewOpen] = useState(false);
  // Media set syncs for this source (the output media sets carrying a media_sync
  // config) — listed in the Overview "Media set syncs" container once non-empty.
  const [mediaSyncs, setMediaSyncs] = useState<any[]>([]);
  // When re-opening a saved sync from the container, the media set row to hydrate.
  const [mediaSyncLoadRow, setMediaSyncLoadRow] = useState<any>(null);
  // Table exports for this source (+ each one's latest run = Build status),
  // listed in the Overview "Table exports" table.
  const [tableExports, setTableExports] = useState<any[]>([]);
  // CDC syncs for this source, listed in the Overview "CDC syncs" section
  // (a capability card until the first sync, then an inline table — mirrors
  // Table exports).
  const [cdcSyncs, setCdcSyncs] = useState<any[]>([]);
  // HubSpot is an object/CRM source (exportKind 'object'): it has no table-export
  // destination writer, and CDC is relational-only — so its Overview offers only
  // Batch syncs + Code imports (both Table exports and CDC syncs are hidden).
  const isHubspot = integration.id === 'hubspot';
  const isRestapi = integration.id === 'restapi';
  // Amazon S3 is an object/file store (exportKind 'file'), not a tabular database:
  // its Overview replaces the JDBC "Table exports" capability with File exports +
  // Virtual tables + Media set syncs (matching Foundry's S3 source overview).
  const isS3 = integration.id === 's3';
  // CDC is a per-source capability (PostgreSQL has a streaming engine; SQL Server
  // is UI-first). Only CDC-capable relational sources show the tab + capability card.
  const supportsCdc = sourceSupportsCdc(integration.id);
  const connectionInitiated = useRef(false);

  // Camino Z: when the user clicks a sync name in the Overview table, we
  // jump to Edit syncs and ask EditSyncsTab to auto-focus that specific sync.
  // The state is one-shot — EditSyncsTab clears it via onFocusConsumed once
  // the focus is applied so a later tab navigation doesn't re-trigger it.
  // Seeded from a deep-link (sync opened from Files) so Edit syncs auto-focuses
  // it on mount; EditSyncsTab clears it via onFocusConsumed afterwards.
  const [pendingFocusSyncId, setPendingFocusSyncId] = useState<string | null>(initialFocusSyncId ?? null);

  const handleFocusSyncFromOverview = useCallback((syncId: string) => {
    setPendingFocusSyncId(syncId);
    setActiveTab('edit-syncs');
  }, []);

  // credentialId — from existing prop or from POST /connect
  const credentialIdRef = useRef<string | null>(existingCredentialId || null);

  // Reactive mirror of credentialIdRef — used to trigger downstream effects
  // (fetching the source file, listing existing syncs) once credentialId
  // becomes known. Refs alone don't re-render.
  const [credentialIdState, setCredentialIdState] = useState<string | null>(existingCredentialId || null);

  // Credential metadata (fetched for existing sources)
  const [credentialMeta, setCredentialMeta] = useState<Record<string, any> | null>(null);

  // ── Camino Z: source file + sync files for this credential ──
  // sourceFileMetadata.location is the canonical default outputFolder for new
  // syncs of this source. existingSyncFiles is the list of project_files rows
  // of type='sync' that belong to this credential — each is one independent
  // sync the user has created.
  const [sourceFileMetadata, setSourceFileMetadata] = useState<Record<string, any> | null>(null);
  const [existingSyncFiles, setExistingSyncFiles] = useState<Array<{
    id: string;
    name: string;
    project_id: string;
    parent_id: string | null;
    metadata: Record<string, any>;
    created_at: string;
    updated_at: string;
  }>>([]);

  // Resolved output folder info — populated by the Camino Z effect that fetches
  // the source file via /api/projects?scope=source_by_credential.
  const [resolvedOutputFolder, setResolvedOutputFolder] = useState<{
    projectId: string;
    folderId: string;
    folderPath: string;
    folderName?: string;
    projectName?: string;
  } | null>(null);

  // Warehouse destination coordinate (catalog.schema) this source's synced
  // datasets land in — resolved from /api/projects?scope=source_by_credential.
  // Drives the BuildView Jobs rows, showing the Warehouse route instead of the
  // legacy project/files folder path.
  const [warehouseDest, setWarehouseDest] = useState<{ catalogName: string | null; schemaName: string | null } | null>(null);
  const warehousePath = warehouseDest?.catalogName && warehouseDest?.schemaName
    ? `${warehouseDest.catalogName}.${warehouseDest.schemaName}`
    : null;

  // Update output folder — persist to credential metadata or api_connections
  const handleOutputFolderChange = useCallback(async (folder: { projectId: string; folderId: string; folderPath: string; folderName?: string; projectName?: string }) => {
    setResolvedOutputFolder(folder as typeof resolvedOutputFolder);
    const isDatabase = integration.category === 'database';
    const cid = credentialIdRef.current;

    try {
      if (isDatabase && cid) {
        await fetch('/api/integrations/credential-metadata', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, credentialId: cid,
            metadataUpdate: { output_folder: folder },
          }),
        });
      } else {
        await fetch('/api/integrations/sync-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, serviceType: integration.id,
            dataUpdate: { output_folder: folder },
          }),
        });
      }
      console.log('[SourceDetail] Output folder updated:', folder.folderPath);
    } catch (err) {
      console.warn('[SourceDetail] Failed to persist output_folder:', err);
    }
  }, [userId, integration.id, integration.category]);

  // Dataset detail view state
  const [openedDataset, setOpenedDataset] = useState<DatasetInfo | null>(null);

  // Sync configuration view state

  // When parent clears subView (breadcrumb click), close internal sub-views
  useEffect(() => {
    if (subView === null) {
      setOpenedDataset(null);
      setExportViewOpen(false);
      // Drop the loaded export id too — otherwise the next "New" reopens it.
      setExportLoadFileId(null);
      setCdcViewOpen(false);
      setCdcLoadFileId(null);
    }
  }, [subView]);

  /** Called when user clicks "Open →" on a dataset in BuildView */
  const handleOpenDataset = useCallback((datasetName: string, datasetId?: string) => {
    const info: DatasetInfo = {
      name: datasetName,
      datasetId,
      service: integration.id,
      outputFolder: resolvedOutputFolder?.folderPath || `/Sources/${integration.name}/raw`,
      credentialId: credentialIdRef.current || undefined,
      status: 'succeeded',
    };
    setOpenedDataset(info);
    onSubViewChange?.({ label: datasetName });
  }, [integration, resolvedOutputFolder, onSubViewChange]);

  // ============================================================================
  // v4.0: handleRunSync — triggers sync from EditSyncsTab
  // ============================================================================

  const handleRunSync = useCallback(async (syncIds: string[]) => {
    if (!credentialIdRef.current) return;
    const serviceId = integration.id;

    if (integration.category === 'database') {
      // Camino Z: each syncId IS a sync file id (project_files.id) — looked up
      // in existingSyncFiles for its config (selectedTables, outputFolder).
      // We trigger a re-run by calling PUT /tables with the syncFileId, which
      // updates the sync file (idempotent for same selectedTables) and
      // enqueues a fresh full_sync job.
      const targetSyncs = existingSyncFiles.filter(sf => syncIds.includes(sf.id));
      if (targetSyncs.length === 0) {
        console.warn('[SourceDetail] handleRunSync: no matching sync files for ids', syncIds);
        return;
      }

      setIsSyncing(true);
      const now = new Date();

      // ══════════════════════════════════════════════════════════════════
      // Per-table expansion for BuildView
      // ══════════════════════════════════════════════════════════════════
      //
      // Why: handleCreateSync already produces one BuildView row per table
      // (line 766-770 builds SyncItems from selectedResources, each one a
      // table), and that's what lets the user click any finished row to
      // deep-link into DatasetDetailView — the click handler looks up the
      // dataset by `ds.name`, so the row's name MUST be a real table name.
      //
      // The previous re-run flow built `runningSyncs` by filtering `syncs`
      // (the sidebar state, keyed per sync FILE), so BuildView rendered one
      // row per sync file with the sync file's display name (e.g.
      // "Batch sync · 3 datasets · 11 Apr 15:24"). That name doesn't exist
      // as a dataset → DatasetDetailView's lookup failed → empty preview.
      //
      // The fix is purely a client-side transformation at the entry point:
      // read metadata.selectedTables from each target sync file (already on
      // existingSyncFiles — no fetch) and fan out into one per-table row
      // with the real table name. pollForCompletion / finalizeBuild don't
      // need to change: they flip the whole array together when the
      // credential's lastSyncAt advances (see pollForCompletion — it's a
      // coarse poll on a single flag, never per-table). The visual
      // fragmentation is enough for DatasetDetailView to work because each
      // row now carries a real table name.
      //
      // Composite id = `${syncFileId}::${tableName}` to keep React keys
      // unique and avoid collisions if two sync files in the same run
      // happen to share a table name.
      const runningSyncs: SyncItem[] = targetSyncs.flatMap(sf => {
        const meta = (sf.metadata || {}) as Record<string, any>;
        const tables: string[] = Array.isArray(meta.selectedTables) ? meta.selectedTables : [];
        const folderPath: string = meta.outputFolder?.folderPath || '';
        // Defensive fallback: a sync file missing selectedTables shouldn't
        // happen under Camino Z, but we'd rather degrade than render an
        // empty build — show a single row carrying the sync file name so
        // the user sees SOMETHING is running. (They won't get a preview
        // for this particular sync file, matching the previous behaviour.)
        if (tables.length === 0) {
          return [{ id: sf.id, name: sf.name, path: folderPath, status: 'running' as const }];
        }
        return tables.map(tableName => ({
          id: `${sf.id}::${tableName}`,
          name: tableName,
          path: folderPath,
          status: 'running' as const,
        }));
      });

      // Toast language stays per-sync-file — the user thinks in terms of
      // "I'm running N syncs", not N tables. BuildView then fans the rows
      // out per-table internally.
      toast.success(`Running ${targetSyncs.length} sync${targetSyncs.length !== 1 ? 's' : ''}`, {
        description: (<span>Sincronizando datos…{' '}
          <button onClick={() => setActiveTab('builds')} style={{
            background: 'none', border: 'none', color: '#fff', textDecoration: 'underline',
            cursor: 'pointer', fontWeight: 600, padding: 0, fontFamily: 'inherit', fontSize: 'inherit',
          }}>Open build details</button></span>),
        duration: 6000, style: { background: '#238551', color: '#fff', border: 'none' },
      });

      setBuild({
        id: `build-${Date.now().toString(36)}`,
        status: 'running',
        startedAt: now.toLocaleString(),
        endedAt: null,
        duration: '—',
        datasets: runningSyncs,
      });

      try {
        // Issue one PUT per sync file (each is independent — different
        // tables, different output folders potentially)
        for (const sf of targetSyncs) {
          const meta = sf.metadata || {};
          const tables: string[] = Array.isArray(meta.selectedTables) ? meta.selectedTables : [];
          const cfg = meta.syncConfig || {};
          const resp = await fetch(`/api/integrations/${serviceId}/tables`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId,
              credentialId: credentialIdRef.current,
              syncFileId: sf.id,
              selectedTables: tables,
              syncConfig: cfg,
            }),
          });
          if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || 'Sync failed');
        }
        // Pass `syncIds` as sidebarSyncIds so finalizeBuild updates the
        // sidebar's sync file rows in place (keyed by sync FILE id) while
        // still flipping BuildView's per-table rows in the `syncItems`
        // array. Without this hint, finalizeBuild's legacy replace-by-id
        // would try to match composite ids and silently append fake
        // per-table rows to the sidebar.
        await pollForCompletion(serviceId, credentialIdRef.current!, now, runningSyncs, false, syncIds);
      } catch (err: any) {
        const failed = runningSyncs.map(s => ({ ...s, status: 'failed' as const }));
        // Sidebar failure update: keyed per sync FILE (not per composite
        // table id). We preserve enrichment fields (schedule, row_count,
        // last_sync_at, projectId, folderId) so the sidebar row keeps
        // showing its metadata and only the status flips to 'failed'.
        const failedIdSet = new Set(syncIds);
        setSyncs(prev => prev.map(s => failedIdSet.has(s.id)
          ? { ...s, status: 'failed' as const }
          : s,
        ));
        setBuild(prev => prev ? { ...prev, status: 'failed', datasets: failed, error: { message: err?.message || 'The sync failed to run.' } } : null);
        setIsSyncing(false);
      }
    } else {
      handleCreateSync(syncIds);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [integration, userId, existingSyncFiles]);

  // ============================================================================
  // Camino Z: handleSaveSchedule — per-sync schedule via /api/syncs/[id]/schedule
  //
  // Each sync file (project_files of type='sync') stores its own schedule in
  // metadata.schedule + metadata.nextSyncAt. The polling scheduler queries
  // those jsonb keys directly — there is no credential-level coupling.
  //
  // The legacy /api/datasets/schedule endpoint was deprecated and removed:
  // it keyed off datasetId and silently no-op'd because syncId is a
  // project_files id, not a datasets id.
  // ============================================================================

  const handleSaveSchedule = useCallback(async (syncFileId: string, schedule: SyncSchedule) => {
    try {
      const resp = await fetch(`/api/syncs/${syncFileId}/schedule`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, schedule }),
      });

      if (!resp.ok) {
        throw new Error((await resp.json().catch(() => ({}))).error || 'Save failed');
      }

      // Optimistic update — refreshSyncFiles below will reconcile from server
      setSyncs(prev => prev.map(s =>
        s.id === syncFileId ? { ...s, schedule } : s
      ));

      // Pull the canonical state from the server so the next render reflects
      // the persisted nextSyncAt and any future server-side normalization.
      await refreshSyncFiles();
    } catch (err: any) {
      console.error('[SourceDetail] Failed to save schedule:', err.message);
      throw err;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // ============================================================================
  // v4.0: Navigate to Projects & Files at the source output folder
  // ============================================================================

  const handleNavigateToSourceFolder = useCallback(() => {
    if (resolvedOutputFolder?.projectId) {
      // Navigate to the project + folder in Projects & Files
      const params = new URLSearchParams({ tab: 'projects', projectId: resolvedOutputFolder.projectId });
      if (resolvedOutputFolder.folderId) params.set('folderId', resolvedOutputFolder.folderId);
      router.push(buildWorkspacePath(slug, `/dashboard?${params.toString()}`));
    } else {
      // No resolved location yet — fall back to project files root
      router.push(buildWorkspacePath(slug, '/dashboard?tab=projects'));
    }
  }, [resolvedOutputFolder, router, slug]);

  // ============================================================================
  // INITIATE CONNECTION + FETCH RESOURCES
  // ============================================================================

  useEffect(() => {
    if (connectionInitiated.current) return;
    connectionInitiated.current = true;

    const fetchResources = async () => {
      setIsLoading(true);
      const serviceId = integration.id;
      const isDatabase = integration.category === 'database';

      try {
        let fetched: SourceResource[] = [];

        if (isDatabase) {
          let credentialId = credentialIdRef.current;

          // ── Only POST /connect for NEW sources (with real credentials) ──
          if (!credentialId) {
            const loc = sourceConfig.projectLocation;
            if (!loc?.projectId) {
              throw new Error('Project location is required to connect a source.');
            }
            const connectResp = await fetch(`/api/integrations/${serviceId}/connect`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userId,
                credentials: sourceConfig.credentials,
                sourceName: sourceConfig.sourceName,
                projectId: loc.projectId,
                projectName: loc.projectName,
                parentFolderId: loc.folderId,
                folderPath: loc.folderPath,
              }),
            });
            if (!connectResp.ok) {
              const err = await connectResp.json().catch(() => ({}));
              throw new Error(err.error || `Connection failed (${connectResp.status})`);
            }
            const connectData = await connectResp.json();
            credentialId = connectData.credentialId;
            credentialIdRef.current = credentialId;
            if (credentialId) {
              setCredentialIdState(credentialId);
              onCredentialIdChange?.(credentialId);
            }
            // Camino Z: the connect endpoint already created the source file
            // (with metadata.location). The Camino Z effect picks it up via
            // /api/projects?scope=source_by_credential and populates
            // resolvedOutputFolder from there. No legacy persist needed.
          }

          // ── Fetch tables (always live from source, not cache) ──
          if (credentialId) {
            const tablesResp = await fetch(
              `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}&refresh=true`
            );
            if (tablesResp.ok) {
              const data = await tablesResp.json();
              fetched = (data.tables || []).map((t: any) => ({
                id: t.name, name: t.name,
                path: t.schema ? `${t.schema}.${t.name}` : t.name,
                size: t.estimatedRows != null ? `${Number(t.estimatedRows).toLocaleString()} rows` : '—',
                lastUpdated: t.columnsCount ? `${t.columnsCount} columns` : '—',
                type: 'table' as const,
              }));

              // Camino Z v5.0: `syncs[]` is populated EXCLUSIVELY from
              // existingSyncFiles (project_files type='sync') by the
              // dedicated effect below. The legacy "datasets-as-syncs" path
              // was removed because it leaked dataset ids into the
              // SyncItem.id slot, breaking the per-sync schedule endpoint
              // (which expects a sync file id, not a dataset id).

              if (data.credential) setCredentialMeta(data.credential);
            }
          }
        } else if (OAUTH_SERVICES.has(serviceId)) {
          const resp = await fetch(`/api/integrations/${serviceId}/resources?userId=${userId}`);
          if (resp.ok) {
            const data = await resp.json();
            const items = data.resources || data.items || (Array.isArray(data) ? data : []);
            fetched = items.map((item: any) => ({
              id: item.id || item.name, name: item.name || item.title || 'Resource',
              path: item.path || item.name || '/',
              size: item.size ? formatBytes(Number(item.size)) : '—',
              lastUpdated: item.updatedAt || item.modified || '—',
              type: 'file' as const,
            }));
          }
        }

        setResources(fetched);

        // Camino Z: for database sources, the resolvedOutputFolder is populated
        // by the dedicated effect that reads the source file via
        // /api/projects?scope=source_by_credential. Legacy reads from
        // user_credentials.metadata.output_folder are no longer needed.
        // OAuth services still rely on /api/integrations/sync-config until
        // they're brought into Camino Z in a future iteration.

        // Camino Z v5.0: OAuth services (Notion, Drive) are deprecated and
        // do not participate in the sync file model. The legacy "datasets-as-
        // syncs" hydration was removed; users on those services see an empty
        // syncs[] in edit-syncs until they're brought into Camino Z (or the
        // services are fully retired).
      } catch (err: any) {
        console.error('Failed to fetch resources:', err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchResources();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [integration, sourceConfig, userId, isExisting]);

  // ============================================================================
  // CAMINO Z — Fetch source file + existing sync files when credential is known
  //
  // The source file's metadata.location is the default outputFolder for any
  // new sync of this credential. The list of existing sync files becomes the
  // canonical "what syncs do I have" list (replacing the legacy view derived
  // from datasets in user_credentials.metadata.selected_tables).
  // ============================================================================

  useEffect(() => {
    if (!credentialIdState || !userId) return;
    let cancelled = false;

    const fetchSourceAndSyncs = async () => {
      try {
        // Source file
        const srcResp = await fetch(
          `/api/projects?scope=source_by_credential&userId=${userId}&credentialId=${credentialIdState}`
        );
        if (srcResp.ok && !cancelled) {
          const data = await srcResp.json();
          if (data.warehouseDestination) {
            setWarehouseDest({
              catalogName: data.warehouseDestination.catalogName ?? null,
              schemaName: data.warehouseDestination.schemaName ?? null,
            });
          }
          if (data.source) {
            const meta = data.source.metadata || {};
            setSourceFileMetadata(meta);

            // If we don't already have a resolved output folder, derive it
            // from the source file's location. This is the elegant default:
            // a fresh sync goes wherever the source itself lives.
            const loc = meta.location;
            if (loc?.projectId) {
              setResolvedOutputFolder(prev => prev || {
                projectId: loc.projectId,
                folderId: loc.folderId || '',
                folderPath: loc.folderPath || '',
                projectName: loc.projectName || undefined,
              });
            }
          }
        }

        // Sync files for this credential
        const syncsResp = await fetch(
          `/api/projects?scope=syncs_by_credential&userId=${userId}&credentialId=${credentialIdState}`
        );
        if (syncsResp.ok && !cancelled) {
          const data = await syncsResp.json();
          setExistingSyncFiles(data.syncs || []);
        }
      } catch (err) {
        console.warn('[SourceDetail] failed to fetch source/syncs:', err);
      }
    };

    fetchSourceAndSyncs();
    return () => { cancelled = true; };
  }, [credentialIdState, userId]);

  // ── Camino Z: derive the EditSyncsTab syncs[] from existingSyncFiles ──
  // Each project_files row of type='sync' becomes one SyncItem. The id is the
  // syncFileId so handleRunSync can target the correct sync via PUT /tables.
  //
  // Schedule hydration: read `metadata.schedule` written by /api/syncs/[id]/schedule
  // and convert it back to the SyncSchedule shape EditSyncsTab expects. Without
  // this, the schedule form would always start blank even after a successful save.
  useEffect(() => {
    if (existingSyncFiles.length === 0) return;
    const mapped: SyncItem[] = existingSyncFiles.map(sf => {
      const meta = sf.metadata || {};
      const stats = meta.lastSyncStats as Record<string, any> | undefined;
      const hadFailures = stats && (stats.tablesFailed ?? 0) > 0 && (stats.tablesProcessed ?? 0) === 0;

      const persisted = meta.schedule as Record<string, any> | undefined;
      const schedule: SyncSchedule | null = persisted
        ? {
            enabled: !!persisted.enabled,
            interval: typeof persisted.interval === 'number' ? persisted.interval : 1,
            unit: (persisted.unit as SyncSchedule['unit']) || 'days',
            time: typeof persisted.time === 'string' ? persisted.time : undefined,
            timezone: typeof persisted.timezone === 'string' ? persisted.timezone : undefined,
          }
        : null;

      return {
        id: sf.id,
        name: sf.name,
        path: meta.outputFolder?.folderPath || '',
        status: stats
          ? (hadFailures ? 'failed' : 'succeeded')
          : 'pending',
        row_count: stats?.rowsIngested ?? null,
        last_sync_at: meta.lastFullSync ?? meta.lastIncrementalSync ?? null,
        created_at: meta.createdAt ?? sf.created_at ?? null,
        schedule,
        // Project & Files deep-link targets — same shape we save at
        // PUT /tables (see handleCreateSync). When missing, EditSyncsTab
        // falls back to the projects root.
        projectId: meta.outputFolder?.projectId ?? null,
        folderId: meta.outputFolder?.folderId ?? null,
      };
    });
    setSyncs(mapped);
  }, [existingSyncFiles]);

  // Helper to refresh sync files after a create/update
  const refreshSyncFiles = useCallback(async () => {
    if (!credentialIdState || !userId) return;
    try {
      const resp = await fetch(
        `/api/projects?scope=syncs_by_credential&userId=${userId}&credentialId=${credentialIdState}`
      );
      if (resp.ok) {
        const data = await resp.json();
        setExistingSyncFiles(data.syncs || []);
      }
    } catch (err) {
      console.warn('[SourceDetail] failed to refresh syncs:', err);
    }
  }, [credentialIdState, userId]);

  // Load this source's table exports (with each export's latest run) for the
  // Overview table. Re-fetches when returning from an export sub-view so a
  // freshly-created export or a just-finished run shows up.
  useEffect(() => {
    if (!credentialIdState) { setTableExports([]); return; }
    if (exportViewOpen) return; // skip while inside an export sub-view
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/table-exports?credentialId=${encodeURIComponent(credentialIdState)}`);
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled) setTableExports(Array.isArray(d.exports) ? d.exports : []);
      } catch { /* keep prior list */ }
    })();
    return () => { cancelled = true; };
  }, [credentialIdState, exportViewOpen]);

  // CDC syncs for the Overview "CDC syncs" section — re-fetches when returning
  // from the CDC sub-view so a freshly-created sync shows up (mirrors exports).
  useEffect(() => {
    if (!credentialIdState) { setCdcSyncs([]); return; }
    if (cdcViewOpen) return; // skip while inside the CDC sub-view
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/cdc-syncs?credentialId=${encodeURIComponent(credentialIdState)}`);
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled) setCdcSyncs(Array.isArray(d.syncs) ? d.syncs : []);
      } catch { /* keep prior list */ }
    })();
    return () => { cancelled = true; };
  }, [credentialIdState, cdcViewOpen]);

  // Media set syncs for the Overview "Media set syncs" container — re-fetches when
  // returning from the media-sync sub-view so a freshly-created sync shows up.
  useEffect(() => {
    if (!credentialIdState) { setMediaSyncs([]); return; }
    if (mediaSyncViewOpen) return; // skip while inside the media-sync sub-view
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/media-set-syncs?credentialId=${encodeURIComponent(credentialIdState)}`);
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled) setMediaSyncs(Array.isArray(d.syncs) ? d.syncs : []);
      } catch { /* keep prior list */ }
    })();
    return () => { cancelled = true; };
  }, [credentialIdState, mediaSyncViewOpen]);

  const handleDeleteCdcOverview = useCallback(async (id: string) => {
    setCdcSyncs((prev) => prev.filter((s) => s.id !== id)); // optimistic
    try { await fetch(`/api/cdc-syncs?id=${encodeURIComponent(id)}`, { method: 'DELETE' }); }
    catch { /* keep prior list */ }
  }, []);

  // Refetch the sync files list when another tab dispatches the rebirth event.
  useEffect(() => {
    const handler = () => { refreshSyncFiles(); };
    window.addEventListener('node:dataset-rebirth', handler);
    return () => window.removeEventListener('node:dataset-rebirth', handler);
  }, [refreshSyncFiles]);

  // ============================================================================
  // REFRESH RESOURCES
  // ============================================================================

  const refreshResources = useCallback(async () => {
    setIsLoading(true);
    const serviceId = integration.id;
    const isDatabase = integration.category === 'database';

    try {
      let fetched: SourceResource[] = [];

      if (isDatabase) {
        const credentialId = credentialIdRef.current;
        if (credentialId) {
          const tablesResp = await fetch(
            `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}&refresh=true`
          );
          if (tablesResp.ok) {
            const data = await tablesResp.json();
            fetched = (data.tables || []).map((t: any) => ({
              id: t.name, name: t.name,
              path: t.schema ? `${t.schema}.${t.name}` : t.name,
              size: t.estimatedRows != null ? `${Number(t.estimatedRows).toLocaleString()} rows` : '—',
              lastUpdated: t.columnsCount ? `${t.columnsCount} columns` : '—',
              type: 'table' as const,
            }));
          }
        }
      } else if (OAUTH_SERVICES.has(serviceId)) {
        const resp = await fetch(`/api/integrations/${serviceId}/resources?userId=${userId}`);
        if (resp.ok) {
          const data = await resp.json();
          const items = data.resources || data.items || (Array.isArray(data) ? data : []);
          fetched = items.map((item: any) => ({
            id: item.id || item.name, name: item.name || item.title || 'Resource',
            path: item.path || item.name || '/',
            size: item.size ? formatBytes(Number(item.size)) : '—',
            lastUpdated: item.updatedAt || item.modified || '—',
            type: 'file' as const,
          }));
        }
      }

      setResources(fetched);
    } catch (err: any) {
      console.error('[SourceDetail] Refresh failed:', err);
    } finally {
      setIsLoading(false);
    }
  }, [integration, userId]);

  // ============================================================================
  // AUTO-REFRESH: When Explore tab is active, silently poll source every 30s
  // ============================================================================

  useEffect(() => {
    if (activeTab !== 'explore') return;
    if (isLoading || isSyncing) return;

    const serviceId = integration.id;
    const isDatabase = integration.category === 'database';

    const silentRefresh = async () => {
      try {
        let fetched: SourceResource[] = [];

        if (isDatabase) {
          const credentialId = credentialIdRef.current;
          if (!credentialId) return;
          const resp = await fetch(
            `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}&refresh=true`
          );
          if (!resp.ok) return;
          const data = await resp.json();
          fetched = (data.tables || []).map((t: any) => ({
            id: t.name, name: t.name,
            path: t.schema ? `${t.schema}.${t.name}` : t.name,
            size: t.estimatedRows != null ? `${Number(t.estimatedRows).toLocaleString()} rows` : '—',
            lastUpdated: t.columnsCount ? `${t.columnsCount} columns` : '—',
            type: 'table' as const,
          }));
        } else if (OAUTH_SERVICES.has(serviceId)) {
          const resp = await fetch(`/api/integrations/${serviceId}/resources?userId=${userId}`);
          if (!resp.ok) return;
          const data = await resp.json();
          const items = data.resources || data.items || (Array.isArray(data) ? data : []);
          fetched = items.map((item: any) => ({
            id: item.id || item.name, name: item.name || item.title || 'Resource',
            path: item.path || item.name || '/',
            size: item.size ? formatBytes(Number(item.size)) : '—',
            lastUpdated: item.updatedAt || item.modified || '—',
            type: 'file' as const,
          }));
        }

        if (fetched.length > 0) {
          setResources(prev => {
            const prevIds = new Set(prev.map(r => r.id));
            const newIds = new Set(fetched.map(r => r.id));
            if (prev.length !== fetched.length ||
                fetched.some(r => !prevIds.has(r.id)) ||
                prev.some(r => !newIds.has(r.id))) {
              return fetched;
            }
            return prev;
          });
        }
      } catch {
        // Silent
      }
    };

    const intervalId = setInterval(silentRefresh, 30_000);
    return () => clearInterval(intervalId);
  }, [activeTab, isLoading, isSyncing, integration, userId]);

  // ============================================================================
  // CREATE SYNC
  // ============================================================================

  const handleCreateSync = useCallback(async (resourceIds: string[]) => {
    setIsSyncing(true);
    const selectedResources = resources.filter(r => resourceIds.includes(r.id));
    const serviceId = integration.id;

    // Optimistic placeholder syncs while we wait for the real sync file id
    const optimisticPath = resolvedOutputFolder?.folderPath
      || sourceFileMetadata?.location?.folderPath
      || `/Sources/${integration.name}/raw`;
    const newSyncs: SyncItem[] = selectedResources.map(r => ({
      id: r.id, name: r.name,
      path: optimisticPath,
      status: 'running' as const,
    }));

    toast.success(`Running ${newSyncs.length} sync${newSyncs.length !== 1 ? 's' : ''}`, {
      description: (<span>Sincronizando datos…{' '}
        <button onClick={() => setActiveTab('builds')} style={{
          background: 'none', border: 'none', color: '#fff', textDecoration: 'underline',
          cursor: 'pointer', fontWeight: 600, padding: 0, fontFamily: 'inherit', fontSize: 'inherit',
        }}>Open build details</button></span>),
      duration: 6000, style: { background: '#238551', color: '#fff', border: 'none' },
    });

    const now = new Date();
    setBuild({ id: `build-${Date.now().toString(36)}`, status: 'running', startedAt: now.toLocaleString(), endedAt: null, duration: '—', datasets: newSyncs });

    try {
      if (integration.category === 'database') {
        const credentialId = credentialIdRef.current;
        if (!credentialId) throw new Error('Missing credentialId');
        // Send the SCHEMA-QUALIFIED reference (`schema.table`), not the bare
        // name. The worker resolves these against multi-schema discovery, so a
        // qualified ref is unambiguous even when the same table name exists in
        // two schemas. `r.path` is `${schema}.${name}` for DB tables (falls back
        // to the bare name only when the source didn't report a schema).
        const tableNames = selectedResources.map(r => r.path || r.name);

        // Camino Z: PUT /tables creates a new project_files row of type='sync'
        // (no syncFileId in body → create). The server will derive outputFolder
        // from the source file's location if we don't pass one explicitly.
        //
        // Capa 1: NO hardcoded rowLimit. The server applies its DEFAULT_ROWS_PER_TABLE
        // (10K) when the field is omitted. Users who need different limits configure
        // them per-sync once the sync file exists.
        const resp = await fetch(`/api/integrations/${serviceId}/tables`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            credentialId,
            selectedTables: tableNames,
            // Pass current outputFolder if user has overridden via the picker;
            // otherwise the server uses the source file's location as default.
            ...(resolvedOutputFolder ? { outputFolder: resolvedOutputFolder } : {}),
            syncConfig: Object.fromEntries(tableNames.map(t => [t, {
              enabled: true, includeAggregations: true, includeSampleRows: true,
            }])),
          }),
        });
        if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `Sync failed`);

        const data = await resp.json();
        if (data.syncFileId) {
          console.log('[SourceDetail] Sync file created:', data.syncFileId);
          // Refresh sync files list so the new sync appears in the UI
          refreshSyncFiles();
        }

        await pollForCompletion(serviceId, credentialId, now, newSyncs, true);
        return;
      }
      finalizeBuild(now, newSyncs, true, true);
    } catch (err: any) {
      const failed = newSyncs.map(s => ({ ...s, status: 'failed' as const }));
      setSyncs(prev => {
        const ids = new Set(failed.map(s => s.id));
        return [...prev.filter(s => !ids.has(s.id)), ...failed];
      });
      setBuild(prev => prev ? { ...prev, status: 'failed', datasets: failed, error: { message: err?.message || 'The sync failed to run.' } } : null);
      setIsSyncing(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resources, integration, userId, resolvedOutputFolder, sourceFileMetadata, refreshSyncFiles]);

  // ============================================================================
  // HELPERS
  // ============================================================================

  const finalizeBuild = useCallback((
    startTime: Date,
    syncItems: SyncItem[],
    success: boolean,
    isNewSync = false,
    sidebarSyncIds?: string[],
    errorMessage?: string,
  ) => {
    const endTime = new Date();
    const secs = Math.round((endTime.getTime() - startTime.getTime()) / 1000);
    const status = success ? 'succeeded' : 'failed';
    const completed = syncItems.map(s => ({ ...s, status: status as 'succeeded' | 'failed' }));

    // ── Sidebar update ──
    //
    // Legacy path (sidebarSyncIds undefined): remove-then-insert by dataset
    // id. This is what handleCreateSync relies on — each SyncItem.id in that
    // path is a resource/table id (not yet a sync file id); the real sync
    // files are repopulated shortly after by refreshSyncFiles(), so the
    // transient entries we write here get overridden. Leaving the legacy
    // behaviour intact keeps handleCreateSync untouched.
    //
    // Explicit path (sidebarSyncIds provided): handleRunSync expands each
    // sync file into one SyncItem per table for the BuildView so the user
    // gets real per-dataset preview access. Those composite ids
    // (`${syncFileId}::${tableName}`) don't exist in the sidebar's state,
    // so the legacy replace-by-id would silently append fake rows. Instead
    // we update the sync files in place by their real sync file ids,
    // preserving the enrichment fields (schedule, row_count, last_sync_at,
    // projectId/folderId, …) that the sidebar relies on.
    if (sidebarSyncIds && sidebarSyncIds.length > 0) {
      const idSet = new Set(sidebarSyncIds);
      setSyncs(prev => prev.map(s => idSet.has(s.id)
        ? { ...s, status: status as 'succeeded' | 'failed' }
        : s,
      ));
    } else {
      setSyncs(prev => {
        const ids = new Set(completed.map(s => s.id));
        return [...prev.filter(s => !ids.has(s.id)), ...completed];
      });
    }

    setBuild(prev => prev ? {
      ...prev,
      status,
      endedAt: endTime.toLocaleString(),
      duration: `${secs}s`,
      datasets: completed,
      ...(success ? {} : { error: { message: errorMessage || 'The sync did not complete — the source connection may have dropped or the run failed on the worker.' } }),
    } : null);
    setIsSyncing(false);
    if (success) {
      onSyncComplete?.();
      // Broadcast: any other view that displays datasets (ObjectTypeView,
      // DatasetTab, DatasetDetailView, etc.) should refetch to reflect the
      // freshly synced data. Listening side is decoupled — each view
      // subscribes individually.
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('node:dataset-rebirth'));
      }
    }
  }, [onSyncComplete]);

  const pollForCompletion = useCallback(async (
    serviceId: string,
    credentialId: string,
    startTime: Date,
    syncItems: SyncItem[],
    isNewSync = false,
    sidebarSyncIds?: string[],
  ) => {
    let consecutiveErrors = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        const resp = await fetch(`/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}`);
        if (!resp.ok) { consecutiveErrors++; continue; }
        consecutiveErrors = 0;
        const data = await resp.json();
        if (data.lastSyncAt && new Date(data.lastSyncAt) >= startTime) {
          finalizeBuild(startTime, syncItems, true, isNewSync, sidebarSyncIds);
          return;
        }
      } catch {
        consecutiveErrors++;
        if (consecutiveErrors >= 5) {
          finalizeBuild(startTime, syncItems, false, isNewSync, sidebarSyncIds, 'Lost connection to the source while waiting for the sync to finish. The run may still be processing on the worker — refresh to check, or re-run the sync.');
          return;
        }
      }
    }
    // Timed out — mark as success (worker may still be processing in background)
    finalizeBuild(startTime, syncItems, true, isNewSync, sidebarSyncIds);
  }, [userId, finalizeBuild]);

  const credentialDisplay = useMemo(() => {
    const creds = sourceConfig.credentials;
    if (creds && Object.keys(creds).length > 0) return creds;
    if (credentialMeta) return credentialMeta;
    return {};
  }, [sourceConfig.credentials, credentialMeta]);

  // Resolve the real source path for display (Camino Z: source file location)
  const resolvedSourcePath = useMemo(() => {
    if (resolvedOutputFolder?.folderPath) return resolvedOutputFolder.folderPath;
    return `/Sources/${integration.name}/raw`;
  }, [resolvedOutputFolder, integration.name]);

  const resolvedFolderName = useMemo(() => {
    if (resolvedOutputFolder?.folderName) return resolvedOutputFolder.folderName;
    if (resolvedOutputFolder?.folderPath) {
      return resolvedOutputFolder.folderPath.split('/').filter(Boolean).pop() || 'Source';
    }
    return 'Project';
  }, [resolvedOutputFolder]);

  // ============================================================================
  // RENDER
  // ============================================================================

  if (openedDataset) {
    return (
      <DatasetDetailView
        dataset={openedDataset} userId={userId} sourceName={sourceConfig.sourceName}
        onBack={() => { setOpenedDataset(null); onSubViewChange?.(null); }}
      />
    );
  }

  if (cdcViewOpen) {
    return (
      <NewCDCSyncView
        userId={userId}
        serviceId={integration.id}
        credentialId={credentialIdState}
        sourceName={sourceConfig.sourceName}
        serviceName={integration.name}
        loadCdcFileId={cdcLoadFileId}
        onTitleChange={(label) => onSubViewChange?.({ label: label || 'New CDC sync' })}
        onSaved={() => { setCdcViewOpen(false); setCdcLoadFileId(null); setActiveTab('cdc-syncs'); onSubViewChange?.(null); }}
        onBack={() => { setCdcViewOpen(false); setCdcLoadFileId(null); onSubViewChange?.(null); }}
      />
    );
  }

  if (mediaSyncViewOpen) {
    return (
      <NewMediaSetSyncView
        userId={userId}
        serviceId={integration.id}
        credentialId={credentialIdState}
        sourceName={sourceConfig.sourceName}
        serviceName={integration.name}
        loadMediaSync={mediaSyncLoadRow}
        onTitleChange={(label) => onSubViewChange?.({ label: label || 'New media set sync' })}
        onBack={() => { setMediaSyncViewOpen(false); setMediaSyncLoadRow(null); onSubViewChange?.(null); }}
      />
    );
  }

  if (exportViewOpen) {
    return (
      <NewTableExportView
        userId={userId}
        serviceId={integration.id}
        credentialId={credentialIdState}
        sourceName={sourceConfig.sourceName}
        serviceName={integration.name}
        loadExportFileId={exportLoadFileId}
        onTitleChange={(label) => onSubViewChange?.({ label: label || 'New export' })}
        onBack={() => { setExportViewOpen(false); setExportLoadFileId(null); onSubViewChange?.(null); }}
      />
    );
  }


  // Helper: truncate sync name for table display
  const truncateSyncName = (name: string, max: number = 32) => {
    if (name.length <= max) return name;
    return name.substring(0, max) + '…';
  };

  const visibleTabs = TABS.filter(tab => {
    // REST API: only Overview / Connection settings / Webhooks.
    if (isRestapi) return RESTAPI_TABS.includes(tab.id);
    // Webhooks tab is REST-API-only; every other source hides it.
    if (tab.id === 'webhooks') return false;
    // CDC syncs only for CDC-capable relational sources.
    return tab.id !== 'cdc-syncs' || supportsCdc;
  });
  const selectedTabIndex = Math.max(0, visibleTabs.findIndex(t => t.id === activeTab));

  return (
    <div className={dstyles.container}>
      {!hideHeader && (
        <div className={dstyles.topBar}>
          <div className={dstyles.breadcrumb}>
            <button className={dstyles.breadcrumbLink} onClick={onBack}>Ingestion Pipeline</button>
            <span className={dstyles.breadcrumbSep}>›</span>
            <div className={dstyles.breadcrumbCurrent}>
              <div className={dstyles.sourceLogo}>
                <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain', transform: integration.id === 'azure' ? 'scale(1.8)' : undefined }} />
              </div>
              <span>{sourceConfig.sourceName} ({integration.name})</span>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB NAVIGATION ── */}
      <div className={dstyles.tabBarWrap}>
        <Tabs selectedIndex={selectedTabIndex} onChange={({ selectedIndex }: { selectedIndex: number }) => setActiveTab(visibleTabs[selectedIndex].id)}>
          <TabList aria-label="Source detail tabs">
            {visibleTabs.map(tab => (
              <Tab key={tab.id}>
                {tab.label}
                {tab.id === 'edit-syncs' && syncs.length > 0 ? ` (${syncs.length})` : ''}
              </Tab>
            ))}
          </TabList>
        </Tabs>
      </div>

      {/* ── TAB CONTENT ── */}
      <div className={dstyles.content}>

        {/* ══════════ OVERVIEW ══════════ */}
        {activeTab === 'overview' && (
          <div className={dstyles.overviewWrap}>

            {/* ─────────── Source capabilities. Each capability is a CONTAINER once it
                has items (rendered here, top-down); the ones still empty appear as
                capability cards under the "Explore source capabilities" heading below,
                which disappears once every capability is a container. ─────────── */}

            {/* REST API: egress/code capabilities only (no data-pull syncs/exports). */}
            {isRestapi && (
              <div className={dstyles.section}>
                <SectionHeader
                  title="Explore source capabilities"
                  description="To get the most value out of your data source, it can help to test out the full suite of its capabilities."
                />
                <CapabilityCard
                  icon={Webhook} iconColor="#8b8b96" title="Webhooks"
                  desc="Webhooks offer a method for making requests to systems outside of the platform. For instance, you can create a webhook that executes an HTTP request to an external server when a user clicks a button in an application."
                  actionLabel="+ New" onAction={() => setActiveTab('webhooks')}
                />
              </div>
            )}

            {!isRestapi && (<>
            {/* Batch syncs — container (when it has syncs) */}
            {syncs.length > 0 && (
              <div className={dstyles.section}>
                <SectionHeader title="Batch syncs" count={syncs.length} onNew={() => {}} description="Batch syncs allow scheduled snapshot or incremental syncs to datasets." />
                <TableContainer>
                  <div className={dstyles.tableWrap}>
                    <Table size="md">
                      <TableHead>
                        <TableRow>
                          <TableHeader>Name</TableHeader>
                          <TableHeader>Dataset</TableHeader>
                          <TableHeader>Build status</TableHeader>
                          <TableHeader>Next run</TableHeader>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {syncs.map(sync => (
                          <TableRow key={sync.id}>
                            <TableCell>
                              <button type="button" className={dstyles.linkBtn} onClick={() => handleFocusSyncFromOverview(sync.id)} title={`Configure ${sync.name}`}>
                                Sync for {truncateSyncName(sync.name)}
                              </button>
                            </TableCell>
                            <TableCell>
                              <span className={dstyles.cellName}>
                                {renderDatasetIcon(14, 'var(--cds-icon-secondary)')}
                                <span className={dstyles.cellNameText}>{truncateSyncName(sync.name)}</span>
                              </span>
                            </TableCell>
                            <TableCell>
                              <StatusBadge status={sync.status as RunStatus} meta={sync.status === 'succeeded' ? '1 of 1 job succeeded' : undefined} />
                            </TableCell>
                            <TableCell>
                              <NextRunTag>{sync.schedule?.enabled ? `${sync.schedule.interval}${sync.schedule.unit[0]}` : 'Manual'}</NextRunTag>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </TableContainer>
                <div className={dstyles.tableFooter}>
                  {syncs.filter(s => s.status === 'succeeded').length} of {syncs.length} job{syncs.length !== 1 ? 's' : ''} succeeded
                </div>
              </div>
            )}

            {/* Table exports — container (hidden for HubSpot + S3) */}
            {!isHubspot && !isS3 && tableExports.length > 0 && (
              <div className={dstyles.section}>
                <SectionHeader
                  title="Table exports" count={tableExports.length}
                  onNew={() => { setExportLoadFileId(null); setExportViewOpen(true); onSubViewChange?.({ label: 'New export' }); }}
                  description="Table exports allow you to write datasets with schemas to an external system."
                />
                <TableContainer>
                  <div className={dstyles.tableWrap}>
                    <Table size="md">
                      <TableHead>
                        <TableRow>
                          <TableHeader>Name</TableHeader>
                          <TableHeader>Exported dataset</TableHeader>
                          <TableHeader>Build status</TableHeader>
                          <TableHeader>Next run</TableHeader>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {tableExports.map((exp) => {
                          const st = exp.lastRun?.status as string | undefined;
                          const status: RunStatus = !st ? 'never-ran'
                            : st === 'succeeded' ? 'succeeded'
                            : (st === 'running' || st === 'queued') ? 'running'
                            : (st === 'failed' || st === 'cancelled') ? 'failed'
                            : 'pending';
                          const meta = status === 'succeeded' && typeof exp.lastRun?.rows_exported === 'number'
                            ? `${exp.lastRun.rows_exported.toLocaleString()} rows exported`
                            : status === 'failed' ? '0 of 1 jobs succeeded' : undefined;
                          return (
                            <TableRow key={exp.id}>
                              <TableCell>
                                <span className={dstyles.cellName}>
                                  <CloudUpload size={14} />
                                  <button type="button" className={dstyles.linkBtn}
                                    onClick={() => { setExportLoadFileId(exp.file_id); setExportViewOpen(true); onSubViewChange?.({ label: exp.name }); }}
                                    title={`Open ${exp.name}`}>{exp.name}</button>
                                </span>
                              </TableCell>
                              <TableCell>
                                <span className={dstyles.cellName}>
                                  {renderDatasetIcon(14, 'var(--cds-icon-secondary)')}
                                  <span className={dstyles.cellNameText}>{exp.dataset_name || '—'}</span>
                                </span>
                              </TableCell>
                              <TableCell><StatusBadge status={status} meta={meta} /></TableCell>
                              <TableCell><NextRunTag>{exp.nextRun || 'Manual'}</NextRunTag></TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </TableContainer>
              </div>
            )}

            {/* Media set syncs — container (S3 + media-capable sources, when non-empty) */}
            {isS3 && mediaSyncs.length > 0 && (
              <div className={dstyles.section}>
                <SectionHeader
                  title="Media set syncs" count={mediaSyncs.length}
                  onNew={() => { setMediaSyncLoadRow(null); setMediaSyncViewOpen(true); onSubViewChange?.({ label: 'New media set sync' }); }}
                  description="Media set syncs allow you to sync media items to a media set."
                />
                <TableContainer>
                  <div className={dstyles.tableWrap}>
                    <Table size="md">
                      <TableHead>
                        <TableRow>
                          <TableHeader>Name</TableHeader>
                          <TableHeader>Media set</TableHeader>
                          <TableHeader>Build status</TableHeader>
                          <TableHeader>Next run</TableHeader>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {mediaSyncs.map((s) => {
                          const sched = s.metadata?.media_sync?.schedule;
                          const scheduled = sched?.mode === 'scheduled';
                          const nextRun = scheduled
                            ? `Tomorrow at ${sched.at?.hour ?? '12'}:${sched.at?.minute ?? '00'} ${sched.at?.meridiem ?? 'AM'}`
                            : 'Manual';
                          return (
                            <TableRow key={s.id}>
                              <TableCell>
                                <span className={dstyles.cellName}>
                                  {renderIconByName('import', 14, '#8b949e')}
                                  <button type="button" className={dstyles.linkBtn}
                                    onClick={() => { setMediaSyncLoadRow(s); setMediaSyncViewOpen(true); onSubViewChange?.({ label: s.name }); }}
                                    title={`Open ${s.name}`}>{s.name}</button>
                                </span>
                              </TableCell>
                              <TableCell>
                                <span className={dstyles.cellName}>
                                  <MediaLibrary size={14} style={{ fill: '#2d72d2' }} />
                                  <button type="button" className={dstyles.linkBtn}
                                    onClick={() => openProjectFile(s, { navigateTo: (v) => navigateTo(v as any), trackRecent })}
                                    title={`Open ${s.name}`}>{s.name}</button>
                                </span>
                              </TableCell>
                              <TableCell><StatusBadge status="never-ran" /></TableCell>
                              <TableCell><NextRunTag accent={scheduled}>{nextRun}</NextRunTag></TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                </TableContainer>
              </div>
            )}

            {/* CDC syncs — container (CDC-capable relational sources) */}
            {supportsCdc && cdcSyncs.length > 0 && (
              <div className={dstyles.section}>
                <SectionHeader
                  title="CDC syncs" count={cdcSyncs.length}
                  onNew={() => { setCdcLoadFileId(null); setCdcViewOpen(true); onSubViewChange?.({ label: 'New CDC sync' }); }}
                  description="Change-data-capture syncs allow you to sync low latency changefeeds as streams."
                />
                <TableContainer>
                  <div className={dstyles.tableWrap}>
                    <Table size="md">
                      <TableHead>
                        <TableRow>
                          <TableHeader>Output dataset</TableHeader>
                          <TableHeader>Sync resource id</TableHeader>
                          <TableHeader>Actions</TableHeader>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {cdcSyncs.map((s) => (
                          <TableRow key={s.id}>
                            <TableCell>
                              <span className={dstyles.cellName}>
                                {renderDatasetIcon(14, 'var(--cds-icon-secondary)')}
                                <button type="button" className={dstyles.linkBtn} onClick={() => setActiveTab('cdc-syncs')} title="Open CDC syncs">
                                  {s.output_dataset_name || `"${s.table_schema}"."${s.table_name}"`}
                                </button>
                              </span>
                            </TableCell>
                            <TableCell>{s.sync_resource_id || ''}</TableCell>
                            <TableCell>
                              <button type="button" className={dstyles.deleteBtn} onClick={() => handleDeleteCdcOverview(s.id)}>Delete</button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </TableContainer>
              </div>
            )}

            {/* Explore source capabilities — the heading + the capability cards for the
                capabilities that don't have items yet. The heading stays while ≥1
                capability is still a card, and disappears once all are containers. */}
            {(syncs.length === 0 || (!isHubspot && !isS3 && tableExports.length === 0) || (supportsCdc && cdcSyncs.length === 0) || isS3) && (
              <div className={dstyles.section}>
                <SectionHeader
                  title="Explore source capabilities"
                  description="To get the most value out of your data source, it can help to test out the full suite of its capabilities."
                />

                {syncs.length === 0 && (
                  <CapabilityCard
                    icon={Renew} iconColor="#E07B39" title="Batch syncs"
                    desc="Batch syncs allow scheduled snapshot or incremental syncs to datasets."
                    actionLabel="+ New" onAction={() => setActiveTab('explore')}
                  />
                )}

                {!isHubspot && !isS3 && tableExports.length === 0 && (
                  <CapabilityCard
                    icon={CloudUpload} title="Table exports"
                    desc="Table exports allows exporting data from the platform to external systems using JDBC. This process necessitates providing a destination database, schema, and table."
                    actionLabel="+ New" onAction={() => { setExportLoadFileId(null); setExportViewOpen(true); onSubViewChange?.({ label: 'New export' }); }}
                  />
                )}

                {/* ── S3 (object/file store): File exports + Virtual tables + Media set
                    syncs replace the JDBC "Table exports" capability ── */}
                {isS3 && (<>
                  <CapabilityCard
                    icon={ExportIcon} iconColor="#5c7080" title="File exports"
                    desc="File export is the schema-less process of transferring data from the platform to external systems in batches. It's beneficial for synchronizing cleaned and transformed data with warehouses or data lakes. It's also helpful for exporting inference results or recording operational data."
                    actionLabel="Enable" disabled disabledTitle="File exports are not available for this source yet"
                  />
                  <CapabilityCard
                    icon={DataViewAlt} iconColor="#2d72d2" title="Virtual tables"
                    desc="Virtual tables enable you to query tables in supported data platforms without needing to store the data in a dataset first. They serve as pointers to tables in an external source system, abstracting the source system and storage formats."
                    actionLabel="+ New" onAction={() => toast.info('Virtual tables', { description: 'Coming soon for Amazon S3.' })}
                  />
                  {mediaSyncs.length === 0 && (
                    <CapabilityCard
                      icon={MediaLibrary} iconColor="#8b6bb1" title="Media set syncs"
                      desc="Media imports are created to handle large-scale, unstructured data such as audio, images, and PDFs. Ingestion Pipeline supports media synchronization from sources like Azure Blob Filesystem (ABFS), Amazon S3, and external transforms."
                      actionLabel="+ New" onAction={() => { setMediaSyncLoadRow(null); setMediaSyncViewOpen(true); onSubViewChange?.({ label: 'New media set sync' }); }}
                    />
                  )}
                </>)}

                {supportsCdc && cdcSyncs.length === 0 && (
                  <CapabilityCard
                    icon={Compare} iconColor="#2d72d2" title="CDC syncs"
                    desc="Change Data Capture (CDC) is a data integration pattern used commonly in enterprises to stream real-time updates from a relational database to other consumers."
                    actionLabel="+ New" onAction={() => { setCdcLoadFileId(null); setCdcViewOpen(true); onSubViewChange?.({ label: 'New CDC sync' }); }}
                  />
                )}
              </div>
            )}
            </>)}
          </div>
        )}

        {/* ══════════ CDC SYNCS (Change Data Capture stream configs) ══════════ */}
        {activeTab === 'cdc-syncs' && supportsCdc && (
          <CDCSyncsTab
            credentialId={credentialIdState}
            serviceId={integration.id}
            onCreate={() => { setCdcLoadFileId(null); setCdcViewOpen(true); onSubViewChange?.({ label: 'New CDC sync' }); }}
          />
        )}

        {/* ══════════ CONNECTION SETTINGS (v4.0: centered + real source path) ══════════ */}
        {activeTab === 'connection' && (
          <ConnectionSettingsTab
            sourceName={sourceConfig.sourceName}
            isDatabaseCategory={integration.category === 'database'}
            credentialDisplay={credentialDisplay}
            resolvedFolderName={resolvedFolderName}
            resolvedSourcePath={resolvedSourcePath}
            onNavigateToSourceFolder={handleNavigateToSourceFolder}
            resources={resources}
            isLoading={isLoading}
            onRefresh={refreshResources}
            credentialsUnverified={!!sourceFileMetadata?.unverified}
          />
        )}

        {/* ══════════ EDIT SYNCS (v4.0: new props) ══════════ */}
        {activeTab === 'edit-syncs' && (
          <EditSyncsTab
            syncs={syncs}
            userId={userId}
            credentialId={credentialIdRef.current}
            serviceType={integration.id}
            sourceLogo={integration.logo}
            sourceName={integration.name}
            onRunSync={handleRunSync}
            onSaveSchedule={handleSaveSchedule}
            initialFocusedSyncId={pendingFocusSyncId}
            onFocusConsumed={() => setPendingFocusSyncId(null)}
          />
        )}

        {activeTab === 'explore' && (
          <ExploreSourceTab
            serviceName={integration.name}
            serviceId={integration.id}
            resources={resources}
            isLoading={isLoading}
            outputFolder={resolvedOutputFolder?.folderPath || null}
            outputFolderInfo={resolvedOutputFolder || null}
            onOutputFolderChange={handleOutputFolderChange}
            onCreateSync={handleCreateSync}
            onRefresh={refreshResources}
            isSyncing={isSyncing}
            credentialId={credentialIdRef.current}
            userId={userId}
            credentialsUnverified={!!sourceFileMetadata?.unverified}
          />
        )}

        {activeTab === 'builds' && (
          <BuildView
            build={build}
            onOpenDataset={handleOpenDataset}
            warehousePath={warehousePath}
            errorHeadline="Sync failed"
            onExplain={async (err) => {
              const resp = await fetch('/api/syncs/explain', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ error: err.message, code: err.code, source: integration.name }),
              });
              if (!resp.ok) { const e = await resp.json().catch(() => ({})); throw new Error(e?.message || 'Explain failed'); }
              const d = await resp.json();
              return d?.explanation || '';
            }}
          />
        )}

        {activeTab === 'webhooks' && (
          <WebhooksTab
            credentialId={credentialIdState}
            userId={userId}
            domains={Array.isArray((sourceConfig.credentials as any)?.domains) ? (sourceConfig.credentials as any).domains : []}
            sourceName={sourceConfig.sourceName}
            sourceType={integration.name}
            onSubViewChange={onSubViewChange}
            subView={subView}
          />
        )}
      </div>
    </div>
  );
}

// ============================================================================
// UTILS
// ============================================================================

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}
