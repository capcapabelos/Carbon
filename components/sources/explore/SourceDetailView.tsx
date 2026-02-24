// components/sources/explore/SourceDetailView.tsx
// Source detail page — Palantir Foundry style v4.0
//
// v4.0 CHANGES:
// - EditSyncsTab v3 integration: onRunSync, onSaveSchedule, userId, credentialId, serviceType props
// - Connection settings: centered content, real source location with clickable nav to Projects & Files
// - Overview: Batch syncs table with proper Foundry grid layout (fixed column alignment)
// - SyncSchedule type imported from EditSyncsTab
//
// v3.0 CHANGES (preserved):
// - existingCredentialId prop: skips POST /connect for existing sources
// - Foundry-style Overview tab: Batch syncs table + Explore source capabilities
// - Foundry-style Connection settings: sidebar nav + content panels
// - "Previewing source" tree in Connection details (right sidebar)
// - Default tab = 'overview' for existing sources

'use client';

import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import styles from '@/app/dashboard/integraciones/integrations.module.css';
import type { IntegrationDefinition } from '@/app/dashboard/integraciones/lib/registry';
import type { SourceConfig } from '@/components/sources/newsource/SourceSetupWizard';
import ExploreSource from './ExploreSource';
import type { SourceResource } from './ExploreSource';
import EditSyncsTab from './EditSyncsTab';
import type { SyncItem, SyncSchedule } from './EditSyncsTab';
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
  /** If set, this is an EXISTING source — skip POST /connect */
  existingCredentialId?: string | null;
  onBack: () => void;
  onSyncComplete?: () => void;
  hideHeader?: boolean;
  onSubViewChange?: (subView: { label: string; logo?: string } | null) => void;
  /** Current subView from parent — when set to null, close internal sub-views */
  subView?: { label: string; logo?: string } | null;
}

type DetailTab = 'overview' | 'connection' | 'edit-syncs' | 'explore' | 'builds';

const TABS: { id: DetailTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'connection', label: 'Connection settings' },
  { id: 'edit-syncs', label: 'Edit syncs' },
  { id: 'explore', label: 'Explore source' },
  { id: 'builds', label: 'Builds' },
];

type ConnSection = 'name-location' | 'connection-details' | 'export-config' | 'code-import' | 'output-folder';

