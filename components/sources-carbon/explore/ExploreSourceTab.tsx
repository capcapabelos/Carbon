// components/sources-carbon/explore/ExploreSourceTab.tsx
// Carbon version of components/sources/explore/ExploreSource.tsx — same
// contract, same business logic (resource tree, live remote preview with
// pagination, sync selection, existing/colliding dataset detection), rebuilt
// end-to-end with Carbon primitives:
//   · Resource tree      → ResourceTreeSidebar.tsx (TreeView, shared with the
//                          Connection settings tab's preview panel)
//   · Info banners        → InlineNotification        (was colored <p> boxes)
//   · Resource list        → DataTable + TableSelectRow/All (was custom
//                            circle-plus SVG buttons — real, keyboard-operable
//                            checkboxes instead)
//   · Loading state        → DataTableSkeleton         (was random-width
//                            skeleton spans)
//   · Sync panel            → SyncPanel.tsx (Carbon, see that file)
// The remote-schema preview grid (dynamic per-resource columns) stays plain
// <table> markup styled with `--cds-*` tokens — Carbon's DataTable assumes a
// fixed, known column set, which doesn't fit a runtime-discovered schema.

'use client';

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  Search, Button, IconButton, InlineNotification, Tag,
  DataTable, Table, TableHead, TableRow, TableHeader, TableBody, TableCell, TableContainer,
  TableSelectRow, TableSelectAll, DataTableSkeleton,
} from '@carbon/react';
import {
  Folder, Add, Checkmark, ArrowLeft, ChevronLeft, ChevronRight,
  WarningAltFilled, Document, Launch, DataTable as DataTableIcon, Key,
  type CarbonIconType,
} from '@carbon/icons-react';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import SyncPanel from './SyncPanel';
import ResourceTreeSidebar from './ResourceTreeSidebar';
import styles from './exploreSource.module.css';

/** Carbon icon per resource kind — table gets the DataTable glyph, everything
 *  else (file/page/channel/label) reads as a generic document. Exported so
 *  SyncPanel renders the same icon per resource in its selected-resources list. */
export const RESOURCE_ICON: Record<SourceResource['type'], CarbonIconType> = {
  table: DataTableIcon,
  folder: Folder,
  file: Document,
  page: Document,
  channel: Document,
  label: Document,
};

const PREVIEW_PAGE_SIZE = 100;

// ============================================================================
// TYPES (exported for reuse — SyncPanel + SourceDetailView import these)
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

interface ExploreSourceTabProps {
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

const RESOURCE_HEADERS = [
  { key: 'name', header: 'Name' },
  { key: 'path', header: 'Path' },
  { key: 'size', header: 'Size' },
  { key: 'lastUpdated', header: 'Last updated' },
];

// ============================================================================
// COMPONENT
// ============================================================================

export default function ExploreSourceTab({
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
}: ExploreSourceTabProps) {
  const [treeFilter, setTreeFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewResource, setPreviewResource] = useState<SourceResource | null>(null);
  const [previewData, setPreviewData] = useState<{ columns: { name: string; type: string; isPrimaryKey?: boolean }[]; rows: Record<string, any>[]; totalRows: number } | null>(null);
  const [contentPreview, setContentPreview] = useState<{ title: string; content: string; metadata: Record<string, any> } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewPage, setPreviewPage] = useState(0);
  // Cursor history for cursor-paginated services (DynamoDB, etc.). cursors[i] =
  // the opaque cursor needed to fetch page i. cursors[0] is always null.
  const [previewCursors, setPreviewCursors] = useState<(string | null)[]>([null]);
  const [colSearch, setColSearch] = useState('');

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
  const [targetCatalogName, setTargetCatalogName] = useState<string | null>(null);

  const resourceById = useMemo(() => new Map(resources.map(r => [r.id, r])), [resources]);

