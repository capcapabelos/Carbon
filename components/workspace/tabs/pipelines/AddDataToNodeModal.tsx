'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { ArrowLeft, ChevronsRight, CloudUpload, Edit3, Search, X } from 'lucide-react';
import {
  IntegrationRegistry,
  type IntegrationDefinition,
} from '@/app/(app)/[slug]/integraciones/lib/registry';
import integrationsStyles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import ConnectionDetailsStep from '@/components/sources/newsource/ConnectionDetailsStep';
import WarehouseDestinationCard, { type WarehouseDestination } from '@/components/sources/newsource/WarehouseDestinationCard';
import ExploreSource, { type SourceResource } from '@/components/sources/explore/ExploreSource';
import styles from './addDataToNodeModal.module.css';
import type { PipelineRow } from './PipelinesTab';

interface Props {
  pipeline: PipelineRow;
  /** Where the modal opens. Defaults to 'select'.
   *   - 'configure': jump straight into the credentials editor.
   *   - 'explore':   jump into the tables/preview/sync-panel view. The
   *                  modal renders an inline error with a "Configure
   *                  source" CTA if no live credential can be reached. */
  initialView?: 'select' | 'configure' | 'explore';
  /** Pre-select an integration on mount. Required when initialView is
   *  'configure' or 'explore'. */
  initialIntegrationId?: string | null;
  /** Pre-fill the credentials editor — useful when the user revisits a
   *  source they already configured. */
  initialCredentials?: Record<string, any>;
  /** Skip the connect round-trip when entering explore: tables fetch
   *  directly against this credentialId. */
  initialCredentialId?: string | null;
  initialSourceFileId?: string | null;
  /** The canvas node this modal is editing — used by onSourceConnected to
   *  persist credentials/credentialId back on the node. */
  sourceNodeId?: string | null;
  onClose: () => void;
  /** Spawn a source artifact on the canvas. Fired the instant the user
   *  clicks "Import source" — the artifact is permanent: nothing the modal
   *  does afterwards (close, exit, confirm) removes it. */
  onAddSource?: (integration: IntegrationDefinition) => void;
  /** Persist the connect identifiers + the credentials snapshot back on
   *  the source node (so revisits don't see an empty editor). */
  onSourceConnected?: (payload: {
    credentialId: string;
    sourceFileId: string | null;
    credentials: Record<string, any>;
  }) => void;
  /** Fired once the syncs the user just kicked off finish (or time out
   *  on the polling loop). The host typically closes this modal and
   *  hands off to the per-source Import data picker so the user can
   *  drop the freshly-synced datasets onto the canvas. */
  onSyncComplete?: () => void;
}

type View = 'select' | 'configure' | 'explore';

interface OutputFolderInfo {
  projectId: string;
  folderId: string;
  folderPath: string;
}

function formatBytes(b: number): string {
  if (!b) return '—';
  if (b >= 1_073_741_824) return (b / 1_073_741_824).toFixed(1) + ' GB';
  if (b >= 1_048_576) return (b / 1_048_576).toFixed(1) + ' MB';
  if (b >= 1_024) return (b / 1_024).toFixed(1) + ' KB';
  return b + ' B';
}

function getProtocolLabel(integration: IntegrationDefinition): string {
  if (integration.category === 'database') {
    const dbProtocols: Record<string, string> = {
      oracle: 'JDBC',
      mysql: 'JDBC',
      postgresql: 'JDBC',
      supabase: 'REST API',
      sqlserver: 'JDBC',
      dynamodb: 'AWS SDK',
    };
    return dbProtocols[integration.id] || 'API';
  }
  if (['microsoft', 'calendar'].includes(integration.id)) return 'OAuth 2.0';
  return 'API Token';
}

function getOperationTags(integration: IntegrationDefinition): string[] {
  if (integration.category === 'database') {
    const tags = ['Batch syncs', 'Table exports'];
    if (integration.id !== 'dynamodb') tags.push('Use in code');
    return tags;
  }
  if (integration.category === 'communication') {
    const tags = ['Batch syncs', 'Webhooks'];
    if (integration.type === 'webhook') tags.push('Real-time');
    return tags;
  }
  if (integration.category === 'ecommerce') return ['Batch syncs', 'Table exports', 'Webhooks'];
  if (integration.category === 'crm') return ['Batch syncs', 'Table exports', 'Use in code'];
  if (integration.category === 'infrastructure') return ['Batch syncs', 'Use in code'];
  return ['Batch syncs'];
}

