'use client';

// components/workspace/tabs/mediaset/DataAssetView.tsx
// Dedicated full-screen view for a data asset opened from Project & Files
// (or the Warehouse Explorer's Preview action). Renders three kinds,
// discriminated by deepState.kind:
//   · 'dataset'              — a structured dataset (schema grid + SQL console)
//   · 'unstructured_dataset' — a raw file collection, schema applied on demand
//   · 'media_set'            — a media gallery / lightbox over uploaded items
// All three are backed by a `datasets` row whose dataset_rows it fetches by
// id. This is the Carbon migration of the legacy hand-styled view — every
// data-fetching effect and piece of business logic below is preserved
// unchanged; only the rendering layer moved to Carbon components/tokens.
// ArtifactBreadcrumb/AppMenuBar/InlineRename/MoveArtifactModal/
// ConfirmDialog/ShareResourceModal/SchemaColumnList/TypeBadge stay as they
// are — all reused by 8-10+ other views across the app, out of scope for
// this pass (see the migration plan).

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';
import { Breadcrumb, BreadcrumbItem, Button, MenuButton, MenuItem, MenuItemDivider, IconButton } from '@carbon/react';
import { Terminal, Notebook, Download, DataBase, FlowData, ChartRelationship, UserMultiple, Copy } from '@carbon/icons-react';
import AppTopBar from '@/components/workspace-carbon/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import { createAnalysisNotebook } from '@/components/workspace/tabs/pipelines/analyzeInJupyter';
import { downloadDatasetCsv } from '@/components/workspace/tabs/pipelines/downloadDatasetCsv';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { extOf } from '@/lib/media/mediaTypes';
import { useArtifactPath } from '@/lib/projects/useArtifactPath';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { buildArtifactRid } from '@/lib/projects/artifactRid';
import MediaLightbox from './MediaLightbox';
import UploadSummaryModal, { type UploadFileResult } from './UploadSummaryModal';
import UploadFilesModal from '@/components/workspace/tabs/projects/UploadFilesModal';
import AboutSidebar, { type AboutSideTab } from './components/AboutSidebar';
import MediaGalleryPane from './components/MediaGalleryPane';
import DatasetGridPane, { type SchemaColumn, type GridViewState } from './components/DatasetGridPane';
import SqlConsoleDock from './SqlConsoleDock';
import { fmtRelative, formatBytes, describeSchema, describeSize, parseRow, type ManifestItem } from './shared';
import styles from './dataAssetView.module.css';

interface DataAssetDeepState {
  kind?: 'media_set' | 'unstructured_dataset' | 'dataset';
  mediaSetFileId?: string;
  mediaSetName?: string;
  datasetId?: string;
  projectId?: string;
  warehouseCrumb?: string[];
}

const KIND_VIEW = {
  media_set: { icon: 'media', color: '#2d72d2', typeLabel: 'Media set', noun: 'media set', itemNoun: 'item', fileType: 'media_set' as const, tabular: false },
  unstructured_dataset: { icon: 'th', color: '#8A9BA8', typeLabel: 'Raw dataset', noun: 'dataset', itemNoun: 'file', fileType: 'unstructured_dataset' as const, tabular: true },
  dataset: { icon: 'th', color: '#2D8659', typeLabel: 'Dataset', noun: 'dataset', itemNoun: 'row', fileType: 'dataset' as const, tabular: true },
} as const;

interface DatasetRecord {
  created_at?: string;
  updated_at?: string;
  last_sync_at?: string;
  service?: string;
  size_bytes?: number;
  row_count?: number;
  column_count?: number;
  content_type?: string;
  schema?: SchemaColumn[] | null;
  metadata?: { multimodal?: boolean; schema_label?: string } | null;
}

const PAGE_SIZE = 100;
const TABULARIZABLE_EXTS = new Set(['csv', 'tsv', 'txt', 'xlsx', 'xls', 'xlsm', 'json', 'jsonl', 'ndjson']);

function RidRow({ rid }: { rid: string }) {
  const copy = () => { try { navigator.clipboard?.writeText(rid); } catch { /* noop */ } };
  return (
    <div className={styles.ridBox}>
      <input readOnly value={rid} className={styles.ridInput} onFocus={(e) => e.currentTarget.select()} />
      <button type="button" title="Copy RID" className={styles.ridCopyBtn} onClick={copy}>
        <Copy size={12} />
      </button>
    </div>
  );
}

