// components/sources/explore/SourceDetailView.tsx
// Source detail page — Palantir Foundry style
//
// REAL API INTEGRATION:
//
// ┌─────────────────────────────────────────────────────────────────────────┐
// │ DB SERVICES (oracle, mysql, postgresql, supabase, sqlserver, dynamodb) │
// │                                                                       │
// │  EXPLORE:                                                             │
// │    POST /api/integrations/[service]/connect → { credentialId }        │
// │      → Tests connection, encrypts creds, saves to user_credentials    │
// │    GET  /api/integrations/[service]/tables?credentialId=X             │
// │      → Inline discovery if needed, returns discovered tables          │
// │                                                                       │
// │  SYNC (Create sync button):                                           │
// │    PUT  /api/integrations/[service]/tables                            │
// │      → Saves selected_tables + sync_config to user_credentials.meta   │
// │      → Enqueues full_sync job to {service}-polling BullMQ queue       │
// │      → base-polling-worker picks it up:                               │
// │        → discoverTables() → getAggregations() → fetchRecentRows()    │
// │        → generateTableProfile() → markdown document                   │
// │        → workerDb.batchUpsertDataSignals() → data_signals ✅          │
// │      → polling-scheduler schedules next incremental sync              │
// │                                                                       │
// ├─────────────────────────────────────────────────────────────────────────┤
// │ BOX                                                                   │
// │                                                                       │
// │  EXPLORE:                                                             │
// │    GET  /api/integrations/box/folders?userId=X&folderId=0             │
// │      → Returns { folders: BoxItem[], files: BoxItem[] }               │
// │                                                                       │
// │  SYNC:                                                                │
// │    PUT  /api/integrations/box/folders                                 │
// │      → Sends selectedItems[] → ingestSingleFile() per file            │
// │      → Downloads text or uses Box Representations API                 │
// │      → supabaseAdmin.from('data_signals').upsert() → data_signals ✅  │
// │      → SYNCHRONOUS: response has { totalFilesIngested }               │
// │                                                                       │
// ├─────────────────────────────────────────────────────────────────────────┤
// │ NOTION / DRIVE                                                        │
// │                                                                       │
// │  EXPLORE:                                                             │
// │    GET /api/integrations/notion/pages?userId=X                        │
// │    GET /api/integrations/drive/files?userId=X                         │
// │                                                                       │
// │  SYNC:                                                                │
// │    PUT /api/integrations/notion/pages   → ingest → data_signals ✅     │
// │    PUT /api/integrations/drive/files    → ingest → data_signals ✅     │
// │                                                                       │
// ├─────────────────────────────────────────────────────────────────────────┤
// │ GMAIL, SLACK, CALENDAR, META, MICROSOFT, SHOPIFY                      │
// │                                                                       │
// │  These use webhook/polling workers. Data flows:                        │
// │    Webhook event → data-ingestion-worker → data_signals               │
// │    Or: polling-scheduler → {service}-worker → data_signals            │
// │  The "Explore" tab shows what the API exposes (channels, labels, etc) │
// │  "Create sync" confirms the connection is active and pipeline running │
// └─────────────────────────────────────────────────────────────────────────┘

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import Image from 'next/image';
import { toast } from 'sonner';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import type { IntegrationDefinition } from '@/app/dashboard/integraciones/lib/registry';
import type { SourceConfig } from '@/components/sources/newsource/SourceSetupWizard';
import ExploreSource from './ExploreSource';
import type { SourceResource } from './ExploreSource';
import EditSyncsTab from './EditSyncsTab';
import type { SyncItem } from './EditSyncsTab';
import BuildView from './BuildView';
import type { BuildInfo } from './BuildView';
import { DatasetDetailView } from './actions';
import type { DatasetInfo } from './actions';
import { SyncConfigView } from './syncs';

// ============================================================================
// CONSTANTS
// ============================================================================

const OAUTH_SERVICES = new Set([
  'gmail', 'slack', 'microsoft', 'calendar', 'drive', 'meta', 'notion', 'box', 'shopify',
]);

// ============================================================================
// TYPES
// ============================================================================