const CONN_SECTIONS: { id: ConnSection; label: string }[] = [
  { id: 'name-location', label: 'Name and location' },
  { id: 'connection-details', label: 'Connection details' },
  { id: 'export-config', label: 'Export configuration' },
  { id: 'code-import', label: 'Code import configuration' },
  { id: 'output-folder', label: 'Output folder' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function SourceDetailView({
  integration,
  sourceConfig,
  userId,
  existingCredentialId,
  onBack,
  onSyncComplete,
  hideHeader,
  onSubViewChange,
  subView,
}: SourceDetailViewProps) {
  const isExisting = !!existingCredentialId;
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<DetailTab>(isExisting ? 'overview' : 'explore');
  const [resources, setResources] = useState<SourceResource[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [syncs, setSyncs] = useState<SyncItem[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const connectionInitiated = useRef(false);

  // credentialId — from existing prop or from POST /connect
  const credentialIdRef = useRef<string | null>(existingCredentialId || null);

  // Connection settings sidebar section
  const [connSection, setConnSection] = useState<ConnSection>('name-location');

  // Credential metadata (fetched for existing sources)
  const [credentialMeta, setCredentialMeta] = useState<Record<string, any> | null>(null);

  // Resolved output folder info (from sourceConfig or credential metadata)
  const [resolvedOutputFolder, setResolvedOutputFolder] = useState(sourceConfig.outputFolderInfo || null);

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
  const [configuringSyncs, setConfiguringSyncs] = useState<SyncItem[] | null>(null);

  // When parent clears subView (breadcrumb click), close internal sub-views
  useEffect(() => {
    if (subView === null) {
      setOpenedDataset(null);
      setConfiguringSyncs(null);
    }
  }, [subView]);

  // Previewing source — show/hide in Connection settings
  const [showPreview, setShowPreview] = useState(true);

  /** Called when user clicks "Open →" on a dataset in BuildView */
  const handleOpenDataset = useCallback((datasetName: string, datasetId?: string) => {
    const info: DatasetInfo = {
      name: datasetName,
      datasetId,
      service: integration.id,
      outputFolder: sourceConfig.outputFolder || `/Sources/${integration.name}/raw`,
      credentialId: credentialIdRef.current || undefined,
      status: 'succeeded',
    };
    setOpenedDataset(info);
    onSubViewChange?.({ label: datasetName });
  }, [integration, sourceConfig, onSubViewChange]);

  /** Called when user clicks "Configure →" in EditSyncsTab */
  const handleConfigureSyncs = useCallback((selectedSyncs: SyncItem[]) => {
    setConfiguringSyncs(selectedSyncs);
    onSubViewChange?.({ label: 'Configure syncs' });
  }, [onSubViewChange]);

  // ============================================================================
  // v4.0: handleRunSync — triggers sync from EditSyncsTab
  // ============================================================================

  const handleRunSync = useCallback(async (syncIds: string[]) => {
    if (!credentialIdRef.current) return;
    const serviceId = integration.id;

    if (integration.category === 'database') {
      const tableNames = syncIds.map(id => {
        const sync = syncs.find(s => s.id === id);
        const match = sync?.name?.match(/"([^"]+)"$/);
        return match ? match[1] : sync?.name || id;
      }).filter(Boolean);

      if (tableNames.length === 0) return;

      setIsSyncing(true);
      const now = new Date();
      const runningSyncs = syncs.filter(s => syncIds.includes(s.id))
        .map(s => ({ ...s, status: 'running' as const }));

      toast.success(`Running ${runningSyncs.length} sync${runningSyncs.length !== 1 ? 's' : ''}`, {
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
        const resp = await fetch(`/api/integrations/${serviceId}/tables`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            credentialId: credentialIdRef.current,
            selectedTables: tableNames,
            outputFolder: resolvedOutputFolder || sourceConfig.outputFolderInfo || undefined,
            syncConfig: Object.fromEntries(tableNames.map(t => [t, {
              enabled: true, rowLimit: 500,
              includeAggregations: true, includeSampleRows: true,
            }])),
          }),
        });

        if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || 'Sync failed');
        await pollForCompletion(serviceId, credentialIdRef.current!, now, runningSyncs);
      } catch (err: any) {
        const failed = runningSyncs.map(s => ({ ...s, status: 'failed' as const }));
        setSyncs(prev => prev.map(s => {
          const f = failed.find(fs => fs.id === s.id);
          return f || s;
        }));
        setBuild(prev => prev ? { ...prev, status: 'failed', datasets: failed } : null);
        setIsSyncing(false);
        toast.error('Sync failed', { description: err.message });
      }
    } else {
      handleCreateSync(syncIds);
    }
  }, [integration, syncs, userId, sourceConfig, resolvedOutputFolder]);

  // ============================================================================
  // v4.0: handleSaveSchedule — persists schedule via credential-metadata API
  // ============================================================================

  const handleSaveSchedule = useCallback(async (syncId: string, schedule: SyncSchedule) => {
    if (!credentialIdRef.current) return;

    let intervalMinutes: number;
    switch (schedule.unit) {
      case 'minutes': intervalMinutes = schedule.interval; break;
      case 'hours': intervalMinutes = schedule.interval * 60; break;
      case 'days': intervalMinutes = schedule.interval * 1440; break;
      default: intervalMinutes = 30;
    }

    try {
      await fetch('/api/integrations/credential-metadata', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          credentialId: credentialIdRef.current,
          metadataUpdate: {
            sync_schedule: {
              ...schedule,
              interval_minutes: intervalMinutes,
              updated_at: new Date().toISOString(),
            },
            adaptive_interval_minutes: intervalMinutes,
          },
        }),
      });

      setSyncs(prev => prev.map(s =>
        s.id === syncId ? { ...s, schedule } : s
      ));

      toast.success('Schedule saved', {
        description: schedule.enabled
          ? `Sync will run every ${schedule.interval} ${schedule.unit}`
          : 'Sync set to manual only',
      });
    } catch (err: any) {
      toast.error('Failed to save schedule', { description: err.message });
    }
  }, [userId]);

  // ============================================================================
  // v4.0: Navigate to Projects & Files at the source output folder
  // ============================================================================

  const handleNavigateToSourceFolder = useCallback(() => {
    const folder = resolvedOutputFolder || sourceConfig.outputFolderInfo;
    if (folder?.projectId) {
      // Navigate to the project + folder in Projects & Files
      const params = new URLSearchParams({ tab: 'projects', projectId: folder.projectId });
      if (folder.folderId) params.set('folderId', folder.folderId);
      router.push(`/dashboard?${params.toString()}`);
    } else if (sourceConfig.outputFolder) {
      // Fallback: just go to dashboard projects tab
      router.push('/dashboard?tab=projects');
    }
  }, [resolvedOutputFolder, sourceConfig, router]);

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
            const connectResp = await fetch(`/api/integrations/${serviceId}/connect`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userId, credentials: sourceConfig.credentials }),
            });
            if (!connectResp.ok) {
              const err = await connectResp.json().catch(() => ({}));
              throw new Error(err.error || `Connection failed (${connectResp.status})`);
            }
            const connectData = await connectResp.json();
            credentialId = connectData.credentialId;
            credentialIdRef.current = credentialId;

            // Persist output_folder for new sources
            if (sourceConfig.outputFolderInfo && credentialId) {
              await fetch('/api/integrations/credential-metadata', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  userId, credentialId,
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

              // For existing: populate syncs from ACTUAL datasets (not all tables)
              if (isExisting && credentialId) {
                try {
                  const dsResp = await fetch(`/api/datasets?userId=${userId}&credentialId=${credentialId}`);
                  if (dsResp.ok) {
                    const dsData = await dsResp.json();
                    const actualDatasets = dsData.datasets || [];
                    if (actualDatasets.length > 0) {
                      setSyncs(actualDatasets.map((d: any) => ({
                        id: d.id || d.name,
                        name: `"public"."${d.name}"`,
                        path: sourceConfig.outputFolder || `/Sources/${integration.name}/raw`,
                        status: d.status === 'error' ? 'failed' as const
                          : d.row_count > 0 ? 'succeeded' as const
                          : 'pending' as const,
                      })));
                    }
                  }
                } catch (err) {
                  console.warn('[SourceDetail] Failed to fetch datasets for syncs:', err);
                }
              }

              if (data.credential) setCredentialMeta(data.credential);
            }
          }
        } else if (serviceId === 'box') {
          const resp = await fetch(`/api/integrations/box/folders?userId=${userId}&folderId=0`);
          if (resp.ok) {
            const data = await resp.json();
            fetched = [
              ...(data.folders || []).map((f: any) => ({
                id: f.id, name: f.name, path: f.name,
                size: f.item_count != null ? `${f.item_count} items` : '—',
                lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
                type: 'folder' as const,
              })),
              ...(data.files || []).map((f: any) => ({
                id: f.id, name: f.name, path: f.name,
                size: f.size ? formatBytes(f.size) : '—',
                lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
                type: 'file' as const,
              })),
            ];
          }
        } else if (serviceId === 'notion') {
          const resp = await fetch(`/api/integrations/notion/pages?userId=${userId}`);
          if (resp.ok) {
            const data = await resp.json();
            fetched = (data.pages || data.results || []).map((p: any) => ({
              id: p.id, name: p.title || p.name || 'Untitled',
              path: p.title || p.url || '/', size: '—',
              lastUpdated: p.last_edited_time ? new Date(p.last_edited_time).toLocaleString() : '—',
              type: 'page' as const,
            }));
          }
        } else if (serviceId === 'drive') {
          const resp = await fetch(`/api/integrations/drive/files?userId=${userId}`);
          if (resp.ok) {
            const data = await resp.json();
            fetched = (data.files || []).map((f: any) => ({
              id: f.id, name: f.name || 'Untitled', path: f.name || '/',
              size: f.size ? formatBytes(Number(f.size)) : '—',
              lastUpdated: f.modifiedTime ? new Date(f.modifiedTime).toLocaleString() : '—',
              type: 'file' as const,
              mimeType: f.mimeType || undefined,
            }));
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

        // ── Read output_folder from credential/connection metadata for existing sources ──
        if (isExisting && !sourceConfig.outputFolderInfo) {
          try {
            if (isDatabase) {
              const cid = credentialIdRef.current;
              if (cid) {
                const metaResp = await fetch(`/api/integrations/credential-metadata?credentialId=${cid}&userId=${userId}`);
                if (metaResp.ok) {
                  const meta = await metaResp.json();
                  if (meta.output_folder?.projectId) {
                    setResolvedOutputFolder(meta.output_folder);
                  }
                }
              }
            } else {
              const connResp = await fetch(`/api/integrations/sync-config?userId=${userId}&serviceType=${serviceId}`);
              if (connResp.ok) {
                const connData = await connResp.json();
                const of = connData.output_folder || connData.connectionData?.output_folder;
                if (of?.projectId) {
                  setResolvedOutputFolder(of);
                }
              }
            }
          } catch (err) {
            console.warn('[SourceDetail] Failed to read output_folder:', err);
          }
        }

        // Persist output_folder for OAuth (new sources only)
        if (!isExisting && !isDatabase && sourceConfig.outputFolderInfo && OAUTH_SERVICES.has(serviceId)) {
          fetch('/api/integrations/sync-config', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId, serviceType: serviceId,
              dataUpdate: { output_folder: sourceConfig.outputFolderInfo },
            }),
          }).catch(err => console.warn('[SourceDetail] output_folder persist failed:', err));
        }

        // ── For existing OAuth sources: populate syncs from datasets table ──
        if (isExisting && !isDatabase && OAUTH_SERVICES.has(serviceId)) {
          try {
            const dsResp = await fetch(`/api/datasets?userId=${userId}&service=${serviceId}`);
            if (dsResp.ok) {
              const dsData = await dsResp.json();
              const actualDatasets = dsData.datasets || [];
              if (actualDatasets.length > 0) {
                setSyncs(actualDatasets.map((d: any) => ({
                  id: d.id,
                  name: d.display_name || d.name,
                  path: sourceConfig.outputFolder || `/Sources/${integration.name}/raw`,
                  status: d.status === 'error' ? 'failed' as const
                    : d.row_count > 0 ? 'succeeded' as const
                    : 'pending' as const,
                })));
              }
            }
          } catch (err) {
            console.warn('[SourceDetail] Failed to fetch OAuth datasets for syncs:', err);
          }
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
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [integration, sourceConfig, userId, isExisting]);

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
      } else if (serviceId === 'box') {
        const resp = await fetch(`/api/integrations/box/folders?userId=${userId}&folderId=0`);
        if (resp.ok) {
          const data = await resp.json();
          fetched = [
            ...(data.folders || []).map((f: any) => ({
              id: f.id, name: f.name, path: f.name,
              size: f.item_count != null ? `${f.item_count} items` : '—',
              lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
              type: 'folder' as const,
            })),
            ...(data.files || []).map((f: any) => ({
              id: f.id, name: f.name, path: f.name,
              size: f.size ? formatBytes(f.size) : '—',
              lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
              type: 'file' as const,
            })),
          ];
        }
      } else if (serviceId === 'notion') {
        const resp = await fetch(`/api/integrations/notion/pages?userId=${userId}`);
        if (resp.ok) {
          const data = await resp.json();
          fetched = (data.pages || data.results || []).map((p: any) => ({
            id: p.id, name: p.title || p.name || 'Untitled',
            path: p.title || p.url || '/', size: '—',
            lastUpdated: p.last_edited_time ? new Date(p.last_edited_time).toLocaleString() : '—',
            type: 'page' as const,
          }));
        }
      } else if (serviceId === 'drive') {
        const resp = await fetch(`/api/integrations/drive/files?userId=${userId}`);
        if (resp.ok) {
          const data = await resp.json();
          fetched = (data.files || []).map((f: any) => ({
            id: f.id, name: f.name || 'Untitled', path: f.name || '/',
            size: f.size ? formatBytes(Number(f.size)) : '—',
            lastUpdated: f.modifiedTime ? new Date(f.modifiedTime).toLocaleString() : '—',
            type: 'file' as const, mimeType: f.mimeType || undefined,
          }));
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
      toast.success(`Refreshed: ${fetched.length} resource${fetched.length !== 1 ? 's' : ''} found`);
    } catch (err: any) {
      console.error('[SourceDetail] Refresh failed:', err);
      toast.error('Failed to refresh resources');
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
        } else if (serviceId === 'box') {
          const resp = await fetch(`/api/integrations/box/folders?userId=${userId}&folderId=0`);
          if (!resp.ok) return;
          const data = await resp.json();
          fetched = [
            ...(data.folders || []).map((f: any) => ({
              id: f.id, name: f.name, path: f.name,
              size: f.item_count != null ? `${f.item_count} items` : '—',
              lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
              type: 'folder' as const,
            })),
            ...(data.files || []).map((f: any) => ({
              id: f.id, name: f.name, path: f.name,
              size: f.size ? formatBytes(f.size) : '—',
              lastUpdated: f.modified_at ? new Date(f.modified_at).toLocaleString() : '—',
              type: 'file' as const,
            })),
          ];
        } else if (serviceId === 'notion') {
          const resp = await fetch(`/api/integrations/notion/pages?userId=${userId}`);
          if (!resp.ok) return;
          const data = await resp.json();
          fetched = (data.pages || data.results || []).map((p: any) => ({
            id: p.id, name: p.title || p.name || 'Untitled',
            path: p.title || p.url || '/', size: '—',
            lastUpdated: p.last_edited_time ? new Date(p.last_edited_time).toLocaleString() : '—',
            type: 'page' as const,
          }));
        } else if (serviceId === 'drive') {
          const resp = await fetch(`/api/integrations/drive/files?userId=${userId}`);
          if (!resp.ok) return;
          const data = await resp.json();
          fetched = (data.files || []).map((f: any) => ({
            id: f.id, name: f.name || 'Untitled', path: f.name || '/',
            size: f.size ? formatBytes(Number(f.size)) : '—',
            lastUpdated: f.modifiedTime ? new Date(f.modifiedTime).toLocaleString() : '—',
            type: 'file' as const, mimeType: f.mimeType || undefined,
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
    const newSyncs: SyncItem[] = selectedResources.map(r => ({
      id: r.id, name: r.name,
      path: sourceConfig.outputFolder || `/Sources/${integration.name}/raw`,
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
        const tableNames = selectedResources.map(r => r.name);
        const resp = await fetch(`/api/integrations/${serviceId}/tables`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId, credentialId, selectedTables: tableNames,
            outputFolder: resolvedOutputFolder || sourceConfig.outputFolderInfo || undefined,
            syncConfig: Object.fromEntries(tableNames.map(t => [t, { enabled: true, rowLimit: 500, includeAggregations: true, includeSampleRows: true }])),
          }),
        });
        if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `Sync failed`);
        await pollForCompletion(serviceId, credentialId, now, newSyncs);
        return;
      }
      if (serviceId === 'box') {
        const resp = await fetch('/api/integrations/box/folders', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, selectedItems: selectedResources.map(r => ({ id: r.id, type: r.type === 'folder' ? 'folder' : 'file', name: r.name })), outputFolder: resolvedOutputFolder || sourceConfig.outputFolderInfo || undefined }),
        });
        if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `Box sync failed`);
        finalizeBuild(now, newSyncs, (await resp.json()).totalFilesIngested > 0);
        return;
      }
      if (serviceId === 'notion') {
        const resp = await fetch('/api/integrations/notion/pages', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, selectedPages: selectedResources.map(r => ({ id: r.id, title: r.name, type: 'page' })), outputFolder: resolvedOutputFolder || sourceConfig.outputFolderInfo || undefined }),
        });
        if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `Notion sync failed`);
        finalizeBuild(now, newSyncs, true); return;
      }
      if (serviceId === 'drive') {
        const resp = await fetch('/api/integrations/drive/files', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, selectedFiles: selectedResources.map(r => ({ id: r.id, name: r.name, mimeType: r.mimeType || 'application/octet-stream' })), outputFolder: resolvedOutputFolder || sourceConfig.outputFolderInfo || undefined }),
        });
        if (!resp.ok) throw new Error((await resp.json().catch(() => ({}))).error || `Drive sync failed`);
        const driveResult = await resp.json();
        const itemResults = driveResult.itemResults as Array<{ id: string; title: string; success: boolean }> | undefined;
        if (itemResults) {
          const updatedSyncs = newSyncs.map(s => {
            const match = itemResults.find(r => r.id === s.id || r.title === s.name);
            return { ...s, status: (match?.success ? 'succeeded' : 'failed') as 'succeeded' | 'failed' };
          });
          const anyOk = updatedSyncs.some(s => s.status === 'succeeded');
          finalizeBuild(now, updatedSyncs, anyOk);
        } else {
          finalizeBuild(now, newSyncs, (driveResult.filesIngested || 0) > 0);
        }
        return;
      }
      finalizeBuild(now, newSyncs, true);
    } catch (err: any) {
      const failed = newSyncs.map(s => ({ ...s, status: 'failed' as const }));
      setSyncs(prev => [...prev, ...failed]);
      setBuild(prev => prev ? { ...prev, status: 'failed', datasets: failed } : null);
      setIsSyncing(false);
      toast.error('Error al sincronizar', { description: err.message });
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
    setBuild(prev => prev ? { ...prev, status, endedAt: endTime.toLocaleString(), duration: `${secs}s`, datasets: completed } : null);
    setIsSyncing(false);
    if (success) onSyncComplete?.();
  }, [onSyncComplete]);

  const pollForCompletion = useCallback(async (serviceId: string, credentialId: string, startTime: Date, syncItems: SyncItem[]) => {
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 2000));
      try {
        const resp = await fetch(`/api/integrations/${serviceId}/tables?userId=${userId}&credentialId=${credentialId}`);
        if (!resp.ok) continue;
        const data = await resp.json();
        if (data.lastSyncAt && new Date(data.lastSyncAt) >= startTime) { finalizeBuild(startTime, syncItems, true); return; }
      } catch { /* keep polling */ }
    }
    finalizeBuild(startTime, syncItems, true);
    toast.info('Sync en progreso', { description: 'El worker sigue procesando.' });
  }, [userId, finalizeBuild]);

  // Group resources by schema for tree display
  const resourceTree = useMemo(() => {
    const tree: Record<string, SourceResource[]> = {};
    resources.forEach(r => {
      const parts = r.path.split('.');
      const schema = parts.length > 1 ? parts[0] : 'public';
      if (!tree[schema]) tree[schema] = [];
      tree[schema].push(r);
    });
    return tree;
  }, [resources]);

  const credentialDisplay = useMemo(() => {
    const creds = sourceConfig.credentials;
    if (creds && Object.keys(creds).length > 0) return creds;
    if (credentialMeta) return credentialMeta;
    return {};
  }, [sourceConfig.credentials, credentialMeta]);

  // v4.0: Resolve the real source path for display
  const resolvedSourcePath = useMemo(() => {
    const folder = resolvedOutputFolder || sourceConfig.outputFolderInfo;
    if (folder?.folderPath) return folder.folderPath;
    return sourceConfig.outputFolder || `/Sources/${integration.name}/raw`;
  }, [resolvedOutputFolder, sourceConfig, integration.name]);

  const resolvedFolderName = useMemo(() => {
    const folder = resolvedOutputFolder || sourceConfig.outputFolderInfo;
    if (folder?.folderName) return folder.folderName;
    if (folder?.folderPath) return folder.folderPath.split('/').filter(Boolean).pop() || 'Source';
    return sourceConfig.outputFolder ? sourceConfig.outputFolder.split('/').filter(Boolean).pop() : 'Project';
  }, [resolvedOutputFolder, sourceConfig]);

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

  if (configuringSyncs) {
    return (
      <SyncConfigView
        syncs={configuringSyncs} userId={userId} credentialId={credentialIdRef.current}
        serviceType={integration.id} sourceName={sourceConfig.sourceName}
        sourcePath={sourceConfig.outputFolder || `/Sources/${integration.name}/raw`}
        onBack={() => { setConfiguringSyncs(null); onSubViewChange?.(null); }}
        onSaved={() => { setConfiguringSyncs(null); onSubViewChange?.(null); setActiveTab('edit-syncs'); }}
      />
    );
  }

  // Helper: truncate sync name for table display
  const truncateSyncName = (name: string, max: number = 32) => {
    if (name.length <= max) return name;
    return name.substring(0, max) + '…';
  };

  return (
    <div className={styles.sdvContainer}>
      {!hideHeader && (
        <div className={styles.sdvTopBar}>
          <div className={styles.sdvBreadcrumb}>
            <button className={styles.sdvBreadcrumbLink} onClick={onBack}>Data Connection</button>
            <span className={styles.sdvBreadcrumbSep}>›</span>
            <div className={styles.sdvBreadcrumbCurrent}>
              <div className={styles.sdvSourceLogo}>
                <Image src={integration.logo} alt={integration.name} fill style={{ objectFit: 'contain' }} />
              </div>
              <span className={styles.sdvSourceLabel}>{sourceConfig.sourceName} ({integration.name})</span>
            </div>
          </div>
        </div>
      )}

      {/* ── TAB NAVIGATION ── */}
      <div className={styles.sdvTabBar}>
        {TABS.map(tab => (
          <button key={tab.id}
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

        {/* ══════════ OVERVIEW (v4.0: Foundry-style Batch syncs table) ══════════ */}
        {activeTab === 'overview' && (
          <div className={styles.sdvPlaceholder} style={{ maxWidth: 1100, margin: '0 auto', width: '100%' }}>

            {/* Batch syncs */}
            <div style={{ marginBottom: 40 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                <h3 style={{ fontSize: 17, fontWeight: 700, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                  Batch syncs
                  {syncs.length > 0 && (
                    <span style={{ fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 8, background: '#e1e8ed', color: '#5c7080' }}>{syncs.length}</span>
                  )}
                </h3>
                <button className={styles.newSourceBtn} style={{ fontSize: 12, padding: '5px 14px' }}>
                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><line x1="8" y1="2" x2="8" y2="14" /><line x1="2" y1="8" x2="14" y2="8" /></svg>
                  New
                </button>
              </div>
              <p style={{ fontSize: 13, color: '#5c7080', margin: '0 0 14px' }}>
                Batch syncs allow scheduled snapshot or incremental syncs to datasets.
              </p>

              {/* ── v4.0: Proper Foundry table grid with fixed column widths ── */}
              <div className={styles.wizCard} style={{ padding: 0, overflow: 'hidden' }}>
                {/* Table header */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: 'minmax(220px, 1.2fr) minmax(200px, 1.2fr) minmax(180px, 1fr) 100px',
                  padding: '10px 20px',
                  fontSize: 12,
                  fontWeight: 600,
                  color: '#5c7080',
                  borderBottom: '1px solid #dce0e5',
                  background: '#f7f8fa',
                  gap: 12,
                }}>
                  <span>Name</span>
                  <span>Dataset</span>
                  <span>Build status</span>
                  <span>Next run</span>
                </div>

                {/* Table body */}
                {syncs.length === 0 ? (
                  <div style={{ padding: '28px 20px', textAlign: 'center', color: '#8a9ba8', fontSize: 13 }}>
                    No syncs configured yet. Use Explore source to add resources.
                  </div>
                ) : (
                  <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                    {syncs.map(sync => (
                      <div key={sync.id} style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(220px, 1.2fr) minmax(200px, 1.2fr) minmax(180px, 1fr) 100px',
                        padding: '12px 20px',
                        fontSize: 13,
                        alignItems: 'center',
                        borderBottom: '1px solid #eff1f3',
                        gap: 12,
                      }}>
                        {/* Name */}
                        <span style={{ color: '#2d72d2', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          Sync for {truncateSyncName(sync.name)}
                        </span>

                        {/* Dataset */}
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="#5c7080" style={{ flexShrink: 0 }}><rect x="2" y="3" width="20" height="18" rx="2" /></svg>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{truncateSyncName(sync.name)}</span>
                        </span>

                        {/* Build status */}
                        <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {sync.status === 'succeeded' && (
                              <>
                                <svg width="14" height="14" viewBox="0 0 24 24" style={{ flexShrink: 0 }}><circle cx="12" cy="12" r="10" fill="#238551" /><polyline points="8 12 11 15 16 9" fill="none" stroke="#fff" strokeWidth="2" /></svg>
                                <span style={{ color: '#238551', fontWeight: 500 }}>Succeeded</span>
                              </>
                            )}
                            {sync.status === 'running' && <span style={{ color: '#2d72d2', fontWeight: 500 }}>Running…</span>}
                            {sync.status === 'failed' && <span style={{ color: '#cd4246', fontWeight: 500 }}>Failed</span>}
                            {sync.status === 'pending' && <span style={{ color: '#8a9ba8' }}>Pending</span>}
                          </span>
                          {sync.status === 'succeeded' && (
                            <span style={{ fontSize: 11, color: '#8a9ba8' }}>1 of 1 job succeeded</span>
                          )}
                        </span>

                        {/* Next run */}
                        <span style={{
                          fontSize: 11.5, padding: '3px 10px', borderRadius: 3,
                          background: '#e8ecf0', color: '#5c7080', width: 'fit-content',
                          fontWeight: 500, border: '1px solid #d8dde4',
                        }}>
                          {sync.schedule?.enabled ? `${sync.schedule.interval}${sync.schedule.unit[0]}` : 'Manual'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Footer */}
                {syncs.length > 0 && (
                  <div style={{ padding: '8px 20px', fontSize: 12, color: '#8a9ba8', borderTop: '1px solid #eff1f3' }}>
                    {syncs.filter(s => s.status === 'succeeded').length} of {syncs.length} job{syncs.length !== 1 ? 's' : ''} succeeded
                  </div>
                )}
              </div>
            </div>

            {/* Explore source capabilities */}
            <div>
              <h3 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 6px' }}>Explore source capabilities</h3>
              <p style={{ fontSize: 13, color: '#5c7080', margin: '0 0 16px' }}>
                To get the most value out of your data source, it can help to test out the full suite of its capabilities.
              </p>

              {[
                { icon: (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.5"><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M9 3v18" /></svg>), title: 'Table exports', badge: 'BETA', desc: 'Table exports allows exporting data from the platform to external systems using JDBC. This process necessitates providing a destination database, schema, and table.', action: 'Enable' },
                { icon: (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.5"><path d="M4 12h16M4 6h16M4 18h16" /><circle cx="18" cy="12" r="3" /></svg>), title: 'CDC syncs', badge: null, desc: 'Change Data Capture (CDC) is a data integration pattern used commonly in enterprises to stream real-time updates from a relational database to other consumers.', action: '+ New' },
                { icon: (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#5c7080" strokeWidth="1.5"><polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" /></svg>), title: 'Code imports', badge: null, desc: 'Import this source to write custom code for syncing and exporting data.', action: 'Enable' },
              ].map(cap => (
                <div key={cap.title} className={styles.wizCard} style={{ display: 'flex', alignItems: 'flex-start', gap: 16, marginBottom: 12 }}>
                  <div style={{ width: 48, height: 48, borderRadius: 4, background: '#f0f2f5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{cap.icon}</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                      <span style={{ fontWeight: 600, fontSize: 14 }}>{cap.title}</span>
                      {cap.badge && <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 3, background: '#2d72d2', color: '#fff' }}>{cap.badge}</span>}
                    </div>
                    <p style={{ fontSize: 13, color: '#5c7080', margin: 0, lineHeight: 1.55 }}>{cap.desc}</p>
                  </div>
                  <button className={cap.action === '+ New' ? styles.newSourceBtn : styles.wizNetworkBtn}
                    style={{ flexShrink: 0, ...(cap.action === '+ New' ? { fontSize: 12, padding: '5px 12px' } : {}) }}>
                    {cap.action}
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ══════════ CONNECTION SETTINGS (v4.0: centered + real source path) ══════════ */}
        {activeTab === 'connection' && (
          <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
            {/* Sidebar */}
            <aside style={{ width: 240, flexShrink: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid #dce0e5', background: '#fff', overflow: 'auto', padding: '8px 0' }}>
              {CONN_SECTIONS.map(s => (
                <button key={s.id} onClick={() => setConnSection(s.id)} style={{
                  display: 'block', width: '100%', textAlign: 'left', padding: '10px 20px',
                  border: 'none', borderLeft: `3px solid ${connSection === s.id ? '#2d72d2' : 'transparent'}`,
                  background: connSection === s.id ? '#eef5ff' : 'transparent',
                  color: connSection === s.id ? '#1c2127' : '#5c7080',
                  fontWeight: connSection === s.id ? 600 : 400,
                  fontSize: 13, fontFamily: 'inherit', cursor: 'pointer',
                }}>{s.label}</button>
              ))}
            </aside>

            {/* Content — v4.0: centered with display:flex justify-content:center */}
            <main style={{ flex: 1, padding: '28px 40px', overflow: 'auto', display: 'flex', justifyContent: 'center' }}>
              <div style={{ maxWidth: 680, width: '100%' }}>

                {/* ── Name and location (v4.0: clickable source location) ── */}
                {connSection === 'name-location' && (<>
                  <h3 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 24px' }}>Name and Project</h3>
                  <div className={styles.wizCard}>
                    <h4 className={styles.wizCardHeading}>Source name</h4>
                    <div className={styles.wizFieldGroup}>
                      <label className={styles.wizFieldLabel}>Name</label>
                      <input className={styles.wizFieldInput} value={sourceConfig.sourceName} readOnly />
                      <span className={styles.wizFieldHint}>Provide a unique, distinguishable name that differs from other resources in this location.</span>
                    </div>
                  </div>
                  <div className={styles.wizCard}>
                    <h4 className={styles.wizCardHeading}>Source location</h4>
                    <button
                      onClick={handleNavigateToSourceFolder}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                        background: 'none', border: '1px solid transparent', borderRadius: 6,
                        cursor: 'pointer', width: '100%', textAlign: 'left', fontFamily: 'inherit',
                        transition: 'all 0.15s',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#f5f8fa'; e.currentTarget.style.borderColor = '#dce0e5'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'none'; e.currentTarget.style.borderColor = 'transparent'; }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="#2d72d2" style={{ flexShrink: 0 }}>
                        <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
                      </svg>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#2d72d2' }}>{resolvedFolderName}</div>
                        <div style={{ fontSize: 12, color: '#8a9ba8', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{resolvedSourcePath}</div>
                      </div>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#8a9ba8" strokeWidth="1.5" style={{ marginLeft: 'auto', flexShrink: 0 }}>
                        <path d="M4 12L12 4M12 4H6M12 4v6" />
                      </svg>
                    </button>
                  </div>
                </>)}

                {connSection === 'connection-details' && (<>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
                    <h3 style={{ fontSize: 18, fontWeight: 600, margin: 0 }}>Source Setup</h3>
                    <span className={styles.wizComputeWorker}>Compute: Foundry worker</span>
                  </div>
                  {integration.category === 'database' && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: '#eef5ff', borderRadius: 4, marginBottom: 16, fontSize: 13, color: '#2d72d2', border: '1px solid rgba(45,114,210,0.15)' }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="10" fill="#2d72d2" opacity="0.15" /><path d="M12 8v4M12 16h.01" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" /></svg>
                      Connection is active and verified.
                    </div>
                  )}
                  <div className={styles.wizCard}>
                    <h4 className={styles.wizCardHeading}>Connection settings</h4>
                    <div className={styles.wizFieldsGrid}>
                      {Object.entries(credentialDisplay).map(([key, value]) => {
                        if (key.startsWith('_') || key === 'credentialId') return null;
                        const isSensitive = /password|secret|key|token/i.test(key);
                        return (
                          <div key={key} className={styles.wizFieldGroup}>
                            <label className={styles.wizFieldLabel}>{key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}</label>
                            <input className={styles.wizFieldInput} value={isSensitive ? '••••••••' : String(value || '')} readOnly style={isSensitive ? { fontFamily: 'monospace' } : undefined} />
                          </div>
                        );
                      })}
                      {Object.keys(credentialDisplay).length === 0 && (
                        <p style={{ color: '#8a9ba8', fontSize: 13 }}>Connection details are managed by the platform. Credentials are encrypted at rest.</p>
                      )}
                    </div>
                  </div>
                </>)}

                {connSection === 'export-config' && (<>
                  <h3 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 16px' }}>Export configuration</h3>
                  <div className={styles.wizCard} style={{ textAlign: 'center', padding: '40px 24px' }}>
                    <p style={{ color: '#8a9ba8', fontSize: 13, margin: 0 }}>No export configurations. Enable Table exports from the Overview tab to configure.</p>
                  </div>
                </>)}

                {connSection === 'code-import' && (<>
                  <h3 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 16px' }}>Code import configuration</h3>
                  <div className={styles.wizCard} style={{ textAlign: 'center', padding: '40px 24px' }}>
                    <p style={{ color: '#8a9ba8', fontSize: 13, margin: 0 }}>No code imports configured. Enable Code imports from the Overview tab.</p>
                  </div>
                </>)}

                {connSection === 'output-folder' && (<>
                  <h3 style={{ fontSize: 18, fontWeight: 600, margin: '0 0 16px' }}>Output folder</h3>
                  <div className={styles.wizCard}>
                    <h4 className={styles.wizCardHeading}>Sync output location</h4>
                    <button
                      onClick={handleNavigateToSourceFolder}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px',
                        background: 'none', border: '1px solid transparent', borderRadius: 6,
                        cursor: 'pointer', width: '100%', textAlign: 'left', fontFamily: 'inherit',
                        transition: 'all 0.15s',
                      }}
                      onMouseEnter={e => { e.currentTarget.style.background = '#f5f8fa'; e.currentTarget.style.borderColor = '#dce0e5'; }}
                      onMouseLeave={e => { e.currentTarget.style.background = 'none'; e.currentTarget.style.borderColor = 'transparent'; }}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="#2d72d2" style={{ flexShrink: 0 }}>
                        <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
                      </svg>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#2d72d2' }}>{resolvedFolderName}</div>
                        <div style={{ fontSize: 12, color: '#8a9ba8' }}>Datasets synced from this source will be placed in this folder.</div>
                      </div>
                      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#8a9ba8" strokeWidth="1.5" style={{ flexShrink: 0 }}>
                        <path d="M4 12L12 4M12 4H6M12 4v6" />
                      </svg>
                    </button>
                  </div>
                </>)}
              </div>
            </main>

            {/* ── Previewing source sidebar (Connection details only) ── */}
            {connSection === 'connection-details' && showPreview && (
              <aside style={{
                width: 280, flexShrink: 0, borderLeft: '1px solid #dce0e5',
                background: '#fff', overflow: 'auto', display: 'flex', flexDirection: 'column',
              }}>
                <div style={{ padding: '10px 16px', borderBottom: '1px solid #eff1f3', display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#2d72d2', background: '#eef5ff' }}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="#2d72d2"><circle cx="12" cy="12" r="10" opacity="0.2" /><path d="M12 8v4M12 16h.01" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" fill="none" /></svg>
                  You are previewing resources on the remote source.
                </div>
                <div style={{ padding: '14px 16px', borderBottom: '1px solid #eff1f3' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
                    <span style={{ fontWeight: 600, fontSize: 13, color: '#1c2127' }}>Previewing source</span>
                    <button className={styles.wizNetworkBtn} style={{ fontSize: 11, padding: '3px 10px' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M23 4v6h-6M1 20v-6h6" /><path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" /></svg>
                        Refresh
                      </span>
                    </button>
                  </div>
                  <p style={{ fontSize: 12, color: '#8a9ba8', margin: 0, lineHeight: 1.5 }}>
                    These resources are a preview of what can be synced into Foundry.
                  </p>
                </div>

                {/* Search */}
                <div style={{ padding: '8px 16px', borderBottom: '1px solid #eff1f3', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#a7b6c2" strokeWidth="2"><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
                  <input type="text" placeholder="Filter by name..." style={{
                    border: 'none', background: 'transparent', flex: 1, fontSize: 12, fontFamily: 'inherit', color: '#1c2127', outline: 'none',
                  }} />
                </div>

                {/* Tree */}
                <div style={{ padding: '8px 0', flex: 1 }}>
                  {isLoading ? (
                    <div style={{ padding: '16px', textAlign: 'center', color: '#8a9ba8', fontSize: 12 }}>Loading…</div>
                  ) : Object.entries(resourceTree).map(([schema, items]) => (
                    <div key={schema}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 16px', fontSize: 13, fontWeight: 500, color: '#1c2127' }}>
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="#5c7080"><path d="M2 3l3 3.5L8 3" /></svg>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="#5c7080"><path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>
                        {schema}
                      </div>
                      {items.map(item => (
                        <div key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '5px 16px 5px 42px', fontSize: 13, color: '#1c2127' }}>
                          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="#5c7080"><rect x="2" y="3" width="20" height="18" rx="2" /></svg>
                            {item.name}
                          </span>
                          <button style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            width: 22, height: 22, borderRadius: '50%', border: 'none', background: 'none',
                            color: '#8a9ba8', cursor: 'pointer', fontSize: 16,
                          }} title="Add to sync">
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" /></svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                  {!isLoading && resources.length === 0 && (
                    <div style={{ padding: '16px', textAlign: 'center', color: '#8a9ba8', fontSize: 12 }}>No resources found.</div>
                  )}
                </div>
              </aside>
            )}
          </div>
        )}

        {/* ══════════ EDIT SYNCS (v4.0: new props) ══════════ */}
        {activeTab === 'edit-syncs' && (
          <EditSyncsTab
            syncs={syncs}
            userId={userId}
            credentialId={credentialIdRef.current}
            serviceType={integration.id}
            onRunSync={handleRunSync}
            onSaveSchedule={handleSaveSchedule}
            onConfigure={handleConfigureSyncs}
          />
        )}

        {activeTab === 'explore' && (
          <ExploreSource
            serviceName={integration.name}
            serviceId={integration.id}
            resources={resources}
            isLoading={isLoading}
            outputFolder={resolvedOutputFolder?.folderPath || sourceConfig.outputFolder}
            outputFolderInfo={resolvedOutputFolder || sourceConfig.outputFolderInfo || null}
            onOutputFolderChange={handleOutputFolderChange}
            onCreateSync={handleCreateSync}
            onRefresh={refreshResources}
            isSyncing={isSyncing}
            credentialId={credentialIdRef.current}
            userId={userId}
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