export default function DataAssetView({ deepState }: { deepState?: DataAssetDeepState }) {
  const kind = deepState?.kind ?? 'media_set';
  const cfg = KIND_VIEW[kind];
  const fileId = deepState?.mediaSetFileId ?? null;
  const warehouseCrumb = deepState?.warehouseCrumb;
  const warehouseFqn: string | undefined = warehouseCrumb && warehouseCrumb.length >= 2 ? warehouseCrumb.slice(1).join('.') : undefined;
  const { user } = useUser();
  const ws = useWorkspace();
  const router = useRouter();
  const slug = useWorkspaceSlug();
  const artifactPath = useArtifactPath(fileId);

  const [name, setName] = useState(deepState?.mediaSetName || cfg.typeLabel);
  useEffect(() => { setName(deepState?.mediaSetName || cfg.typeLabel); }, [deepState?.mediaSetName, cfg.typeLabel]);

  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sqlOpen, setSqlOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);
  const fav = useArtifactFavorite(fileId);
  const trash = useArtifactTrash(fileId);

  const openInFiles = useCallback((projectId: string, folderId?: string | null) => {
    ws.navigateTo({ id: 'files', type: 'files', label: 'Files', deepState: folderId ? { projectId, folderId } : { projectId } });
  }, [ws]);

  const handleRename = async (next: string) => {
    if (!fileId) throw new Error('Rename failed');
    const res = await fetch('/api/projects', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: fileId, type: 'file', updates: { name: next } }),
    });
    if (res.status === 409) throw new Error(`A ${cfg.noun} with that name already exists here.`);
    if (!res.ok) throw new Error('Rename failed');
    setName(next);
  };

  const [datasetId, setDatasetId] = useState<string | null>(deepState?.datasetId ?? null);
  const [items, setItems] = useState<ManifestItem[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, any>[]>([]);
  const [record, setRecord] = useState<DatasetRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [sideTab, setSideTab] = useState<AboutSideTab>('about');
  const [importOpen, setImportOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [uploadSummary, setUploadSummary] = useState<{ results: UploadFileResult[]; submitted: number; uploaded: number; failed: number } | null>(null);
  const [autoApplyTried, setAutoApplyTried] = useState(false);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [totalRows, setTotalRows] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const pageSize = cfg.tabular ? PAGE_SIZE : 500;
  const [fileMeta, setFileMeta] = useState<Record<string, any>>({});
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [description, setDescription] = useState('');

  const appendFiles = useCallback(async (files: FileList | File[], importType: 'update' | 'snapshot' = 'update') => {
    if (!datasetId) return;
    const list = Array.from(files);
    if (!list.length) return;
    const fd = new FormData();
    fd.append('datasetId', datasetId);
    fd.append('importType', importType);
    list.forEach((f) => fd.append('file', f));
    try {
      const r = await fetch('/api/projects/media-set/append', { method: 'POST', body: fd });
      const json = await r.json().catch(() => null);
      if (!r.ok || !json) { toast.error(json?.message || 'Failed to import files'); return; }
      setUploadSummary({ results: json.results || [], submitted: json.submitted ?? list.length, uploaded: json.uploaded ?? 0, failed: json.failed ?? 0 });
      if ((json.uploaded ?? 0) > 0) setReload((n) => n + 1);
    } catch {
      toast.error('Failed to import files');
    }
  }, [datasetId]);

  const applySchema = useCallback(async (silent = false): Promise<boolean> => {
    if (!datasetId) return false;
    try {
      const r = await fetch('/api/projects/media-set/apply-schema', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ datasetId }),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) { if (!silent) toast.error(json?.message || 'Could not apply a schema.'); return false; }
      if (!silent) toast.success(`Schema applied · ${json.columnCount} column${json.columnCount === 1 ? '' : 's'}`);
      setReload((n) => n + 1);
      return true;
    } catch {
      if (!silent) toast.error('Could not apply a schema.');
      return false;
    }
  }, [datasetId]);

  useEffect(() => {
    if (!fileId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/projects?scope=files_by_ids&ids=${encodeURIComponent(fileId)}`, { cache: 'no-store' });
        if (!r.ok) return;
        const d = await r.json();
        const f = Array.isArray(d?.files) ? d.files[0] : null;
        if (cancelled || !f) return;
        setFileMeta(f.metadata ?? {});
        setDescription(typeof f.metadata?.description === 'string' ? f.metadata.description : '');
      } catch { /* leave empty */ }
      finally { if (!cancelled) setMetaLoaded(true); }
    })();
    return () => { cancelled = true; };
  }, [fileId]);

  const saveGridView = useCallback((view: GridViewState) => {
    if (!fileId) return;
    setFileMeta((m) => ({ ...m, gridView: view }));
    fetch('/api/projects', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: fileId, type: 'file', updates: { metadata: { gridView: view } } }),
    }).catch(() => { /* best-effort */ });
  }, [fileId]);

  const saveDescription = useCallback(async (next: string) => {
    if (next === description) return;
    setDescription(next);
    if (!fileId) return;
    const meta = { ...fileMeta, description: next };
    setFileMeta(meta);
    try {
      const res = await fetch('/api/projects', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: fileId, type: 'file', updates: { metadata: meta } }),
      });
      if (!res.ok) toast.error('Could not save description');
    } catch { toast.error('Could not save description'); }
  }, [fileId, fileMeta, description]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      let id: string | null = (deepState?.datasetId && kind !== 'dataset') ? deepState.datasetId : null;
      const lookupFileId = deepState?.mediaSetFileId;
      if (!id && lookupFileId) {
        try {
          const r = await fetch(`/api/datasets?fileId=${encodeURIComponent(lookupFileId)}`);
          if (r.ok) { const { dataset } = await r.json(); id = dataset?.id ?? null; }
        } catch { /* fall through to the carried id */ }
      }
      if (!id) id = deepState?.datasetId ?? null;
      if (cancelled) return;
      if (!id) { setError(`${cfg.typeLabel} not found.`); setLoading(false); return; }
      setDatasetId(id);
      setPage(0);
    })();
    return () => { cancelled = true; };
  }, [deepState?.mediaSetFileId, deepState?.datasetId, kind, reload, cfg.typeLabel]);

  useEffect(() => {
    if (!datasetId) return;
    let cancelled = false;
    (async () => {
      setLoadingRows(true);
      setError(null);
      try {
        const params = new URLSearchParams({ datasetId, rows: 'true', page: String(page), pageSize: String(pageSize) });
        const r = await fetch(`/api/datasets?${params.toString()}`);
        if (!r.ok) throw new Error(`Failed to load ${cfg.noun}.`);
        const json = await r.json();
        if (cancelled) return;
        const rows: Array<{ data: Record<string, any> }> = json.rows || [];
        setItems(rows.map((row) => parseRow(row.data)));
        setRawRows(rows.map((row) => row.data));
        setRecord(json.dataset ?? null);
        setTotalRows(json.totalRows ?? rows.length);
        setHasMore(json.hasMore ?? false);
      } catch (e: any) {
        if (!cancelled) setError(e?.message || `Failed to load ${cfg.noun}.`);
      } finally {
        if (!cancelled) { setLoading(false); setLoadingRows(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId, page, pageSize, reload, cfg.noun]);

  const handlePageChange = useCallback((p: number) => { setPage(Math.max(0, p)); }, []);

  const updatedAt = record?.updated_at || record?.last_sync_at || items[0]?.timestamp || null;
  const createdAt = record?.created_at || items[0]?.timestamp || null;
  const creatorName = user?.fullName || null;
  const multimodal = !!record?.metadata?.multimodal;
  const schemaApplied = record?.content_type === 'table' || kind === 'dataset';
  const appliedSchema = useMemo<SchemaColumn[]>(() => {
    const s = (record?.schema ?? []) as SchemaColumn[];
    if (s.length) return s;
    if (kind === 'dataset' && rawRows.length) return Object.keys(rawRows[0]).map((n) => ({ name: n, type: 'string' }));
    return s;
  }, [record?.schema, rawRows, kind]);

  const singleTabularizable = !loading && !schemaApplied && items.length === 1 && TABULARIZABLE_EXTS.has(extOf(items[0].path));
  const shouldAutoApply = cfg.tabular && singleTabularizable && !autoApplyTried;
  useEffect(() => { setAutoApplyTried(false); }, [datasetId]);
  useEffect(() => {
    if (!shouldAutoApply) return;
    let cancelled = false;
    (async () => {
      const ok = await applySchema(true);
      if (!cancelled && !ok) setAutoApplyTried(true);
    })();
    return () => { cancelled = true; };
  }, [shouldAutoApply, applySchema]);

  const rid = fileId ? buildArtifactRid(kind, fileId) : '';
  const locationStr = '/' + [artifactPath.space, artifactPath.projectName, ...artifactPath.folders.map((f) => f.name), name].filter(Boolean).join('/');
  const copy = (text: string) => { try { navigator.clipboard?.writeText(text); } catch { /* noop */ } };

  const metaGroupA: Array<[string, React.ReactNode]> = [
    ['Updated', fmtRelative(updatedAt)],
    ['Created', <>{fmtRelative(createdAt)}{creatorName ? <> by <span className={styles.link}>{creatorName}</span></> : null}</>],
    ['Location', (
      <span className={styles.wordBreak}>
        {warehouseCrumb ? warehouseCrumb.join(' / ') : locationStr}{' '}
        <button type="button" className={styles.linkBtn} onClick={() => copy(warehouseCrumb ? warehouseCrumb.join(' / ') : locationStr)}>Copy</button>
      </span>
    )],
  ];
  const metaGroupB: Array<[string, React.ReactNode]> = [
    ['Type', cfg.typeLabel],
    ['RID', <RidRow rid={rid} />],
    ...(kind === 'media_set' ? ([['Schema', describeSchema(items, multimodal)]] as Array<[string, React.ReactNode]>) : []),
    ['Size', describeSize(record?.row_count ?? items.length, record?.size_bytes ?? items.reduce((s, it) => s + it.bytes, 0), cfg.itemNoun)],
    ['Retention', 'Never delete'],
    ['Updated via', warehouseCrumb ? <>Warehouse</> : <>File imports • <button type="button" className={styles.linkBtn} onClick={() => copy(locationStr)}>Import</button></>],
  ];

  const assetKind = kind;
  const isDataset = assetKind === 'dataset';
  const showLineage = assetKind === 'dataset' || assetKind === 'unstructured_dataset';

  const handleActionMenu = async (id: string) => {
    const projectId = deepState?.projectId;
    switch (id) {
      case 'sql-console':
        setSqlOpen(true);
        break;
      case 'analyze-jupyter': {
        if (!datasetId) break;
        const target = await createAnalysisNotebook(datasetId, name);
        if (target) ws.navigateTo({ type: 'jupyter', label: target.label, deepState: { notebookId: target.notebookId, defaultTabPath: target.defaultTabPath } });
        break;
      }
      case 'download-csv':
        if (datasetId) void downloadDatasetCsv(datasetId, name);
        break;
      case 'new-pipeline': {
        if (!datasetId) break;
        let seedDatasetNode: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> };
        if (kind === 'unstructured_dataset') {
          seedDatasetNode = {
            id: fileId ?? datasetId, type: 'media_set', position: { x: 120, y: 120 },
            data: { name, kind: 'unstructured', imported: true, producedDatasetId: datasetId, schema: appliedSchema.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable ?? true })), createdAt: record?.created_at },
          };
        } else {
          const m = name.match(/^"?([^".]+)"?\."?([^"]+)"?$/);
          seedDatasetNode = {
            id: fileId ?? datasetId, type: 'dataset', position: { x: 120, y: 120 },
            data: { schema: m ? m[1] : undefined, table: m ? m[2] : name, columnCount: appliedSchema.length || record?.column_count || undefined, datasetId },
          };
        }
        ws.navigateTo({ type: 'pipelines', label: 'Pipeline', deepState: { create: 'pipeline', seedDatasetNode, locationProjectId: projectId } });
        break;
      }
      case 'explore-canvas': {
        if (!datasetId) break;
        const m = name.match(/^"?([^".]+)"?\."?([^"]+)"?$/);
        const schema = m ? m[1] : undefined;
        const table = m ? m[2] : name;
        const display = schema ? `"${schema}"."${table}"` : table;
        ws.navigateTo({
          type: 'graph', label: 'Lineage',
          deepState: {
            graphData: {
              name: `Explore: ${display}`,
              nodes: [{
                id: `node-${datasetId}-${Date.now()}`, objectId: datasetId, objectTypeId: '', objectTypeName: display,
                color: cfg.color, icon: cfg.icon, label: display,
                properties: { datasetId, table, schema, columnCount: appliedSchema.length || record?.column_count },
                x: 0, y: 0, isLineageMode: true,
              }],
              edges: [], viewport: { x: 0, y: 0, zoom: 1 },
            },
          },
        });
        break;
      }
      case 'create-object-type':
        if (datasetId) {
          ws.navigateTo({
            type: 'model', label: 'Ontology Manager',
            deepState: { createObjectTypeSource: { sourceId: datasetId, sourceName: name, sourceIcon: cfg.icon, sourceService: record?.service || 'dataset', datasetId, datasetName: name } },
          });
        }
        break;
    }
  };

  return (
    <div className={styles.shell}>
      <AppTopBar
        icon={cfg.icon}
        iconColor={cfg.color}
        strongBorder
        onIconClick={warehouseCrumb ? () => router.push(buildWorkspacePath(slug, datasetId ? `/warehouse?selectedItemId=${encodeURIComponent(datasetId)}` : '/warehouse')) : undefined}
        right={fileId ? (
          <>
            <MenuButton label="Actions" kind="ghost" size="sm">
              <MenuItem label="SQL Console" renderIcon={Terminal} onClick={() => handleActionMenu('sql-console')} />
              <MenuItem label="Analyze in Jupyter" renderIcon={Notebook} onClick={() => handleActionMenu('analyze-jupyter')} />
              <MenuItem label="Download as CSV" renderIcon={Download} onClick={() => handleActionMenu('download-csv')} />
              {isDataset && <MenuItem label="Create object type" renderIcon={DataBase} onClick={() => handleActionMenu('create-object-type')} />}
              <MenuItem label="Create new pipeline" renderIcon={FlowData} onClick={() => handleActionMenu('new-pipeline')} />
              {showLineage && (
                <>
                  <MenuItemDivider />
                  <MenuItem label="See in lineage" renderIcon={ChartRelationship} onClick={() => handleActionMenu('explore-canvas')} />
                </>
              )}
            </MenuButton>
            <IconButton kind="ghost" size="sm" label="Share" onClick={() => setSharing(true)}>
              <UserMultiple size={16} />
            </IconButton>
          </>
        ) : undefined}
        content={
          <>
            {warehouseCrumb ? (
              <Breadcrumb noTrailingSlash className={styles.warehouseCrumb}>
                {warehouseCrumb.map((seg, i) => {
                  const isLast = i === warehouseCrumb.length - 1;
                  if (isLast) return <span key={i} className={styles.warehouseCrumbCurrent}>{seg}</span>;
                  return (
                    <BreadcrumbItem
                      key={i}
                      href="#"
                      onClick={(e: React.MouseEvent) => {
                        e.preventDefault();
                        if (i === 0) ws.navigateTo({ id: 'organization', type: 'organization', label: 'Organization' });
                        else if (i === 1) router.push(buildWorkspacePath(slug, `/warehouse?openCatalog=${encodeURIComponent(warehouseCrumb[1])}`));
                        else if (i === 2) router.push(buildWorkspacePath(slug, `/warehouse?openSchemaCatalog=${encodeURIComponent(warehouseCrumb[1])}&openSchemaSchema=${encodeURIComponent(warehouseCrumb[2])}`));
                      }}
                    >
                      {seg}
                    </BreadcrumbItem>
                  );
                })}
              </Breadcrumb>
            ) : (
              <ArtifactBreadcrumb
                fileId={fileId}
                name={name}
                fallbackRoot={cfg.typeLabel}
                onOpenInFiles={openInFiles}
                onLeafDoubleClick={() => setRenaming(true)}
                renameNode={renaming ? (
                  <InlineRename
                    value={name}
                    onSubmit={handleRename}
                    onClose={() => setRenaming(false)}
                    checkAvailability={(n) => checkArtifactNameAvailable(fileId ?? '', n)}
                    width={220}
                  />
                ) : undefined}
              />
            )}
            <AppMenuBar
              resourceNoun={cfg.noun}
              fileId={fileId ?? undefined}
              pathLabel={`${cfg.typeLabel} / ${name}`}
              hideNewOpen
              onRename={fileId ? () => setRenaming(true) : undefined}
              onMove={fileId ? () => setMoving(true) : undefined}
              onShare={fileId ? () => setSharing(true) : undefined}
              favorite={fav.pinned}
              onToggleFavorite={fileId ? fav.toggle : undefined}
              trashed={trash.trashed}
              onTrash={fileId ? () => setConfirmAction('trash') : undefined}
              onRestore={fileId ? () => setConfirmAction('restore') : undefined}
              leadingDivider
            />
          </>
        }
      />

      <div className={styles.body}>
        <AboutSidebar
          name={name}
          icon={cfg.icon}
          iconColor={cfg.color}
          tabular={cfg.tabular}
          sideTab={sideTab}
          onSideTabChange={setSideTab}
          schemaApplied={schemaApplied}
          appliedSchema={appliedSchema}
          description={description}
          onSaveDescription={saveDescription}
          metaGroupA={metaGroupA}
          metaGroupB={metaGroupB}
        />

        <main className={styles.main}>
          {cfg.tabular ? (
            <DatasetGridPane
              name={name}
              icon={cfg.icon}
              iconColor={cfg.color}
              items={items}
              loading={loading}
              error={error}
              datasetId={datasetId}
              schemaApplied={schemaApplied}
              autoApplying={shouldAutoApply}
              schema={appliedSchema}
              rawRows={rawRows}
              onImport={() => setImportOpen(true)}
              onApplySchema={() => { void applySchema(); }}
              onPreview={(i) => setLightboxIndex(i)}
              initialView={(fileMeta.gridView ?? null) as GridViewState | null}
              viewReady={metaLoaded}
              onSaveView={saveGridView}
              page={page}
              pageSize={pageSize}
              totalRows={totalRows}
              hasMore={hasMore}
              loadingRows={loadingRows}
              onPageChange={handlePageChange}
            />
          ) : (
            <MediaGalleryPane
              icon={cfg.icon}
              noun={cfg.noun}
              items={items}
              loading={loading}
              error={error}
              datasetId={datasetId}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              onPreview={(i) => setLightboxIndex(i)}
              onFiles={(f) => appendFiles(f, 'update')}
            />
          )}
        </main>
      </div>

      {datasetId && (
        <SqlConsoleDock
          datasetName={name}
          qualifiedName={warehouseFqn}
          columns={appliedSchema}
          userId={user?.id || ''}
          open={sqlOpen}
          onToggle={() => setSqlOpen((o) => !o)}
        />
      )}

      {lightboxIndex !== null && datasetId && (
        <MediaLightbox items={items} index={lightboxIndex} datasetId={datasetId} onClose={() => setLightboxIndex(null)} onIndex={setLightboxIndex} />
      )}

      {importOpen && (
        <UploadFilesModal
          staged
          importMode
          onCancel={() => setImportOpen(false)}
          onFiles={(files) => { setImportOpen(false); appendFiles(files, 'update'); }}
          onStagedImport={({ files, importType }) => { setImportOpen(false); appendFiles(files, importType); }}
        />
      )}
      {uploadSummary && (
        <UploadSummaryModal
          results={uploadSummary.results}
          submitted={uploadSummary.submitted}
          uploaded={uploadSummary.uploaded}
          failed={uploadSummary.failed}
          onClose={() => setUploadSummary(null)}
        />
      )}
      {moving && fileId && (
        <MoveArtifactModal userId={user?.id || ''} fileId={fileId} name={name} fileType={cfg.fileType} onClose={() => setMoving(false)} />
      )}
      {sharing && fileId && (
        <ShareResourceModal fileId={fileId} name={name} fileType={cfg.fileType} onClose={() => setSharing(false)} />
      )}
      {confirmAction === 'trash' && (
        <ConfirmDialog
          icon="warning-sign"
          iconColor="#d9822b"
          title={<>Move <strong>{name}</strong> to trash?</>}
          body="You will be able to restore it later from this menu."
          confirmLabel="Move to trash"
          onConfirm={async () => {
            await trash.trash();
            setConfirmAction(null);
            const pid = artifactPath.projectId || deepState?.projectId;
            if (pid) openInFiles(pid);
          }}
          onClose={() => setConfirmAction(null)}
        />
      )}
      {confirmAction === 'restore' && (
        <ConfirmDialog
          title={<>Restore <strong>{name}</strong> from the trash?</>}
          confirmLabel="Restore"
          onConfirm={async () => { await trash.restore(); setConfirmAction(null); }}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