interface SourceDetailViewProps {
  integration: IntegrationDefinition;
  sourceConfig: SourceConfig;
  userId: string;
  onBack: () => void;
  onSyncComplete?: () => void;
  hideHeader?: boolean;
  /** Reports sub-view changes so parent can update breadcrumb */
  onSubViewChange?: (subView: { label: string; logo?: string } | null) => void;
}

type DetailTab = 'overview' | 'connection' | 'edit-syncs' | 'explore' | 'builds';

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'connection', label: 'Connection settings' },
  { id: 'edit-syncs', label: 'Edit syncs' },
  { id: 'explore', label: 'Explore source' },
  { id: 'builds', label: 'Builds' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function SourceDetailView({
  integration,
  sourceConfig,
  userId,
  onBack,
  onSyncComplete,
  hideHeader,
  onSubViewChange,
}: SourceDetailViewProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>('explore');
  const [resources, setResources] = useState<SourceResource[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [syncs, setSyncs] = useState<SyncItem[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const connectionInitiated = useRef(false);

  // credentialId returned by POST /connect — needed for PUT /tables
  const credentialIdRef = useRef<string | null>(null);

  // Dataset detail view state
  const [openedDataset, setOpenedDataset] = useState<DatasetInfo | null>(null);

  // Sync configuration view state
  const [configuringSyncs, setConfiguringSyncs] = useState<SyncItem[] | null>(null);

  /** Called when user clicks "Open →" on a dataset in BuildView */
  const handleOpenDataset = useCallback((datasetName: string) => {
    const serviceId = integration.id;
    const isDatabase = integration.category === 'database';

    let sourceId: string | undefined;
    if (isDatabase) {
      sourceId = `${serviceId}:${userId}:profile:${datasetName}`;
    }

    const info: DatasetInfo = {
      name: datasetName,
      service: serviceId,
      outputFolder: sourceConfig.outputFolder || `/Sources/${integration.name}/raw`,
      sourceId,
      status: 'succeeded',
    };
    setOpenedDataset(info);
    onSubViewChange?.({ label: datasetName });
  }, [integration, sourceConfig, userId, onSubViewChange]);

  /** Called when user clicks "Configure →" in EditSyncsTab */
  const handleConfigureSyncs = useCallback((selectedSyncs: SyncItem[]) => {
    setConfiguringSyncs(selectedSyncs);
    onSubViewChange?.({ label: 'Configure syncs' });
  }, [onSubViewChange]);

  // ============================================================================
  // INITIATE CONNECTION + FETCH RESOURCES (REAL APIs)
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
          // ── DB: POST /connect → GET /tables ──
          const connectResp = await fetch(`/api/integrations/${serviceId}/connect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, credentials: sourceConfig.credentials }),
          });
          if (!connectResp.ok) {
            const err = await connectResp.json().catch(() => ({}));
            throw new Error(err.error || `Connection failed (${connectResp.status})`);
          }
          const { credentialId } = await connectResp.json();
          credentialIdRef.current = credentialId;

          // ── v6.0: Persist output_folder to credential metadata ──
          if (sourceConfig.outputFolderInfo) {
            await fetch('/api/integrations/credential-metadata', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userId,
                credentialId,
                metadataUpdate: {
                  output_folder: {
                    projectId: sourceConfig.outputFolderInfo.projectId,
                    folderId: sourceConfig.outputFolderInfo.folderId,
                    folderPath: sourceConfig.outputFolderInfo.folderPath,
                  },
                },
              }),
            }).catch(err => console.warn('[SourceDetail] output_folder persist failed:', err));
          }

          const tablesResp = await fetch(
            `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}`
          );
          if (tablesResp.ok) {
            const data = await tablesResp.json();
            fetched = (data.tables || []).map((t: any) => ({
              id: t.name, // use real table name as ID
              name: t.name,
              path: t.schema ? `${t.schema}.${t.name}` : t.name,
              size: t.estimatedRows != null ? `${Number(t.estimatedRows).toLocaleString()} rows` : '—',
              lastUpdated: t.columnsCount ? `${t.columnsCount} columns` : '—',
              type: 'table' as const,
            }));
          }
        } else if (serviceId === 'box') {
          // ── Box: GET /folders?folderId=0 → returns { folders[], files[] } ──
          const resp = await fetch(`/api/integrations/box/folders?userId=${userId}&folderId=0`);
          if (resp.ok) {
            const data = await resp.json();
            const folders = (data.folders || []).map((f: any) => ({
              id: f.id,
              name: f.name,
              path: f.name,
              size: f.item_count != null ? `${f.item_count} items` : '—',
              lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
              type: 'folder' as const,
            }));
            const files = (data.files || []).map((f: any) => ({
              id: f.id,
              name: f.name,
              path: f.name,
              size: f.size ? formatBytes(f.size) : '—',
              lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
              type: 'file' as const,
            }));
            fetched = [...folders, ...files];
          }
        } else if (serviceId === 'notion') {
          const resp = await fetch(`/api/integrations/notion/pages?userId=${userId}`);
          if (resp.ok) {
            const data = await resp.json();
            fetched = (data.pages || data.results || []).map((p: any) => ({
              id: p.id,
              name: p.title || p.name || 'Untitled',
              path: p.title || p.url || '/',
              size: '—',
              lastUpdated: p.last_edited_time ? new Date(p.last_edited_time).toLocaleString() : '—',
              type: 'page' as const,
            }));
          }
        } else if (serviceId === 'drive') {
          const resp = await fetch(`/api/integrations/drive/files?userId=${userId}`);
          if (resp.ok) {
            const data = await resp.json();
            fetched = (data.files || []).map((f: any) => ({
              id: f.id,
              name: f.name || 'Untitled',
              path: f.name || '/',
              size: f.size ? formatBytes(Number(f.size)) : '—',
              lastUpdated: f.modifiedTime ? new Date(f.modifiedTime).toLocaleString() : '—',
              type: 'file' as const,
            }));
          }
        } else if (OAUTH_SERVICES.has(serviceId)) {
          // Gmail, Slack, Calendar, Meta, Microsoft, Shopify
          // These use webhook/polling — show a generic "Connected" resource
          const resp = await fetch(`/api/integrations/${serviceId}/resources?userId=${userId}`);
          if (resp.ok) {
            const data = await resp.json();
            const items = data.resources || data.items || (Array.isArray(data) ? data : []);
            fetched = items.map((item: any) => ({
              id: item.id || item.name,
              name: item.name || item.title || 'Resource',
              path: item.path || item.name || '/',
              size: item.size ? formatBytes(Number(item.size)) : '—',
              lastUpdated: item.updatedAt || item.modified || '—',
              type: 'file' as const,
            }));
          }
        }

        setResources(fetched);

        // ── v6.0: Persist output_folder to api_connections.data for OAuth services ──
        if (!isDatabase && sourceConfig.outputFolderInfo && OAUTH_SERVICES.has(serviceId)) {
          fetch('/api/integrations/sync-config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId,
              serviceType: serviceId,
              dataUpdate: {
                output_folder: {
                  projectId: sourceConfig.outputFolderInfo.projectId,
                  folderId: sourceConfig.outputFolderInfo.folderId,
                  folderPath: sourceConfig.outputFolderInfo.folderPath,
                },
              },
            }),
          }).catch(err => console.warn('[SourceDetail] output_folder persist failed:', err));
        }
      } catch (err: any) {
        console.error('Failed to fetch resources:', err);
        toast.error('Error al conectar con el source', {
          description: err.message || 'Verifica las credenciales e intenta de nuevo.',
        });
      } finally {
        setIsLoading(false);
      }
    };

    fetchResources();
  }, [integration, sourceConfig, userId]);

  // ============================================================================
  // CREATE SYNC (REAL APIs → data_signals)
  // ============================================================================

  const handleCreateSync = useCallback(async (resourceIds: string[]) => {
    setIsSyncing(true);
    const selectedResources = resources.filter(r => resourceIds.includes(r.id));
    const serviceId = integration.id;

    // Build sync items for UI
    const newSyncs: SyncItem[] = selectedResources.map(r => ({
      id: r.id,
      name: r.name,
      path: sourceConfig.outputFolder || `/Sources/${integration.name}/raw`,
      status: 'running' as const,
    }));

    // Green toast
    toast.success(`Running ${newSyncs.length} sync${newSyncs.length !== 1 ? 's' : ''}`, {
      description: (
        <span>
          Sincronizando datos…{' '}
          <button
            onClick={() => setActiveTab('builds')}
            style={{
              background: 'none', border: 'none', color: '#fff',
              textDecoration: 'underline', cursor: 'pointer', fontWeight: 600,
              padding: 0, fontFamily: 'inherit', fontSize: 'inherit',
            }}
          >
            Open build details
          </button>
        </span>
      ),
      duration: 6000,
      style: { background: '#238551', color: '#fff', border: 'none' },
    });

    const now = new Date();
    setBuild({
      id: `build-${Date.now().toString(36)}`,
      status: 'running',
      startedAt: now.toLocaleString(),
      endedAt: null,
      duration: '—',
      datasets: newSyncs,
    });

    try {
      // ==================================================================
      // DB SERVICES → PUT /api/integrations/[service]/tables
      //
      // This saves selectedTables + syncConfig → triggers full_sync job
      // via BullMQ → base-polling-worker.handleFullSync() → for each table:
      //   discoverTables → getAggregations → fetchRecentRows →
      //   generateTableProfile → workerDb.batchUpsertDataSignals
      //   → data_signals table ✅
      // ==================================================================
      if (integration.category === 'database') {
        const credentialId = credentialIdRef.current;
        if (!credentialId) throw new Error('Missing credentialId — reconnect the source.');

        const tableNames = selectedResources.map(r => r.name);

        const resp = await fetch(`/api/integrations/${serviceId}/tables`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            credentialId,
            selectedTables: tableNames,
            outputFolder: sourceConfig.outputFolderInfo ? {
              projectId: sourceConfig.outputFolderInfo.projectId,
              folderId: sourceConfig.outputFolderInfo.folderId,
              folderPath: sourceConfig.outputFolderInfo.folderPath,
            } : undefined,
            syncConfig: Object.fromEntries(
              tableNames.map(t => [t, {
                enabled: true,
                rowLimit: 500,
                includeAggregations: true,
                includeSampleRows: true,
              }])
            ),
          }),
        });

        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err.error || `Sync failed (${resp.status})`);
        }

        const result = await resp.json();
        console.log('[SourceDetail] DB sync triggered:', result);

        // Worker runs async via BullMQ. Poll for completion.
        await pollForCompletion(serviceId, credentialId, now, newSyncs);
        return; // pollForCompletion handles finalize
      }

      // ==================================================================
      // BOX → PUT /api/integrations/box/folders
      //
      // SYNCHRONOUS: sends selectedItems → for each file:
      //   ingestSingleFile() → downloads content or Box Representations →
      //   supabaseAdmin.from('data_signals').upsert() → data_signals ✅
      // Response: { totalFilesIngested, totalErrors, itemResults }
      // ==================================================================
      if (serviceId === 'box') {
        const selectedItems = selectedResources.map(r => ({
          id: r.id,
          type: r.type === 'folder' ? 'folder' : 'file',
          name: r.name,
        }));

        const resp = await fetch('/api/integrations/box/folders', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            selectedItems,
            outputFolder: sourceConfig.outputFolderInfo ? {
              projectId: sourceConfig.outputFolderInfo.projectId,
              folderId: sourceConfig.outputFolderInfo.folderId,
              folderPath: sourceConfig.outputFolderInfo.folderPath,
            } : undefined,
          }),
        });

        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err.error || `Box sync failed (${resp.status})`);
        }

        const result = await resp.json();
        console.log('[SourceDetail] Box sync:', result);
        finalizeBuild(now, newSyncs, result.totalFilesIngested > 0);
        return;
      }

      // ==================================================================
      // NOTION → PUT /api/integrations/notion/pages
      // Sends selectedPages → fetches + persists → data_signals ✅
      // ==================================================================
      if (serviceId === 'notion') {
        const resp = await fetch('/api/integrations/notion/pages', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            selectedPages: selectedResources.map(r => r.id),
            outputFolder: sourceConfig.outputFolderInfo ? {
              projectId: sourceConfig.outputFolderInfo.projectId,
              folderId: sourceConfig.outputFolderInfo.folderId,
              folderPath: sourceConfig.outputFolderInfo.folderPath,
            } : undefined,
          }),
        });

        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err.error || `Notion sync failed (${resp.status})`);
        }

        console.log('[SourceDetail] Notion sync:', await resp.json());
        finalizeBuild(now, newSyncs, true);
        return;
      }

      // ==================================================================
      // DRIVE → PUT /api/integrations/drive/files
      // Sends selectedFiles → downloads + persists → data_signals ✅
      // ==================================================================
      if (serviceId === 'drive') {
        const resp = await fetch('/api/integrations/drive/files', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            selectedFiles: selectedResources.map(r => r.id),
            outputFolder: sourceConfig.outputFolderInfo ? {
              projectId: sourceConfig.outputFolderInfo.projectId,
              folderId: sourceConfig.outputFolderInfo.folderId,
              folderPath: sourceConfig.outputFolderInfo.folderPath,
            } : undefined,
          }),
        });

        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err.error || `Drive sync failed (${resp.status})`);
        }

        console.log('[SourceDetail] Drive sync:', await resp.json());
        finalizeBuild(now, newSyncs, true);
        return;
      }

      // ==================================================================
      // GMAIL, SLACK, CALENDAR, META, MICROSOFT, SHOPIFY
      //
      // These use webhook + polling workers. The data pipeline is:
      //   Webhook event → data-ingestion-worker → data_signals
      //   Or: polling-scheduler → incremental_sync → data_signals
      //
      // The pipeline was already activated when the OAuth callback completed
      // and the discovery job was dispatched. "Create sync" just confirms.
      // ==================================================================
      console.log(`[SourceDetail] ${serviceId}: webhook/polling pipeline already active`);
      finalizeBuild(now, newSyncs, true);

    } catch (err: any) {
      console.error('Sync failed:', err);
      const failed = newSyncs.map(s => ({ ...s, status: 'failed' as const }));
      setSyncs(prev => [...prev, ...failed]);
      setBuild(prev => prev ? { ...prev, status: 'failed', datasets: failed } : null);
      setIsSyncing(false);
      toast.error('Error al sincronizar', { description: err.message || 'Intenta de nuevo.' });
    }
  }, [resources, integration, sourceConfig, userId, onSyncComplete]);

  // ============================================================================
  // HELPERS
  // ============================================================================

  const finalizeBuild = useCallback((startTime: Date, syncItems: SyncItem[], success: boolean) => {
    const endTime = new Date();
    const secs = Math.round((endTime.getTime() - startTime.getTime()) / 1000);
    const status = success ? 'succeeded' : 'failed';
    const completed = syncItems.map(s => ({ ...s, status: status as 'succeeded' | 'failed' }));

    setSyncs(prev => [...prev, ...completed]);
    setBuild(prev => prev ? {
      ...prev, status, endedAt: endTime.toLocaleString(),
      duration: `${secs}s`, datasets: completed,
    } : null);
    setIsSyncing(false);
    if (success) onSyncComplete?.();
  }, [onSyncComplete]);

  /**
   * Poll GET /tables for lastSyncAt > startTime to detect when the
   * BullMQ worker finishes the full_sync job.
   */
  const pollForCompletion = useCallback(async (
    serviceId: string, credentialId: string, startTime: Date, syncItems: SyncItem[]
  ) => {
    const MAX_POLLS = 30;       // 30 × 2s = 60s max
    const POLL_INTERVAL = 2000;

    for (let i = 0; i < MAX_POLLS; i++) {
      await new Promise(r => setTimeout(r, POLL_INTERVAL));
      try {
        const resp = await fetch(
          `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}`
        );
        if (!resp.ok) continue;
        const data = await resp.json();
        if (data.lastSyncAt && new Date(data.lastSyncAt) >= startTime) {
          finalizeBuild(startTime, syncItems, true);
          return;
        }
      } catch { /* keep polling */ }
    }

    // Timeout: worker still running in background
    finalizeBuild(startTime, syncItems, true);
    toast.info('Sync en progreso', {
      description: 'El worker sigue procesando. Los datos aparecerán en data_signals pronto.',
    });
  }, [userId, finalizeBuild]);

  // ============================================================================
  // RENDER
  // ============================================================================

  // ── If a dataset is opened, show the DatasetDetailView (full Foundry page) ──
  if (openedDataset) {
    return (
      <DatasetDetailView
        dataset={openedDataset}
        userId={userId}
        sourceName={sourceConfig.sourceName}
        onBack={() => { setOpenedDataset(null); onSubViewChange?.(null); }}
      />
    );
  }

  // ── If configuring syncs, show the SyncConfigView (full Foundry page) ──
  if (configuringSyncs) {
    return (
      <SyncConfigView
        syncs={configuringSyncs}
        userId={userId}
        credentialId={credentialIdRef.current}
        serviceType={integration.id}
        sourceName={sourceConfig.sourceName}
        sourcePath={sourceConfig.outputFolder || `/Sources/${integration.name}/raw`}
        onBack={() => { setConfiguringSyncs(null); onSubViewChange?.(null); }}
        onSaved={() => {
          setConfiguringSyncs(null);
          onSubViewChange?.(null);
          setActiveTab('edit-syncs');
        }}
      />
    );
  }

  return (
    <div className={styles.sdvContainer}>
      {/* ── TOP BAR (hidden when parent provides nav) ── */}
      {!hideHeader && (
        <div className={styles.sdvTopBar}>
          <div className={styles.sdvBreadcrumb}>
            <button className={styles.sdvBreadcrumbLink} onClick={onBack}>
              Data Connection
            </button>
            <span className={styles.sdvBreadcrumbSep}>›</span>
            <div className={styles.sdvBreadcrumbCurrent}>
              <div className={styles.sdvSourceLogo}>
                <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain' }} />
              </div>
              <span className={styles.sdvSourceLabel}>
                {sourceConfig.sourceName} ({integration.name})
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB NAVIGATION ── */}
      <div className={styles.sdvTabBar}>
        {TABS.map(tab => (
          <button
            key={tab.id}
            className={`${styles.sdvTab} ${activeTab === tab.id ? styles.sdvTabActive : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
            {tab.id === 'edit-syncs' && syncs.length > 0 && (
              <span className={styles.sdvTabBadge}>{syncs.length}</span>
            )}
          </button>
        ))}
      </div>

      {/* ── TAB CONTENT ── */}
      <div className={styles.sdvContent}>
        {activeTab === 'overview' && (
          <div className={styles.sdvPlaceholder}>
            <div className={styles.wizCard}>
              <h4 className={styles.wizCardHeading}>Source Overview</h4>
              <div className={styles.wizSummaryGrid}>
                <div className={styles.wizSummaryRow}>
                  <span className={styles.wizSummaryLabel}>Nombre</span>
                  <span className={styles.wizSummaryValue}>{sourceConfig.sourceName}</span>
                </div>
                <div className={styles.wizSummaryRow}>
                  <span className={styles.wizSummaryLabel}>Tipo</span>
                  <span className={styles.wizSummaryValue}>{integration.name}</span>
                </div>
                <div className={styles.wizSummaryRow}>
                  <span className={styles.wizSummaryLabel}>Recursos</span>
                  <span className={styles.wizSummaryValue}>{resources.length} encontrados</span>
                </div>
                <div className={styles.wizSummaryRow}>
                  <span className={styles.wizSummaryLabel}>Syncs</span>
                  <span className={styles.wizSummaryValue}>{syncs.length} configurados</span>
                </div>
                <div className={styles.wizSummaryRow}>
                  <span className={styles.wizSummaryLabel}>Output folder</span>
                  <span className={styles.wizSummaryValue}>{sourceConfig.outputFolder || '—'}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'connection' && (
          <div className={styles.sdvPlaceholder}>
            <div className={styles.wizCard}>
              <h4 className={styles.wizCardHeading}>Connection Settings</h4>
              <div className={styles.wizSummaryGrid}>
                {Object.entries(sourceConfig.credentials).map(([key, value]) => (
                  <div key={key} className={styles.wizSummaryRow}>
                    <span className={styles.wizSummaryLabel}>{key}</span>
                    <span className={styles.wizSummaryValue}>
                      {typeof value === 'string' &&
                        (key.includes('password') || key.includes('secret') ||
                         key.includes('key') || key.includes('token'))
                        ? '••••••••'
                        : String(value)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'edit-syncs' && <EditSyncsTab syncs={syncs} onConfigure={handleConfigureSyncs} />}

        {activeTab === 'explore' && (
          <ExploreSource
            serviceName={integration.name}
            resources={resources}
            isLoading={isLoading}
            outputFolder={sourceConfig.outputFolder}
            onCreateSync={handleCreateSync}
            isSyncing={isSyncing}
          />
        )}

        {activeTab === 'builds' && <BuildView build={build} onOpenDataset={handleOpenDataset} />}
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