export default function AddDataToNodeModal({
  pipeline,
  initialView,
  initialIntegrationId,
  initialCredentials,
  initialCredentialId,
  initialSourceFileId,
  sourceNodeId,
  onClose,
  onAddSource,
  onSourceConnected,
  onSyncComplete,
}: Props) {
  const { user } = useUser();
  const userId = user?.id ?? '';

  const [view, setView] = useState<View>(
    (initialView === 'configure' || initialView === 'explore') && initialIntegrationId
      ? initialView
      : 'select',
  );
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(initialIntegrationId ?? null);
  const [credentials, setCredentials] = useState<Record<string, any>>(initialCredentials ?? {});
  // Warehouse destination (catalog + schema) where the synced tables land —
  // persisted to credential.metadata.warehouse_destination at connect so the
  // DatasetWriter stamps datasets.schema_id. Mirrors the new-source wizard so
  // "Import data to Node" is warehouse-addressed, not defaulted to main.default.
  const [warehouseDestination, setWarehouseDestination] = useState<WarehouseDestination | null>(null);

  // ── Explore-view state ────────────────────────────────
  const [credentialId, setCredentialId] = useState<string | null>(initialCredentialId ?? null);
  const [sourceFileId, setSourceFileId] = useState<string | null>(initialSourceFileId ?? null);
  const [resources, setResources] = useState<SourceResource[]>([]);
  const [resourcesLoading, setResourcesLoading] = useState(false);
  const [hasFetchedResources, setHasFetchedResources] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [outputFolderInfo, setOutputFolderInfo] = useState<OutputFolderInfo | null>(null);

  // While the build is in flight we cover the explore body with a centered
  // spinner card; on success the parent redirects to the per-source Import
  // picker so the user can drop the freshly-synced datasets.
  const [syncBuild, setSyncBuild] = useState<{ tableCount: number } | null>(null);

  const all = useMemo(
    () => IntegrationRegistry.getAll().filter((i) => i.id !== 'microsoft'),
    [],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = !q
      ? all
      : all.filter((i) =>
          i.name.toLowerCase().includes(q) ||
          i.description.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
        );
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [all, search]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleBackdropDown = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) onClose();
  };

  const selected = useMemo(
    () => (selectedId ? all.find((i) => i.id === selectedId) ?? null : null),
    [all, selectedId],
  );

  // ── Auto-fetch tables when the modal mounts directly at explore view
  //    with a known credentialId (Explore from the source-artifact menu).
  //    Skips the connect round-trip; if it ever fails we surface the
  //    "Source not configured" error UI on the next render.
  useEffect(() => {
    if (view !== 'explore') return;
    if (!selected || !credentialId) return;
    if (hasFetchedResources || resourcesLoading) return;
    let cancelled = false;
    (async () => {
      setResourcesLoading(true);
      try {
        await fetchTablesForCredential(selected.id, credentialId);
        if (!cancelled) setHasFetchedResources(true);
      } catch (e: any) {
        if (!cancelled) toast.error('Could not load source tables', { description: e?.message ?? 'Unknown error' });
      } finally {
        if (!cancelled) setResourcesLoading(false);
      }
    })();
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selected, credentialId]);

  const handleImportSource = () => {
    if (!selected) return;
    setCredentials({});
    // Spawn the artifact NOW. It is independent from the modal: nothing
    // we do after (exit, close, confirm) ever removes it.
    onAddSource?.(selected);
    setView('configure');
  };

  const handleExitConfiguration = () => {
    setView('select');
  };

  const fetchTablesForCredential = async (serviceId: string, credId: string) => {
    const tablesResp = await fetch(
      `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credId}&refresh=true`,
      { cache: 'no-store' },
    );
    if (!tablesResp.ok) {
      const err = await tablesResp.json().catch(() => ({}));
      throw new Error(err.error || `Failed to fetch tables (${tablesResp.status})`);
    }
    const data = await tablesResp.json();
    const items: any[] = data.tables || [];
    const fetched: SourceResource[] = items.map((t: any) => ({
      id: t.name,
      name: t.name,
      path: t.schema ? `${t.schema}.${t.name}` : t.name,
      size: t.estimatedRows != null ? `${Number(t.estimatedRows).toLocaleString()} rows` : '—',
      lastUpdated: t.columnsCount ? `${t.columnsCount} columns` : '—',
      type: 'table' as const,
    }));
    setResources(fetched);
  };

  const handleExploreAndCreate = async () => {
    if (!selected) return;
    setView('explore');
    setResourcesLoading(true);
    try {
      // Reuse the existing credential if the user already explored this
      // session. Otherwise POST /connect to mint one. Same shape as
      // SourceDetailView's database flow.
      let credId = credentialId;
      if (!credId) {
        const sourceName = `${selected.name} - ${new Date().toISOString().slice(0, 19)}Z`;
        const connectResp = await fetch(`/api/integrations/${selected.id}/connect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            credentials,
            sourceName,
            projectId: pipeline.project_id,
            // Warehouse destination (catalog + schema) → the connect endpoint
            // stamps credential.metadata.warehouse_destination so synced tables
            // land under the chosen coordinate. Null → DatasetWriter falls back
            // to main.default.
            warehouseCatalogId: warehouseDestination?.catalogId || null,
            warehouseSchemaId: warehouseDestination?.schemaId || null,
            warehouseCatalogName: warehouseDestination?.catalogName || null,
            warehouseSchemaName: warehouseDestination?.schemaName || null,
            // The connect endpoint creates the source file at the project
            // root when parentFolderId/folderPath are absent.
          }),
        });
        if (!connectResp.ok) {
          const err = await connectResp.json().catch(() => ({}));
          throw new Error(err.error || `Connection failed (${connectResp.status})`);
        }
        const connectData = await connectResp.json();
        credId = connectData.credentialId;
        if (!credId) throw new Error('Connect succeeded but returned no credentialId');
        setCredentialId(credId);
        const newSourceFileId = typeof connectData.sourceFileId === 'string'
          ? connectData.sourceFileId
          : null;
        if (newSourceFileId) setSourceFileId(newSourceFileId);
        // NB: keep outputFolderInfo null until the user explicitly picks one
        // in the SyncPanel. Pre-filling here would trick SyncPanel's
        // `hasOutputFolder` gate into enabling the Create sync button before
        // the user has chosen anywhere for the data to land.

        // Persist on the source node so future Explore/Configure visits
        // start with this connection wired in.
        onSourceConnected?.({
          credentialId: credId,
          sourceFileId: newSourceFileId,
          credentials,
        });
      }
      await fetchTablesForCredential(selected.id, credId);
      setHasFetchedResources(true);
    } catch (e: any) {
      toast.error('Could not connect to source', { description: e?.message ?? 'Unknown error' });
      setView('configure');
    } finally {
      setResourcesLoading(false);
    }
  };

  const handleRefreshResources = async () => {
    if (!selected || !credentialId) return;
    setResourcesLoading(true);
    try {
      await fetchTablesForCredential(selected.id, credentialId);
    } catch (e: any) {
      toast.error('Refresh failed', { description: e?.message ?? 'Unknown error' });
    } finally {
      setResourcesLoading(false);
    }
  };

  const handleOutputFolderChange = async (folder: OutputFolderInfo) => {
    setOutputFolderInfo(folder);
    if (!selected || !credentialId) return;

    // Persist on credential metadata so future opens of this source surface
    // the same folder selection — same shape as SourceDetailView.
    try {
      await fetch('/api/integrations/credential-metadata', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId,
          metadataUpdate: { output_folder: folder },
        }),
      });
    } catch {
      // Best-effort: if persistence fails the local state still holds the
      // selection for the in-flight sync call below.
    }

    // Move the project_files `source` row into the selected folder so the
    // source artifact, the sync row and the datasets share a parent.
    // Only meaningful when the folder is in the same project (project_id
    // is not in the PUT /api/projects allow-list).
    if (sourceFileId && folder.projectId === pipeline.project_id) {
      try {
        await fetch('/api/projects', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: sourceFileId,
            type: 'file',
            updates: { parent_id: folder.folderId || null },
          }),
        });
      } catch {
        // Same as above — non-fatal. The next time the user opens the
        // pipeline the source file will still resolve via credential id.
      }
    }
  };

  // Same polling shape as SourceDetailView.pollForCompletion — the
  // /tables GET surfaces the credential's lastSyncAt; once it's >= the
  // moment we kicked the sync off, the build is complete.
  const pollForSyncCompletion = async (
    serviceId: string,
    credId: string,
    startTime: Date,
  ): Promise<boolean> => {
    let consecutiveErrors = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const resp = await fetch(
          `/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credId}`,
          { cache: 'no-store' },
        );
        if (!resp.ok) { consecutiveErrors++; continue; }
        consecutiveErrors = 0;
        const data = await resp.json();
        if (data.lastSyncAt && new Date(data.lastSyncAt) >= startTime) return true;
      } catch {
        consecutiveErrors++;
        if (consecutiveErrors >= 5) return false;
      }
    }
    // Timed out — assume the worker is still chugging in the background.
    return true;
  };

  const handleCreateSync = async (resourceIds: string[]) => {
    if (!selected || !credentialId) return;
    if (resourceIds.length === 0) return;
    if (!outputFolderInfo) {
      toast.error('Select an output folder first');
      return;
    }
    const tableNames = resources.filter((r) => resourceIds.includes(r.id)).map((r) => r.name);
    setIsSyncing(true);
    setSyncBuild({ tableCount: tableNames.length });
    const startedAt = new Date();
    try {
      const resp = await fetch(`/api/integrations/${selected.id}/tables`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId,
          selectedTables: tableNames,
          // Pass outputFolder so the server places sync + datasets there;
          // mirrors SourceDetailView.handleCreateSync.
          ...(outputFolderInfo ? { outputFolder: outputFolderInfo } : {}),
          syncConfig: Object.fromEntries(tableNames.map((t) => [t, {
            enabled: true, includeAggregations: true, includeSampleRows: true,
          }])),
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.error || `Sync failed (${resp.status})`);
      }

      // Wait for the worker to advance lastSyncAt so the user gets the
      // import picker only after datasets actually exist.
      const ok = await pollForSyncCompletion(selected.id, credentialId, startedAt);
      if (!ok) {
        toast.error('Sync stalled', { description: 'We couldn’t confirm the sync finished — check the source again in a minute.' });
        return;
      }

      toast.success(`Synced ${tableNames.length} ${tableNames.length === 1 ? 'table' : 'tables'}`, {
        description: 'Opening the import picker for the new datasets.',
      });
      // Hand off to the parent — typically closes this modal and opens
      // the per-source SourceDataModal scoped to the same credentialId.
      onSyncComplete?.();
    } catch (e: any) {
      toast.error('Sync failed', { description: e?.message ?? 'Unknown error' });
    } finally {
      setIsSyncing(false);
      setSyncBuild(null);
    }
  };

  const handleCredentialChange = (field: string, value: any) => {
    setCredentials((prev) => ({ ...prev, [field]: value }));
  };

  const modal = (
    <div
      className={`${styles.backdrop} ${view === 'configure' ? styles.backdropConfigure : ''}`}
      onMouseDown={handleBackdropDown}
    >
      <div
        className={`${styles.shell} ${view === 'configure' ? styles.shellConfigure : ''}`}
        role="dialog"
        aria-label="Import data to Node"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <CloudUpload size={16} className={styles.headerIcon} />
          <span className={styles.headerTitle}>Import data to Node</span>
          <button type="button" className={styles.headerClose} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </header>

        {view === 'select' ? (
          <>
            <div className={styles.searchRow}>
              <Search size={14} className={styles.searchIcon} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search connector name or connector type"
                className={styles.searchInput}
                autoFocus
              />
            </div>

            <div className={styles.body}>
              {filtered.length === 0 ? (
                <div className={styles.empty}>
                  No connectors match &ldquo;{search}&rdquo;
                </div>
              ) : (
                <div className={integrationsStyles.sourceGrid}>
                  {filtered.map((integration) => {
                    const protocol = getProtocolLabel(integration);
                    const operations = getOperationTags(integration);
                    const isComingSoon = integration.isComingSoon;
                    const isSelected = selectedId === integration.id;
                    return (
                      <button
                        key={integration.id}
                        type="button"
                        className={[
                          integrationsStyles.sourceCard,
                          isComingSoon ? integrationsStyles.sourceCardDisabled : '',
                          isSelected ? styles.cardSelected : '',
                        ].filter(Boolean).join(' ')}
                        onClick={() => !isComingSoon && setSelectedId(integration.id)}
                        onDoubleClick={() => {
                          if (isComingSoon) return;
                          setSelectedId(integration.id);
                          setCredentials({});
                          onAddSource?.(integration);
                          setView('configure');
                        }}
                        disabled={isComingSoon}
                        aria-pressed={isSelected}
                      >
                        <div className={integrationsStyles.sourceCardHeader}>
                          <div className={integrationsStyles.sourceCardLogo}>
                            <Image
                              src={integration.logo}
                              alt={integration.name}
                              fill
                              style={{
                                objectFit: 'contain',
                                transform: integration.id === 'azure' ? 'scale(2.2)' : undefined,
                              }}
                            />
                          </div>
                          <div className={integrationsStyles.sourceCardNameLine}>
                            <span className={integrationsStyles.sourceCardName}>{integration.name}</span>
                            <span className={integrationsStyles.sourceCardProtocol}>({protocol})</span>
                          </div>
                          {integration.isBeta && (
                            <span className={integrationsStyles.sourceCardBadgeBeta}>BETA</span>
                          )}
                          {integration.isEnterprise && (
                            <span className={integrationsStyles.sourceCardBadgeExp}>ENTERPRISE</span>
                          )}
                          {isComingSoon && (
                            <span className={integrationsStyles.sourceCardBadgeExp}>COMING SOON</span>
                          )}
                        </div>
                        <div className={integrationsStyles.sourceCardOps}>
                          {operations.map((op) => (
                            <span key={op} className={integrationsStyles.sourceCardOpTag}>{op}</span>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <footer className={styles.footer}>
              <span className={styles.footerHint}>
                {selected ? `Selected: ${selected.name}` : 'Select a connector to continue'}
              </span>
              <button
                type="button"
                className={`${styles.confirmBtn} ${!selected ? styles.confirmBtnDisabled : ''}`}
                disabled={!selected}
                onClick={handleImportSource}
              >
                Import source
              </button>
            </footer>
          </>
        ) : view === 'configure' && selected ? (
          <>
            <div className={styles.configBody}>
              <div className={styles.configCenter}>
                <ConnectionDetailsStep
                  integrationId={selected.id}
                  serviceName={selected.name}
                  credentials={credentials}
                  onCredentialChange={handleCredentialChange}
                  userId={userId}
                />
                {/* Warehouse destination — where the synced tables land
                    (catalog.schema). Only on a fresh connect; on a revisit the
                    credential already carries its destination. */}
                {!credentialId && (
                  <div style={{ marginTop: 16 }}>
                    <WarehouseDestinationCard
                      value={warehouseDestination}
                      onChange={setWarehouseDestination}
                    />
                  </div>
                )}
              </div>
            </div>

            <footer className={styles.footer}>
              <button
                type="button"
                className={styles.exitBtn}
                onClick={handleExitConfiguration}
              >
                <ArrowLeft size={13} />
                <span>Exit configuration</span>
              </button>
              <span className={styles.footerSpacer} />
              {!credentialId && !(warehouseDestination?.catalogId && warehouseDestination?.schemaId) && (
                <span className={styles.footerHint} style={{ marginRight: 12 }}>
                  Pick a Warehouse destination to continue
                </span>
              )}
              <button
                type="button"
                className={`${styles.confirmBtn} ${!credentialId && !(warehouseDestination?.catalogId && warehouseDestination?.schemaId) ? styles.confirmBtnDisabled : ''}`}
                disabled={!credentialId && !(warehouseDestination?.catalogId && warehouseDestination?.schemaId)}
                onClick={handleExploreAndCreate}
              >
                <ChevronsRight size={13} />
                <span>Explore source and create syncs</span>
              </button>
            </footer>
          </>
        ) : view === 'explore' && selected ? (
          !credentialId && !resourcesLoading && !hasFetchedResources ? (
            <div className={styles.exploreErrorWrap}>
              <div className={styles.exploreErrorCard}>
                <div className={styles.exploreErrorIcon}>
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 9v4M12 17h.01" />
                    <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
                  </svg>
                </div>
                <h3 className={styles.exploreErrorTitle}>Source not configured</h3>
                <p className={styles.exploreErrorDesc}>
                  We couldn’t reach <strong>{selected.name}</strong>. Connect the source first
                  to explore its tables and create syncs.
                </p>
                <button
                  type="button"
                  className={styles.confirmBtn}
                  onClick={() => setView('configure')}
                >
                  <Edit3 size={13} />
                  <span>Configure source</span>
                </button>
              </div>
            </div>
          ) : (
            <div className={styles.exploreBody}>
              <ExploreSource
                serviceName={selected.name}
                serviceId={selected.id}
                resources={resources}
                isLoading={resourcesLoading}
                outputFolder={outputFolderInfo?.folderPath || null}
                outputFolderInfo={outputFolderInfo}
                onOutputFolderChange={handleOutputFolderChange}
                onCreateSync={handleCreateSync}
                onRefresh={handleRefreshResources}
                isSyncing={isSyncing}
                credentialId={credentialId}
                userId={userId}
              />
              {syncBuild && (
                <div className={styles.syncOverlay} aria-live="polite">
                  <div className={styles.syncCard}>
                    <div className={styles.syncSpinner} aria-hidden />
                    <div className={styles.syncTitle}>Building syncs…</div>
                    <div className={styles.syncSubtitle}>
                      Importing {syncBuild.tableCount} {syncBuild.tableCount === 1 ? 'table' : 'tables'} from {selected.name}.
                    </div>
                    <div className={styles.syncHint}></div>
                  </div>
                </div>
              )}
            </div>
          )
        ) : null}
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(modal, document.body);
}
