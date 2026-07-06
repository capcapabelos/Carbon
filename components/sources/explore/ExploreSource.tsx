// components/sources/explore/ExploreSource.tsx
// "Explore source" tab — Palantir Node layout v3.0
//
// v3.0 FIXES:
// - NO nested buttons (hydration error fix)
// - Skeleton shimmer rows in CENTER while loading (not left sidebar)
// - Tables show in CENTER table, tree in LEFT sidebar
// - Existing dataset detection in SyncPanel (warning message)
// - Preview always unlocked once resources are loaded
// - Info banner at top

'use client';

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { PK_GOLD } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import SyncPanel from './SyncPanel';
const PREVIEW_PAGE_SIZE = 100;

// ============================================================================
// TYPES (exported for reuse)
// ============================================================================

export interface SourceResource {
  id: string;
  name: string;
  path: string;
  size: string;
  lastUpdated: string;
  type: 'table' | 'file' | 'folder' | 'page' | 'channel' | 'label';
  /** Real MIME type from the source API (e.g. Drive). Used for extraction. */
  mimeType?: string;
}

interface ExploreSourceProps {
  serviceName: string;
  serviceId: string;
  resources: SourceResource[];
  isLoading: boolean;
  outputFolder: string | null;
  outputFolderInfo?: { projectId: string; folderId: string; folderPath: string } | null;
  onOutputFolderChange?: (folder: { projectId: string; folderId: string; folderPath: string }) => void;
  onCreateSync: (resourceIds: string[]) => void;
  onRefresh?: () => void;
  isSyncing: boolean;
  credentialId?: string | null;
  userId?: string;
  /** Source was created without valid credentials → no live preview is possible. */
  credentialsUnverified?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function ExploreSource({
  serviceName,
  serviceId,
  resources,
  isLoading,
  outputFolder,
  outputFolderInfo,
  onOutputFolderChange,
  onCreateSync,
  onRefresh,
  isSyncing,
  credentialId,
  userId,
  credentialsUnverified = false,
}: ExploreSourceProps) {
  const [treeFilter, setTreeFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewResource, setPreviewResource] = useState<SourceResource | null>(null);
  const [previewData, setPreviewData] = useState<{ columns: { name: string; type: string; isPrimaryKey?: boolean }[]; rows: Record<string, any>[]; totalRows: number } | null>(null);
  const [contentPreview, setContentPreview] = useState<{ title: string; content: string; metadata: Record<string, any> } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewPage, setPreviewPage] = useState(0);
  // Cursor history for cursor-paginated services (DynamoDB, etc.).
  // cursors[i] = the opaque cursor needed to fetch page i. cursors[0] is
  // always null (first page). For offset-based services we never write here.
  const [previewCursors, setPreviewCursors] = useState<(string | null)[]>([null]);
  const [collapsedSchemas, setCollapsedSchemas] = useState<Set<string>>(new Set());
  const [colSearch, setColSearch] = useState('');

  // Column filter for the preview header search (mirrors the dataset detail
  // grid). Filters which columns the table renders; the meta count still
  // reflects the full schema.
  const shownPreviewColumns = useMemo(() => {
    const cols = previewData?.columns ?? [];
    const q = colSearch.trim().toLowerCase();
    return q ? cols.filter(c => c.name.toLowerCase().includes(q)) : cols;
  }, [previewData, colSearch]);
  const [existingDatasets, setExistingDatasets] = useState<Set<string>>(new Set());
  // Coordinate-aware guard: tables whose name already exists in this source's
  // TARGET Warehouse schema but are owned by ANOTHER source (cross-source
  // collision), plus that schema's name for the warning copy.
  const [collidingDatasets, setCollidingDatasets] = useState<Set<string>>(new Set());
  const [targetSchemaName, setTargetSchemaName] = useState<string | null>(null);
  // Catalog half of the Warehouse destination coordinate — paired with
  // targetSchemaName to render the fully-qualified route (catalog.schema.name)
  // in the SyncPanel instead of the legacy project/files folder path.
  const [targetCatalogName, setTargetCatalogName] = useState<string | null>(null);