  const filteredResources = useMemo(() => {
    if (!treeFilter.trim()) return resources;
    const q = treeFilter.toLowerCase();
    return resources.filter(r => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q));
  }, [resources, treeFilter]);

  const selectedResources = useMemo(
    () => resources.filter(r => selectedIds.has(r.id)),
    [resources, selectedIds],
  );

  // Check existing datasets on load and after sync completes. Source of truth
  // is `project_files` (what the user actually sees in their folders), so the
  // warning fires iff there is an actual visible dataset file for this credential.
  useEffect(() => {
    if (!userId || !credentialId || resources.length === 0) return;
    const checkExisting = async () => {
      try {
        const resp = await fetch(
          `/api/projects?scope=source_schema_datasets&userId=${userId}&credentialId=${credentialId}`,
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

  // Preview resource data — queries the LIVE remote source.
  const OAUTH_PREVIEW_SERVICES = useMemo(() => new Set<string>([]), []);

  const fetchPreviewPage = useCallback(async (resource: SourceResource, page: number, cursor: string | null = null) => {
    if (!userId) return;
    setPreviewLoading(true);
    try {
      const isOAuth = OAUTH_PREVIEW_SERVICES.has(serviceId);
      const offset = page * PREVIEW_PAGE_SIZE;

      let previewUrl: string;
      if (isOAuth) {
        previewUrl = `/api/integrations/${serviceId}/preview?userId=${userId}&resourceId=${encodeURIComponent(resource.id)}&table=${encodeURIComponent(resource.name)}&resourceType=${encodeURIComponent(resource.type)}`;
      } else {
        if (!credentialId) return;
        const schema = resource.path.includes('.') ? resource.path.split('.')[0] : 'public';
        const pageParam = cursor ? `&cursor=${encodeURIComponent(cursor)}` : `&offset=${offset}`;
        previewUrl = `/api/integrations/${serviceId}/preview?userId=${userId}&credentialId=${credentialId}&table=${encodeURIComponent(resource.name)}&schema=${encodeURIComponent(schema)}&limit=${PREVIEW_PAGE_SIZE}${pageParam}`;
      }

      const previewResp = await fetch(previewUrl);

      if (previewResp.ok) {
        const data = await previewResp.json();

        if (data.previewType === 'content') {
          setContentPreview({
            title: data.title || resource.name,
            content: data.content || '',
            metadata: data.metadata || {},
          });
          return;
        }

        if (data.columns?.length > 0 || data.rows?.length > 0) {
          setPreviewData({
            columns: data.columns || [],
            rows: data.rows || [],
            totalRows: data.totalRows || data.rows?.length || 0,
          });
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
            d.name === resource.name || d.name === resource.path,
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
      console.warn('[ExploreSourceTab] Preview fetch failed:', err);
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
    const hasCursorNext = previewCursors[next] !== undefined && previewCursors[next] !== null;
    const hasOffsetNext = next * PREVIEW_PAGE_SIZE < previewData.totalRows;
    if (!hasCursorNext && !hasOffsetNext) return;
    setPreviewPage(next);
    fetchPreviewPage(previewResource, next, previewCursors[next] ?? null);
  }, [previewResource, previewPage, previewData, previewCursors, fetchPreviewPage]);

  // ── Resource list DataTable rows/selection ──
  const resourceRows = useMemo(
    () => filteredResources.map(r => ({ id: r.id, name: r.name, path: r.path, size: r.size, lastUpdated: r.lastUpdated })),
    [filteredResources],
  );
  const selectableResources = useMemo(
    () => filteredResources.filter(r => !existingDatasets.has(r.name)),
    [filteredResources, existingDatasets],
  );
  const selectedSelectableCount = selectableResources.filter(r => selectedIds.has(r.id)).length;
  const allSelectableSelected = selectableResources.length > 0 && selectedSelectableCount === selectableResources.length;
  const someSelectableSelected = selectedSelectableCount > 0 && !allSelectableSelected;

  const handleSelectAll = useCallback(() => {
    setSelectedIds(prev => {
      if (allSelectableSelected) {
        const next = new Set(prev);
        selectableResources.forEach(r => next.delete(r.id));
        return next;
      }
      const next = new Set(prev);
      selectableResources.forEach(r => next.add(r.id));
      return next;
    });
  }, [allSelectableSelected, selectableResources]);

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.bleed}>
      {credentialsUnverified ? (
        <InlineNotification
          kind="warning"
          lowContrast
          hideCloseButton
          title="This source was created without valid credentials."
          subtitle="Its resources can't be previewed. Add valid credentials in Connection settings to connect and load a preview."
        />
      ) : (
        <InlineNotification
          kind="info"
          lowContrast
          hideCloseButton
          title="You are previewing resources on the remote system that have not been synced yet."
          subtitle="Select resources from the resource list, then create a sync to import the data."
        />
      )}

      <div className={styles.layout}>

        {/* ══ LEFT — resource tree ══ */}
        <ResourceTreeSidebar
          resources={resources}
          isLoading={isLoading}
          filter={treeFilter}
          onFilterChange={setTreeFilter}
          onRefresh={onRefresh}
          onSelectResource={handlePreviewResource}
          syncedNames={existingDatasets}
          credentialsUnverified={credentialsUnverified}
        />

        {/* ══ CENTER — resource list / preview ══ */}
        <main className={styles.center}>

          {isLoading ? (
            <DataTableSkeleton headers={[{ header: '' }, ...RESOURCE_HEADERS]} rowCount={8} showHeader={false} showToolbar={false} />
          ) : !previewResource ? (
            resources.length > 0 ? (
              <>
                <div className={styles.toolbarRow}>
                  <span className={styles.resourceCount}>{filteredResources.length} resource{filteredResources.length !== 1 ? 's' : ''} found</span>
                  <Search
                    size="sm"
                    labelText="Filter resources"
                    placeholder="Filter resources…"
                    value={treeFilter}
                    onChange={(e) => setTreeFilter(e.target.value)}
                  />
                </div>

                <div className={styles.centerScroll}>
                  <DataTable rows={resourceRows} headers={RESOURCE_HEADERS} size="md">
                    {({ rows, headers, getHeaderProps, getRowProps, getTableProps }: any) => (
                      <TableContainer>
                        <Table {...getTableProps()}>
                          <TableHead>
                            <TableRow>
                              <TableSelectAll
                                id="explore-select-all"
                                name="explore-select-all"
                                checked={allSelectableSelected}
                                indeterminate={someSelectableSelected}
                                disabled={selectableResources.length === 0}
                                onSelect={handleSelectAll}
                              />
                              {headers.map((header: any) => (
                                <TableHeader {...getHeaderProps({ header })} key={header.key}>{header.header}</TableHeader>
                              ))}
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {rows.map((row: any) => {
                              const resource = resourceById.get(row.id)!;
                              const isAlreadySynced = existingDatasets.has(resource.name);
                              const isSelected = selectedIds.has(resource.id);
                              return (
                                <TableRow {...getRowProps({ row })} key={row.id}>
                                  <TableSelectRow
                                    id={`select-${row.id}`}
                                    name={`select-${row.id}`}
                                    checked={isAlreadySynced || isSelected}
                                    disabled={isAlreadySynced}
                                    onSelect={() => toggleAddToSync(resource)}
                                    aria-label={isSelected ? 'Remove from sync' : 'Add to sync'}
                                  />
                                  {row.cells.map((cell: any) => {
                                    if (cell.info.header === 'name') {
                                      const ResourceIcon = RESOURCE_ICON[resource.type];
                                      return (
                                        <TableCell key={cell.id}>
                                          <button type="button" className={styles.nameCell} onClick={() => handlePreviewResource(resource)}>
                                            <ResourceIcon size={16} style={{ fill: 'var(--cds-icon-secondary)', flexShrink: 0 }} />
                                            <span className={styles.nameCellText}>{resource.name}</span>
                                          </button>
                                        </TableCell>
                                      );
                                    }
                                    if (cell.info.header === 'path') {
                                      return <TableCell key={cell.id} className={styles.pathCell}>{String(cell.value ?? '')}</TableCell>;
                                    }
                                    return <TableCell key={cell.id}>{String(cell.value ?? '')}</TableCell>;
                                  })}
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}
                  </DataTable>
                </div>
              </>
            ) : credentialsUnverified ? (
              <div className={styles.emptyState}>
                <span className={styles.emptyStateIcon}><WarningAltFilled size={48} /></span>
                <h3 className={styles.emptyStateTitle}>No preview available</h3>
                <p className={styles.emptyStateDesc}>
                  This source was created without valid credentials, so Node can&apos;t connect to list or
                  preview its resources. Add valid credentials in Connection settings to load a preview.
                </p>
              </div>
            ) : (
              <div className={styles.emptyState}>
                <span className={styles.emptyStateIcon}><Document size={48} /></span>
                <h3 className={styles.emptyStateTitle}>Select a resource to preview data</h3>
                <p className={styles.emptyStateDesc}>
                  Select a resource from the left sidebar to preview it here.
                  To synchronize it into Node, add it to the sync from the resource list.
                </p>
              </div>
            )
          ) : (
            /* ── Resource selected: preview ── */
            <>
              <div className={styles.previewHeaderBar}>
                <IconButton kind="ghost" size="sm" label="Back" onClick={() => { setPreviewResource(null); setContentPreview(null); setColSearch(''); }}>
                  <ArrowLeft size={16} />
                </IconButton>

                <Tag type="cool-gray" size="md" className={styles.previewTag} title={previewResource.name} renderIcon={RESOURCE_ICON[previewResource.type]}>
                  {previewResource.type === 'table'
                    ? `${previewResource.path.includes('.') ? previewResource.path.split('.')[0] : 'public'}.${previewResource.name}`
                    : contentPreview?.title || previewResource.name}
                </Tag>

                <span className={styles.previewSpacer} />

                {previewData && previewData.columns.length > 0 && (() => {
                  const totalPages = Math.max(1, Math.ceil(previewData.totalRows / PREVIEW_PAGE_SIZE));
                  const isFirst = previewPage === 0;
                  const hasNext = !!previewCursors[previewPage + 1] || (previewPage + 1) * PREVIEW_PAGE_SIZE < previewData.totalRows;
                  return (
                    <span className={styles.previewMeta}>
                      <span>
                        Showing {(previewPage * PREVIEW_PAGE_SIZE + 1).toLocaleString()}–
                        {(previewPage * PREVIEW_PAGE_SIZE + previewData.rows.length).toLocaleString()} of{' '}
                        {previewData.totalRows.toLocaleString()} rows · {previewData.columns.length} columns
                      </span>
                      <span className={styles.previewPager}>
                        <IconButton kind="ghost" size="sm" label="Previous page" disabled={isFirst || previewLoading} onClick={handlePrevPreviewPage}>
                          <ChevronLeft size={16} />
                        </IconButton>
                        Page {previewPage + 1} of {totalPages.toLocaleString()}
                        <IconButton kind="ghost" size="sm" label="Next page" disabled={!hasNext || previewLoading} onClick={handleNextPreviewPage}>
                          <ChevronRight size={16} />
                        </IconButton>
                      </span>
                    </span>
                  );
                })()}

                {previewData && previewData.columns.length > 0 && (
                  <Search
                    size="sm"
                    labelText="Search columns"
                    placeholder="Search columns…"
                    value={colSearch}
                    onChange={(e) => setColSearch(e.target.value)}
                    className={styles.previewColSearch}
                  />
                )}

                <Button
                  kind={selectedIds.has(previewResource.id) ? 'tertiary' : 'primary'}
                  size="sm"
                  renderIcon={selectedIds.has(previewResource.id) ? Checkmark : Add}
                  onClick={() => toggleAddToSync(previewResource)}
                >
                  {selectedIds.has(previewResource.id)
                    ? 'Added to sync'
                    : `Add ${previewResource.type === 'page' ? 'page' : previewResource.type === 'file' ? 'file' : 'dataset'} to sync`}
                </Button>
              </div>

              <div className={styles.previewBody}>
                {previewLoading && !previewData ? (
                  <div className={styles.previewLoading}>Loading preview…</div>
                ) : previewData && previewData.columns.length > 0 ? (
                  <div className={styles.previewTableScroll}>
                    <table className={styles.previewTable}>
                      <thead>
                        <tr>
                          <th className={`${styles.previewTh} ${styles.previewThIndex}`}>#</th>
                          {shownPreviewColumns.map(col => (
                            <th key={col.name} className={styles.previewTh}>
                              <span className={styles.previewThInner}>
                                <span>{col.name}</span>
                                {col.isPrimaryKey && (
                                  <span title="Primary key" style={{ display: 'inline-flex' }}>
                                    <Key size={12} style={{ fill: 'var(--cds-support-warning)' }} />
                                  </span>
                                )}
                                <TypeBadge type={col.type} />
                              </span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {previewData.rows.map((row, i) => (
                          <tr key={i} className={i % 2 === 1 ? styles.previewRowAlt : undefined}>
                            <td className={styles.previewTdIndex}>{previewPage * PREVIEW_PAGE_SIZE + i + 1}</td>
                            {shownPreviewColumns.map(col => (
                              <td key={col.name} className={styles.previewTd}>
                                {row[col.name] != null ? String(row[col.name]) : <span className={styles.previewTdNull}>null</span>}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : contentPreview ? (
                  <>
                    <div className={styles.contentMetaBar}>
                      {contentPreview.metadata.wordCount != null && (
                        <span className={styles.contentMetaItem}><Document size={14} /> {contentPreview.metadata.wordCount.toLocaleString()} words</span>
                      )}
                      {contentPreview.metadata.blockCount != null && contentPreview.metadata.blockCount > 0 && (
                        <span className={styles.contentMetaItem}>{contentPreview.metadata.blockCount} blocks</span>
                      )}
                      {contentPreview.metadata.subPages != null && contentPreview.metadata.subPages > 0 && (
                        <span className={styles.contentMetaItem}>{contentPreview.metadata.subPages} sub-pages</span>
                      )}
                      {contentPreview.metadata.lastEditedAt && (
                        <span className={styles.contentMetaItem}>Edited {new Date(contentPreview.metadata.lastEditedAt).toLocaleDateString()}</span>
                      )}
                      {contentPreview.metadata.size && (
                        <span className={styles.contentMetaItem}>
                          {typeof contentPreview.metadata.size === 'number' ? `${(contentPreview.metadata.size / 1024).toFixed(1)} KB` : contentPreview.metadata.size}
                        </span>
                      )}
                      {contentPreview.metadata.url && (
                        <a href={contentPreview.metadata.url} target="_blank" rel="noopener noreferrer" className={styles.contentMetaItem}>
                          Open in source <Launch size={14} />
                        </a>
                      )}
                    </div>

                    <div className={styles.contentBody}>
                      {contentPreview.content ? (
                        <div className={styles.contentText}>
                          {contentPreview.content.length > 10000
                            ? contentPreview.content.substring(0, 10000) + '\n\n… (truncated)'
                            : contentPreview.content}
                        </div>
                      ) : (
                        <div className={styles.emptyState}>
                          <h3 className={styles.emptyStateTitle}>No content extracted</h3>
                          <p className={styles.emptyStateDesc}>This page may be empty or contain only embeds/images.</p>
                        </div>
                      )}
                    </div>

                    <div className={styles.contentFooter}>
                      Live preview from remote source · Content will be synced as-is when you create a sync
                    </div>
                  </>
                ) : (
                  <>
                    <div className={styles.resourceEntry}>
                      <div className={styles.resourceEntryName}>{previewResource.name}</div>
                      <div className={styles.resourceEntryMeta}>{previewResource.path} · {previewResource.size} · {previewResource.lastUpdated}</div>
                    </div>
                    <div className={styles.emptyState}>
                      <h3 className={styles.emptyStateTitle}>This resource is empty or preview is not available</h3>
                      <p className={styles.emptyStateDesc}>The resource has no data, or live preview is not supported for this source type.</p>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </main>

        {/* ══ RIGHT — sync panel ══ */}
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