  // Group resources by schema for tree
  const resourceTree = useMemo(() => {
    const tree: Record<string, SourceResource[]> = {};
    const q = treeFilter.toLowerCase();
    resources.forEach(r => {
      if (q && !r.name.toLowerCase().includes(q) && !r.path.toLowerCase().includes(q)) return;
      const parts = r.path.split('.');
      const schema = parts.length > 1 ? parts[0] : 'root';
      if (!tree[schema]) tree[schema] = [];
      tree[schema].push(r);
    });
    return tree;
  }, [resources, treeFilter]);

  // Filter resources for center table
  const filteredResources = useMemo(() => {
    if (!treeFilter.trim()) return resources;
    const q = treeFilter.toLowerCase();
    return resources.filter(r => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q));
  }, [resources, treeFilter]);

  const selectedResources = useMemo(
    () => resources.filter(r => selectedIds.has(r.id)),
    [resources, selectedIds]
  );

  // Check existing datasets on load and after sync completes.
  //
  // Camino Z: source of truth is `project_files` (what the user actually sees
  // in their folders), NOT the legacy `datasets` table — that table can hold
  // orphan rows from old runs whose project_files row was trashed/deleted,
  // which would cause false positives ("existing dataset detected" when in
  // reality only a sync file is visible). The new check queries dataset files
  // directly via the dedicated scope, so the warning fires if and only if
  // there is an actual visible dataset file for this credential.
  useEffect(() => {
    if (!userId || !credentialId || resources.length === 0) return;
    const checkExisting = async () => {
      try {
        const resp = await fetch(
          `/api/projects?scope=source_schema_datasets&userId=${userId}&credentialId=${credentialId}`
        );
        if (resp.ok) {
          const data = await resp.json();
          const mine = new Set<string>();
          const colliding = new Set<string>();
          for (const d of (data.datasets || [])) {
            if (d.mine) mine.add(d.name);
            else colliding.add(d.name);
          }
          setExistingDatasets(mine);
          setCollidingDatasets(colliding);
          setTargetSchemaName(data.schemaName || null);
          setTargetCatalogName(data.catalogName || null);
        }
      } catch { /* ignore */ }
    };
    checkExisting();
  }, [userId, credentialId, resources.length, isSyncing]);

  const toggleAddToSync = useCallback((resource: SourceResource) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(resource.id)) next.delete(resource.id);
      else next.add(resource.id);
      return next;
    });
  }, []);

  const removeResource = useCallback((id: string) => {
    setSelectedIds(prev => { const next = new Set(prev); next.delete(id); return next; });
  }, []);

  const handleCreateSync = useCallback(() => {
    onCreateSync(Array.from(selectedIds));
  }, [selectedIds, onCreateSync]);

  const toggleSchema = useCallback((schema: string) => {
    setCollapsedSchemas(prev => {
      const next = new Set(prev);
      if (next.has(schema)) next.delete(schema); else next.add(schema);
      return next;
    });
  }, []);

  // Preview resource data — queries the LIVE remote source (Node behavior)
  const OAUTH_PREVIEW_SERVICES = useMemo(() => new Set<string>([]), []);

  const fetchPreviewPage = useCallback(async (resource: SourceResource, page: number, cursor: string | null = null) => {
    if (!userId) return;
    setPreviewLoading(true);
    try {
      const isOAuth = OAUTH_PREVIEW_SERVICES.has(serviceId);
      const offset = page * PREVIEW_PAGE_SIZE;

      // Build preview URL based on service type
      let previewUrl: string;
      if (isOAuth) {
        // OAuth services: pass resourceId (page ID, file ID, etc.) — no credentialId needed
        previewUrl = `/api/integrations/${serviceId}/preview?userId=${userId}&resourceId=${encodeURIComponent(resource.id)}&table=${encodeURIComponent(resource.name)}&resourceType=${encodeURIComponent(resource.type)}`;
      } else {
        // Database services: pass credentialId + table + schema. Cursor takes
        // priority over offset (DynamoDB and other cursor-paginated services).
        if (!credentialId) return;
        const schema = resource.path.includes('.') ? resource.path.split('.')[0] : 'public';
        const pageParam = cursor ? `&cursor=${encodeURIComponent(cursor)}` : `&offset=${offset}`;
        previewUrl = `/api/integrations/${serviceId}/preview?userId=${userId}&credentialId=${credentialId}&table=${encodeURIComponent(resource.name)}&schema=${encodeURIComponent(schema)}&limit=${PREVIEW_PAGE_SIZE}${pageParam}`;
      }

      const previewResp = await fetch(previewUrl);

      if (previewResp.ok) {
        const data = await previewResp.json();

        if (data.previewType === 'content') {
          // Content-based preview (Notion pages, Box files, etc.)
          setContentPreview({
            title: data.title || resource.name,
            content: data.content || '',
            metadata: data.metadata || {},
          });
          return;
        }

        // Table-based preview (databases)
        if (data.columns?.length > 0 || data.rows?.length > 0) {
          setPreviewData({
            columns: data.columns || [],
            rows: data.rows || [],
            totalRows: data.totalRows || data.rows?.length || 0,
          });
          // Remember the cursor for the next page so forward nav works on
          // cursor-paginated services (DynamoDB, etc.).
          if (data.nextCursor) {
            setPreviewCursors(prev => {
              if (prev[page + 1] === data.nextCursor) return prev;
              const next = prev.slice(0, page + 1);
              next.push(data.nextCursor);
              return next;
            });
          }
          return;
        }
      }

      // Fallback: check local datasets (for already-synced data)
      if (credentialId) {
        const resp = await fetch(`/api/datasets?credentialId=${credentialId}`);
        if (resp.ok) {
          const data = await resp.json();
          const match = (data.datasets || []).find((d: any) =>
            d.name === resource.name || d.name === resource.path
          );
          if (match) {
            const rowResp = await fetch(`/api/datasets?datasetId=${match.id}&rows=true&pageSize=100`);
            if (rowResp.ok) {
              const rowData = await rowResp.json();
              const schemaArr = rowData.dataset?.schema || [];
              const rows = (rowData.rows || []).map((r: any) => r.data || r);
              setPreviewData({
                columns: schemaArr.map((col: any) => ({ name: col.name, type: col.type || 'STRING' })),
                rows, totalRows: rowData.totalRows || rows.length,
              });
            }
          }
        }
      }
    } catch (err) {
      console.warn('[ExploreSource] Preview fetch failed:', err);
    } finally {
      setPreviewLoading(false);
    }
  }, [credentialId, userId, serviceId, OAUTH_PREVIEW_SERVICES]);

  const handlePreviewResource = useCallback((resource: SourceResource) => {
    setPreviewResource(resource);
    setPreviewData(null);
    setContentPreview(null);
    setPreviewPage(0);
    setPreviewCursors([null]);
    fetchPreviewPage(resource, 0, null);
  }, [fetchPreviewPage]);

  const handlePrevPreviewPage = useCallback(() => {
    if (!previewResource || previewPage === 0) return;
    const next = previewPage - 1;
    setPreviewPage(next);
    fetchPreviewPage(previewResource, next, previewCursors[next] ?? null);
  }, [previewResource, previewPage, previewCursors, fetchPreviewPage]);

  const handleNextPreviewPage = useCallback(() => {
    if (!previewResource || !previewData) return;
    const next = previewPage + 1;
    // For cursor-based services we advance only if the previous response
    // gave us a nextCursor (already stored at previewCursors[next]).
    // For offset-based services, gate on totalRows.
    const hasCursorNext = previewCursors[next] !== undefined && previewCursors[next] !== null;
    const hasOffsetNext = next * PREVIEW_PAGE_SIZE < previewData.totalRows;
    if (!hasCursorNext && !hasOffsetNext) return;
    setPreviewPage(next);
    fetchPreviewPage(previewResource, next, previewCursors[next] ?? null);
  }, [previewResource, previewPage, previewData, previewCursors, fetchPreviewPage]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* ── Info banner ── */}
      {credentialsUnverified ? (
        <div className={styles.expInfoBanner} style={{ background: 'rgba(217,130,43,0.10)', borderColor: 'rgba(217,130,43,0.35)', color: '#935610' }}>
          <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('error', 16, '#d9822b')}</span>
          This source was created without valid credentials, so its resources can&apos;t be previewed.
          Add valid credentials in Connection settings to connect and load a preview.
        </div>
      ) : (
        <div className={styles.expInfoBanner}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="10" fill="#2d72d2" opacity="0.15" />
            <path d="M12 8v4M12 16h.01" stroke="#2d72d2" strokeWidth="2" strokeLinecap="round" />
          </svg>
          You are previewing resources on the remote system that have not been synced to Node yet.
          Start by selecting resources from the resource list and then create a sync to import the data.
        </div>
      )}

      {/* ── 3-panel layout ── */}
      <div className={styles.expLayout}>

        {/* ══ LEFT — Previewing source tree ══ */}
        <aside className={styles.expLeftSidebar} style={{ padding: 0 }}>
          {/* Header */}
          <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--ws-border)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--ws-text)' }}>Previewing source</span>
              <span
                onClick={() => onRefresh?.()}
                role="button" tabIndex={0}
                style={{
                display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 10px',
                border: '1px solid var(--ws-border-light)', borderRadius: 3, background: 'var(--ws-bg-elevated)',
                color: 'var(--ws-text-secondary)', fontSize: 12, fontWeight: 500, cursor: 'pointer',
              }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M23 4v6h-6M1 20v-6h6" />
                  <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
                </svg>
                Refresh
              </span>
            </div>
            <p style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', margin: 0, lineHeight: 1.5 }}>
              These resources are a preview of what can be synced into Node.
            </p>
          </div>

          {/* Search */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px', borderBottom: '1px solid var(--ws-border)' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-tertiary)" strokeWidth="2">
              <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
            </svg>
            <input type="text" placeholder="Filter by name…" value={treeFilter}
              onChange={e => setTreeFilter(e.target.value)}
              style={{ border: 'none', background: 'transparent', flex: 1, fontSize: 13, fontFamily: 'inherit', color: 'var(--ws-text)', outline: 'none' }}
            />
          </div>

          {/* Tree */}
          <div style={{ flex: 1, overflow: 'auto', padding: '4px 0' }}>
            {isLoading ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 12 }}>Connecting to source…</div>
            ) : Object.keys(resourceTree).length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 12 }}>
                {treeFilter ? 'No matching resources.' : credentialsUnverified ? 'No preview — credentials required.' : 'No resources found.'}
              </div>
            ) : Object.entries(resourceTree).map(([schema, items]) => {
              const isCollapsed = collapsedSchemas.has(schema);
              return (
                <div key={schema}>
                  {/* Schema folder — use div, not button, to avoid nesting */}
                  <div
                    onClick={() => toggleSchema(schema)}
                    role="button" tabIndex={0}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 6, width: '100%',
                      padding: '7px 16px', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: 'var(--ws-text)',
                    }}
                  >
                    <svg width="8" height="8" viewBox="0 0 8 8" fill="var(--ws-text-secondary)"
                      style={{ transition: 'transform 0.15s', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }}>
                      <path d="M1 2l3 3.5L7 2" />
                    </svg>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="var(--ws-text-tertiary)">
                      <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/>
                    </svg>
                    <span style={{ flex: 1 }}>{schema}</span>
                    {/* ⊕ for schema — separate click zone, NOT nested button */}
                    <span
                      onClick={e => { e.stopPropagation(); items.forEach(item => toggleAddToSync(item)); }}
                      role="button" tabIndex={0}
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: '50%', color: 'var(--ws-text-tertiary)', cursor: 'pointer', flexShrink: 0 }}
                      title="Add all to sync"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" />
                      </svg>
                    </span>
                  </div>

                  {/* Items under schema */}
                  {!isCollapsed && items.map(item => {
                    const isActive = previewResource?.id === item.id;
                    const isInSync = selectedIds.has(item.id);
                    const isAlreadySynced = existingDatasets.has(item.name);
                    return (
                      <div key={item.id}
                        onClick={() => handlePreviewResource(item)}
                        className={`${styles.expTreeItem} ${isActive ? styles.expTreeItemActive : ''}`}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ws-text)', minWidth: 0 }}>
                          {renderDatasetIcon(14, isActive ? '#2d72d2' : 'var(--ws-text-tertiary)')}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                        </span>
                        {isAlreadySynced ? (
                          <span
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: '50%', flexShrink: 0 }}
                            title="Already synced"
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                          </span>
                        ) : (
                          <span
                            onClick={e => { e.stopPropagation(); toggleAddToSync(item); }}
                            role="button" tabIndex={0}
                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: '50%', color: isInSync ? '#238551' : 'var(--ws-text-tertiary)', cursor: 'pointer', flexShrink: 0 }}
                            title={isInSync ? 'Remove from sync' : 'Add to sync'}
                          >
                            {isInSync ? (
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                            ) : (
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" /></svg>
                            )}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </aside>

        {/* ══ CENTER — Preview area ══ */}
        <main className={styles.expCenter} style={{ overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>

          {/* Loading state — skeleton rows in center */}
          {isLoading ? (
            <div style={{ flex: 1 }}>
              <div style={{
                display: 'grid', gridTemplateColumns: '40px 1fr 1fr 80px 140px',
                padding: '8px 16px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase',
                letterSpacing: '0.05em', color: 'var(--ws-text-secondary)', borderBottom: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-subtle)',
              }}>
                <span></span><span>NAME</span><span>PATH</span><span>SIZE</span><span>LAST UPDATED</span>
              </div>
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} style={{
                  display: 'grid', gridTemplateColumns: '40px 1fr 1fr 80px 140px',
                  padding: '10px 16px', borderBottom: '1px solid var(--ws-border)', alignItems: 'center',
                }}>
                  <span />
                  <span><span className={styles.expSkeleton} style={{ width: `${60 + Math.random() * 80}px` }} /></span>
                  <span><span className={styles.expSkeleton} style={{ width: `${80 + Math.random() * 60}px` }} /></span>
                  <span><span className={styles.expSkeleton} style={{ width: '40px' }} /></span>
                  <span><span className={styles.expSkeleton} style={{ width: '100px' }} /></span>
                </div>
              ))}
            </div>
          ) : !previewResource ? (
            /* ── No resource selected: show table list OR empty ── */
            resources.length > 0 ? (
              <>
                {/* Header */}
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '10px 16px', borderBottom: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)', flexShrink: 0,
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
                    <span style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      width: 20, height: 20, borderRadius: '50%', background: 'var(--ws-bg-subtle)', color: 'var(--ws-text-secondary)', fontSize: 11, fontWeight: 700,
                    }}>2</span>
                    Preview
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>{filteredResources.length} resource{filteredResources.length !== 1 ? 's' : ''} found</span>
                    <button className={styles.expAddSyncBtn}
                      onClick={() => setSelectedIds(new Set(filteredResources.map(r => r.id)))}>
                      Add sync →
                    </button>
                  </div>
                </div>

                {/* Filter bar */}
                <div className={styles.expFilterBar}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
                  </svg>
                  <input type="text" placeholder="Filter files..." value={treeFilter}
                    onChange={e => setTreeFilter(e.target.value)} className={styles.expFilterInput} />
                </div>

                {/* Resource table */}
                <div className={styles.expTable}>
                  <div className={styles.expTableHead}>
                    <span></span><span>NAME</span><span>PATH</span><span>SIZE</span><span>LAST UPDATED</span>
                  </div>
                  {filteredResources.map(resource => {
                    const isSelected = selectedIds.has(resource.id);
                    const isAlreadySynced = existingDatasets.has(resource.name);
                    return (
                      <div key={resource.id}
                        className={`${styles.expTableRow} ${(isSelected || isAlreadySynced) ? styles.expTableRowSelected : ''}`}
                        onClick={() => handlePreviewResource(resource)}
                        style={{ cursor: 'pointer' }}
                      >
                        <span className={styles.expColAdd}>
                          {isAlreadySynced ? (
                            <span
                              className={`${styles.expAddBtn} ${styles.expAddBtnActive}`}
                              title="Already synced"
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#238551" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                            </span>
                          ) : (
                            <span
                              role="button" tabIndex={0}
                              className={`${styles.expAddBtn} ${isSelected ? styles.expAddBtnActive : ''}`}
                              onClick={e => { e.stopPropagation(); toggleAddToSync(resource); }}
                              title={isSelected ? 'Remove' : 'Add to sync'}
                            >
                              {isSelected ? (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="20 6 9 17 4 12" /></svg>
                              ) : (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="16" /><line x1="8" y1="12" x2="16" y2="12" /></svg>
                              )}
                            </span>
                          )}
                        </span>
                        <span className={styles.expColName}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className={styles.expResourceIcon}>
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                          </svg>
                          <span>{resource.name}</span>
                        </span>
                        <span className={styles.expColPath}>{resource.path}</span>
                        <span className={styles.expColSize}>{resource.size}</span>
                        <span className={styles.expColUpdated}>{resource.lastUpdated}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : credentialsUnverified ? (
              /* Empty state — source has no valid credentials, so no preview */
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 40, textAlign: 'center' }}>
                <span style={{ display: 'inline-flex', marginBottom: 16, opacity: 0.9 }}>{renderIconByName('error', 56, '#d9822b')}</span>
                <h3 style={{ fontSize: 16, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 8px' }}>No preview available</h3>
                <p style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', margin: 0, maxWidth: 420, lineHeight: 1.55 }}>
                  This source was created without valid credentials, so Node can&apos;t connect to list or
                  preview its resources. Add valid credentials in Connection settings to load a preview.
                </p>
              </div>
            ) : (
              /* Empty state */
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 40, textAlign: 'center' }}>
                <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1" style={{ marginBottom: 16 }}>
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" /><path d="M9 15l2 2 4-4" />
                </svg>
                <h3 style={{ fontSize: 16, fontWeight: 600, color: 'var(--ws-text)', margin: '0 0 8px' }}>Select a resource to preview data</h3>
                <p style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', margin: 0, maxWidth: 400, lineHeight: 1.55 }}>
                  Select a resource from the left sidebar to preview it here.
                  To synchronize it into Node, start by clicking &quot;Add dataset to Sync&quot;.
                </p>
              </div>
            )
          ) : (
            /* ── Resource selected: show preview ── */
            <>
              <div style={{
                display: 'flex', alignItems: 'center', gap: 10,
                padding: '8px 14px', borderBottom: '1px solid var(--ws-text-tertiary)',
                background: 'var(--ws-bg-elevated)', flexShrink: 0,
                fontSize: 11.5, color: 'var(--ws-text-secondary)', flexWrap: 'wrap',
              }}>
                <button onClick={() => { setPreviewResource(null); setContentPreview(null); setColSearch(''); }} aria-label="Back" style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  width: 22, height: 22, padding: 0, borderRadius: 3,
                  border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
                  color: 'var(--ws-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
                }}>
                  <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
                </button>

                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg-hover)', padding: '3px 8px', borderRadius: 4, color: 'var(--ws-text)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
                    {previewResource.type === 'table'
                      ? renderDatasetIcon(13, 'var(--ws-text-secondary)')
                      : <svg width="13" height="13" viewBox="0 0 24 24" fill="var(--ws-text-secondary)"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /></svg>
                    }
                  </span>
                  <span style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace", fontSize: 11.5, fontWeight: 500 }} title={previewResource.name}>
                    {previewResource.type === 'table'
                      ? `"${previewResource.path.includes('.') ? previewResource.path.split('.')[0] : 'public'}"."${previewResource.name}"`
                      : contentPreview?.title || previewResource.name
                    }
                  </span>
                </span>

                <span style={{ flex: 1 }} />

                {previewData && previewData.columns.length > 0 && (() => {
                  const totalPages = Math.max(1, Math.ceil(previewData.totalRows / PREVIEW_PAGE_SIZE));
                  const isFirst = previewPage === 0;
                  const hasNext =
                    !!previewCursors[previewPage + 1] ||
                    (previewPage + 1) * PREVIEW_PAGE_SIZE < previewData.totalRows;
                  const navBtn: React.CSSProperties = {
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    width: 22, height: 22, padding: 0, borderRadius: 3,
                    border: '1px solid var(--ws-border-light)', background: 'var(--ws-bg-elevated)',
                    color: 'var(--ws-text-secondary)', cursor: 'pointer', fontFamily: 'inherit',
                  };
                  const navBtnDisabled: React.CSSProperties = {
                    ...navBtn, color: 'var(--ws-text-quaternary)', cursor: 'not-allowed',
                  };
                  return (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: 'var(--ws-text-tertiary)' }}>
                      <span>
                        Showing {(previewPage * PREVIEW_PAGE_SIZE + 1).toLocaleString()}–
                        {(previewPage * PREVIEW_PAGE_SIZE + previewData.rows.length).toLocaleString()} of{' '}
                        {previewData.totalRows.toLocaleString()} rows
                      </span>
                      <span>· {previewData.columns.length} columns</span>
                      <span>Page <strong style={{ color: 'var(--ws-text-secondary)' }}>{previewPage + 1}</strong> of <strong style={{ color: 'var(--ws-text-secondary)' }}>{totalPages.toLocaleString()}</strong></span>
                      <button
                        onClick={handlePrevPreviewPage}
                        disabled={isFirst || previewLoading}
                        aria-label="Previous page"
                        style={isFirst || previewLoading ? navBtnDisabled : navBtn}
                      >
                        <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M10 12L6 8l4-4" /></svg>
                      </button>
                      <button
                        onClick={handleNextPreviewPage}
                        disabled={!hasNext || previewLoading}
                        aria-label="Next page"
                        style={!hasNext || previewLoading ? navBtnDisabled : navBtn}
                      >
                        <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 4l4 4-4 4" /></svg>
                      </button>
                    </span>
                  );
                })()}

                {previewData && previewData.columns.length > 0 && (
                  <span style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" style={{ position: 'absolute', left: 8, color: 'var(--ws-text-quaternary)', pointerEvents: 'none' }}><circle cx="7" cy="7" r="4.5" /><path d="M11 11l3 3" /></svg>
                    <input
                      type="text"
                      value={colSearch}
                      onChange={(e) => setColSearch(e.target.value)}
                      placeholder="Search columns…"
                      style={{ width: 180, padding: '5px 8px 5px 26px', fontSize: 12, border: '1px solid var(--ws-text-tertiary)', borderRadius: 4, background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)', fontFamily: 'inherit', outline: 'none' }}
                    />
                  </span>
                )}

                <button onClick={() => toggleAddToSync(previewResource)} style={{
                  display: 'inline-flex', alignItems: 'center', gap: 6,
                  padding: '6px 14px', borderRadius: 3, border: 'none',
                  background: selectedIds.has(previewResource.id) ? '#238551' : '#2d72d2',
                  color: '#fff', fontSize: 12.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                }}>
                  {selectedIds.has(previewResource.id) ? 'Added to Sync ✓' : `Add ${previewResource.type === 'page' ? 'page' : previewResource.type === 'file' ? 'file' : 'dataset'} to Sync →`}
                </button>
              </div>

              <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--ws-bg-elevated)' }}>
                {previewLoading && !previewData ? (
                  <div style={{ padding: 40, textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 13 }}>Loading preview…</div>
                ) : previewData && previewData.columns.length > 0 ? (
                  <>
                  <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
                    <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', minWidth: 'max-content', fontSize: 12.5, fontFamily: "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace", background: 'var(--ws-bg-elevated)' }}>
                      <thead>
                        <tr>
                          <th style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--ws-bg)', borderBottom: '1px solid var(--ws-text-tertiary)', borderRight: '1px solid var(--ws-text-tertiary)', width: 44, minWidth: 44, textAlign: 'right', padding: '6px 10px', color: 'var(--ws-text-quaternary)', fontSize: 11.5, fontWeight: 400 }}>#</th>
                          {shownPreviewColumns.map(col => (
                            <th key={col.name} style={{ position: 'sticky', top: 0, zIndex: 2, background: 'var(--ws-bg)', borderBottom: '1px solid var(--ws-text-tertiary)', borderRight: '1px solid var(--ws-text-tertiary)', textAlign: 'left', padding: 0, fontWeight: 500 }}>
                              <span style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', whiteSpace: 'nowrap' }}>
                                <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ws-text)' }}>{col.name}</span>
                                {col.isPrimaryKey && (
                                  <DarkTooltip label="Primary key" style={{ flexShrink: 0 }}>
                                    {renderIconByName('key', 12, PK_GOLD)}
                                  </DarkTooltip>
                                )}
                                <TypeBadge type={col.type} darkTooltip />
                              </span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {previewData.rows.map((row, i) => (
                          <tr key={i} style={i % 2 === 1 ? { background: 'var(--ws-bg-subtle)' } : undefined}>
                            <td style={{ borderBottom: '1px solid var(--ws-text-tertiary)', borderRight: '1px solid var(--ws-text-tertiary)', padding: '6px 10px', width: 44, minWidth: 44, textAlign: 'right', color: 'var(--ws-text-quaternary)', fontSize: 11.5, background: 'var(--ws-bg-subtle)' }}>{previewPage * PREVIEW_PAGE_SIZE + i + 1}</td>
                            {shownPreviewColumns.map(col => (
                              <td key={col.name} style={{ borderBottom: '1px solid var(--ws-text-tertiary)', borderRight: '1px solid var(--ws-text-tertiary)', padding: '6px 12px', whiteSpace: 'nowrap', color: 'var(--ws-text)' }}>
                                {row[col.name] != null ? String(row[col.name]) : <span style={{ color: 'var(--ws-text-quaternary)' }}>null</span>}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  </>
                ) : contentPreview ? (
                  /* ── Content-based preview (Notion pages, Box files, etc.) ── */
                  <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
                    {/* Metadata bar */}
                    <div style={{
                      display: 'flex', flexWrap: 'wrap', gap: 16, padding: '12px 20px',
                      background: 'var(--ws-bg-subtle)', borderBottom: '1px solid var(--ws-border)', fontSize: 12, color: 'var(--ws-text-secondary)',
                    }}>
                      {contentPreview.metadata.wordCount != null && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /></svg>
                          {contentPreview.metadata.wordCount.toLocaleString()} words
                        </span>
                      )}
                      {contentPreview.metadata.blockCount != null && contentPreview.metadata.blockCount > 0 && (
                        <span>{contentPreview.metadata.blockCount} blocks</span>
                      )}
                      {contentPreview.metadata.subPages != null && contentPreview.metadata.subPages > 0 && (
                        <span>{contentPreview.metadata.subPages} sub-pages</span>
                      )}
                      {contentPreview.metadata.lastEditedAt && (
                        <span>Edited {new Date(contentPreview.metadata.lastEditedAt).toLocaleDateString()}</span>
                      )}
                      {contentPreview.metadata.size && (
                        <span>{typeof contentPreview.metadata.size === 'number' ? `${(contentPreview.metadata.size / 1024).toFixed(1)} KB` : contentPreview.metadata.size}</span>
                      )}
                      {contentPreview.metadata.url && (
                        <a href={contentPreview.metadata.url} target="_blank" rel="noopener noreferrer"
                          style={{ color: '#2d72d2', textDecoration: 'none' }}>
                          Open in source ↗
                        </a>
                      )}
                    </div>

                    {/* Content body */}
                    <div style={{ flex: 1, overflow: 'auto', padding: '20px 24px' }}>
                      {contentPreview.content ? (
                        <div style={{
                          fontSize: 13, lineHeight: 1.7, color: 'var(--ws-text)',
                          whiteSpace: 'pre-wrap', wordBreak: 'break-word',
                          maxWidth: 800, fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
                        }}>
                          {contentPreview.content.length > 10000
                            ? contentPreview.content.substring(0, 10000) + '\n\n… (truncated)'
                            : contentPreview.content}
                        </div>
                      ) : (
                        <div style={{ textAlign: 'center', padding: '40px 20px', color: 'var(--ws-text-tertiary)' }}>
                          <p style={{ margin: '0 0 4px', fontWeight: 500, color: 'var(--ws-text-secondary)', fontSize: 14 }}>No content extracted</p>
                          <p style={{ margin: 0, fontSize: 12 }}>This page may be empty or contain only embeds/images.</p>
                        </div>
                      )}
                    </div>

                    {/* Footer */}
                    <div style={{
                      padding: '8px 20px', fontSize: 11, color: 'var(--ws-text-tertiary)',
                      borderTop: '1px solid var(--ws-border)', background: 'var(--ws-bg-subtle)',
                    }}>
                      Live preview from remote source · Content will be synced as-is when you create a sync
                    </div>
                  </div>
                ) : (
                  <div style={{ padding: 24 }}>
                    <div style={{ padding: '12px 16px', background: 'var(--ws-bg-subtle)', borderRadius: 4, border: '1px solid var(--ws-border)', marginBottom: 16 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', marginBottom: 4 }}>{previewResource.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)' }}>{previewResource.path} · {previewResource.size} · {previewResource.lastUpdated}</div>
                    </div>
                    <div style={{ textAlign: 'center', padding: '32px 20px', color: 'var(--ws-text-tertiary)', fontSize: 13 }}>
                      <p style={{ margin: '0 0 8px', fontWeight: 500, color: 'var(--ws-text-secondary)' }}>This resource is empty or preview is not available</p>
                      <p style={{ margin: 0, fontSize: 12 }}>The resource has no data, or live preview is not supported for this source type.</p>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </main>

        {/* ══ RIGHT — Sync Panel ══ */}
        <SyncPanel
          selectedResources={selectedResources}
          outputFolder={outputFolder}
          outputFolderInfo={outputFolderInfo || null}
          onOutputFolderChange={onOutputFolderChange}
          onRemoveResource={removeResource}
          onCreateSync={handleCreateSync}
          isSyncing={isSyncing}
          existingDatasets={existingDatasets}
          collidingDatasets={collidingDatasets}
          targetSchemaName={targetSchemaName}
          targetCatalogName={targetCatalogName}
          userId={userId}
        />
      </div>
    </div>
  );
}
