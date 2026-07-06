'use client';

// components/workspace/tabs/mediaset/DataAssetView.tsx
// Dedicated full-screen view for a data asset opened from Project & Files. It
// renders three kinds, discriminated by deepState.kind:
//   · 'dataset'              — a structured dataset (schema grid + SQL console)
//   · 'unstructured_dataset' — a raw file collection, schema applied on demand
//   · 'media_set'            — a media gallery / lightbox over uploaded items
// All three are backed by a `datasets` row whose dataset_rows it fetches by id
// (by-id reads are unfiltered), resolving the backing dataset via file_id.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import SchemaColumnList from '@/components/shared/SchemaColumnList';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import { PK_GOLD } from '@/components/workspace/tabs/modelmanager/objecttype/PropertyRoleBadges';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import ArtifactBreadcrumb from '@/components/workspace/shared/ArtifactBreadcrumb';
import AppMenuBar from '@/components/workspace/shared/AppMenuBar';
import InlineRename from '@/components/workspace/shared/InlineRename';
import MoveArtifactModal from '@/components/workspace/shared/MoveArtifactModal';
import ShareResourceModal from '@/components/workspace/shared/ShareResourceModal';
import ConfirmDialog from '@/components/workspace/shared/ConfirmDialog';
import PipelineNodeContextMenu, { type PipelineContextMenuItem } from '@/components/workspace/tabs/pipelines/PipelineNodeContextMenu';
import { createAnalysisNotebook } from '@/components/workspace/tabs/pipelines/analyzeInJupyter';
import { downloadDatasetCsv } from '@/components/workspace/tabs/pipelines/downloadDatasetCsv';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { resolveMedia, extOf } from '@/lib/media/mediaTypes';
import { useArtifactPath } from '@/lib/projects/useArtifactPath';
import { useArtifactFavorite } from '@/lib/projects/useArtifactFavorite';
import { useArtifactTrash } from '@/lib/projects/useArtifactTrash';
import { checkArtifactNameAvailable } from '@/lib/projects/nameAvailability';
import { buildArtifactRid } from '@/lib/projects/artifactRid';
import MediaThumbnail from './MediaThumbnail';
import MediaLightbox from './MediaLightbox';
import UploadSummaryModal, { type UploadFileResult } from './UploadSummaryModal';
import CellContextMenu from './CellContextMenu';
import SqlConsoleDock from './SqlConsoleDock';
import ColumnContextMenu, { type ColumnMenuAction } from './ColumnContextMenu';
import dropCss from '@/components/workspace/tabs/datasets/rowContextMenu.module.css';
import UploadFilesModal from '@/components/workspace/tabs/projects/UploadFilesModal';

interface DataAssetDeepState {
  /** Which file-set artifact this gallery is showing — drives icon/labels.
   *  Absent (legacy deep-links) → 'media_set'. */
  kind?: 'media_set' | 'unstructured_dataset' | 'dataset';
  mediaSetFileId?: string;
  mediaSetName?: string;
  datasetId?: string;
  projectId?: string;
}

// The two file-set artifacts this gallery renders. A media set is media-blue;
// an unstructured dataset wears the dataset `th` glyph in intermediate grey.
const KIND_VIEW = {
  media_set: { icon: 'media', color: '#2d72d2', typeLabel: 'Media set', noun: 'media set', itemNoun: 'item', fileType: 'media_set' as const, tabular: false },
  // An unstructured dataset is a dataset to all effects: the `th` glyph in
  // intermediate grey, Foundry's "Raw dataset" type, and a tabular file listing
  // (no media gallery / lightbox).
  unstructured_dataset: { icon: 'th', color: '#8A9BA8', typeLabel: 'Raw dataset', noun: 'dataset', itemNoun: 'file', fileType: 'unstructured_dataset' as const, tabular: true },
  // A regular dataset: the green `th` glyph, Foundry's "Dataset" type, and a
  // tabular grid sourced from the dataset's own schema (or inferred from rows).
  dataset: { icon: 'th', color: '#2D8659', typeLabel: 'Dataset', noun: 'dataset', itemNoun: 'row', fileType: 'dataset' as const, tabular: true },
} as const;

interface ManifestItem {
  mediaItemRid: string;
  timestamp: string;
  path: string;
  mimeType: string;
  bytes: number;
}

interface SchemaColumn { name: string; type: string; nullable?: boolean; isPrimaryKey?: boolean }

// Persisted tabular-grid view state for an unstructured dataset. Lives under
// project_files.metadata.gridView; every column/cell button that mutates the
// presentation writes here so it survives reloads.
type CellFilter = { column: string; value: string; mode: 'include' | 'exclude' };
interface GridViewState {
  pinned?: string[];
  sort?: { column: string; dir: 'asc' | 'desc' } | null;
  widths?: Record<string, number>;
  filters?: CellFilter[];
}

interface DatasetRecord {
  created_at?: string;
  updated_at?: string;
  last_sync_at?: string;
  service?: string;
  size_bytes?: number;
  row_count?: number;
  column_count?: number;
  // 'file' = a raw file collection; 'table' = a schema has been applied.
  content_type?: string;
  schema?: SchemaColumn[] | null;
  metadata?: { multimodal?: boolean; schema_label?: string } | null;
}

const COLUMNS: { name: string; type: string }[] = [
  { name: 'media_reference', type: 'string' },
  { name: 'media_item_rid', type: 'string' },
  { name: 'timestamp', type: 'timestamp' },
  { name: 'path', type: 'string' },
];

// The single perfilado hairline for the whole view: `--ws-text-tertiary` at
// ~60% opacity — the cell-content inspector's line, now shared by every surface
// (both sidebars, the schema grid, every header, the SQL dock and the top bar).
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;
const PANE_LINE = LINE;
// Same slide easing the Object Explorer detail pane uses.
const PANE_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
// Rows per page for the tabular grid's keyset pagination.
const PAGE_SIZE = 100;

// A pager chevron button — square, borderless, dims when disabled.
function pagerBtn(disabled: boolean): React.CSSProperties {
  return {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    width: 24, height: 24, borderRadius: 4, border: 'none', background: 'none',
    cursor: disabled ? 'default' : 'pointer',
    color: disabled ? 'var(--ws-text-quaternary)' : 'var(--ws-text-secondary)',
    opacity: disabled ? 0.45 : 1, transition: 'background 0.12s',
  };
}

// Extensions that can be parsed into a tabular schema (mirror of the server's
// lib/datasets/fileParse TABULARIZABLE set — kept inline here so the client
// doesn't pull in papaparse/xlsx). A single such file auto-applies its schema.
const TABULARIZABLE_EXTS = new Set(['csv', 'tsv', 'txt', 'xlsx', 'xls', 'xlsm', 'json', 'jsonl', 'ndjson']);

function parseRow(data: Record<string, any>): ManifestItem {
  let mimeType = 'application/octet-stream';
  let bytes = 0;
  try {
    const ref = typeof data.media_reference === 'string' ? JSON.parse(data.media_reference) : data.media_reference;
    if (ref && typeof ref === 'object') {
      mimeType = ref.mimeType || mimeType;
      bytes = Number(ref.bytes) || 0;
    }
  } catch { /* leave defaults */ }
  return {
    mediaItemRid: String(data.media_item_rid ?? ''),
    timestamp: String(data.timestamp ?? ''),
    path: String(data.path ?? ''),
    mimeType,
    bytes,
  };
}

function fmtRelative(iso: string | null | undefined): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '—';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))}${sizes[i]}`;
}

// "Image • PNG (.png)" when the set is uniform; "Multimodal" otherwise.
function describeSchema(items: ManifestItem[], multimodal: boolean): string {
  if (multimodal) return 'Multimodal';
  if (items.length === 0) return '—';
  const fams = new Set<string>();
  const exts = new Set<string>();
  for (const it of items) {
    fams.add(resolveMedia({ mimeType: it.mimeType, path: it.path }).label);
    const e = extOf(it.path);
    if (e) exts.add(e);
  }
  if (fams.size === 1) {
    const fam = [...fams][0];
    if (exts.size === 1) {
      const e = [...exts][0];
      return `${fam} • ${e.toUpperCase()} (.${e})`;
    }
    return fam;
  }
  return 'Multimodal';
}

function describeSize(count: number, bytes?: number | null, noun: string = 'item'): string {
  const itemsStr = `${count} ${noun}${count === 1 ? '' : 's'}`;
  const b = formatBytes(bytes);
  return b ? `${itemsStr} • ${b}` : itemsStr;
}

export default function DataAssetView({ deepState }: { deepState?: DataAssetDeepState }) {
  const kind = deepState?.kind ?? 'media_set';
  const cfg = KIND_VIEW[kind];
  const fileId = deepState?.mediaSetFileId ?? null;
  // Ruta del Warehouse (org › catalog › schema › item) cuando se abre desde el Warehouse
  // (vía el botón Preview). Si viene, sustituye el breadcrumb/Location de Files.
  const warehouseCrumb: string[] | undefined = Array.isArray((deepState as any)?.warehouseCrumb) ? (deepState as any).warehouseCrumb : undefined;
  // Nombre cualificado catalog.schema.tabla (sin el segmento 'org') → la SQL console lo
  // usa en el FROM, y /api/sql-editor/execute lo resuelve (W1.5 name-resolution).
  const warehouseFqn: string | undefined = warehouseCrumb && warehouseCrumb.length >= 2 ? warehouseCrumb.slice(1).join('.') : undefined;
  const { user } = useUser();
  const ws = useWorkspace();
  const artifactPath = useArtifactPath(fileId);

  // Name is local state so a File ▸ Rename reflects instantly in the breadcrumb
  // + sidebar; re-seed when the deep-link points at a different artifact.
  const [name, setName] = useState(deepState?.mediaSetName || cfg.typeLabel);
  useEffect(() => { setName(deepState?.mediaSetName || cfg.typeLabel); }, [deepState?.mediaSetName, cfg.typeLabel]);

  const [renaming, setRenaming] = useState(false);
  const [moving, setMoving] = useState(false);
  // Top-bar "Actions" dropdown (left of Share) — anchored under its button.
  const [actionsMenu, setActionsMenu] = useState<{ x: number; y: number } | null>(null);
  const actionsBtnRef = useRef<HTMLButtonElement>(null);
  // Bottom-docked SQL console — opened from the Actions menu.
  const [sqlOpen, setSqlOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'trash' | 'restore' | null>(null);
  const fav = useArtifactFavorite(fileId);
  const trash = useArtifactTrash(fileId);

  // Breadcrumb deep-link → open Project & Files at the media set's project
  // (root) or a specific ancestor folder. FilesTab consumes this deepState.
  const openInFiles = useCallback((projectId: string, folderId?: string | null) => {
    ws.navigateTo({
      id: 'files', type: 'files', label: 'Files',
      deepState: folderId ? { projectId, folderId } : { projectId },
    });
  }, [ws]);

  // Persist the rename; throw to keep the inline editor open on failure.
  const handleRename = async (next: string) => {
    if (!fileId) throw new Error('Rename failed');
    const res = await fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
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
  const [sideTab, setSideTab] = useState<'about' | 'columns'>('about'); // unstructured only
  const [importOpen, setImportOpen] = useState(false);
  const [reload, setReload] = useState(0);
  const [uploadSummary, setUploadSummary] = useState<
    { results: UploadFileResult[]; submitted: number; uploaded: number; failed: number } | null
  >(null);
  const [autoApplyTried, setAutoApplyTried] = useState(false);
  // ── Keyset pagination (Datasets-tab parity) ──
  // A dataset can hold millions of rows, so the grid loads one page at a time
  // and walks forward via row_index cursors (O(1) per page). `cursors[i]` is the
  // afterIndex needed to fetch page i; cursors[0] = null → the first page.
  const [page, setPage] = useState(0);
  const [cursors, setCursors] = useState<(number | null)[]>([null]);
  const [hasMore, setHasMore] = useState(false);
  const [totalRows, setTotalRows] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  // Media sets stay single-shot (no pager in the gallery header); tabular views
  // page in PAGE_SIZE chunks.
  const pageSize = cfg.tabular ? PAGE_SIZE : 500;
  // Description lives in project_files.metadata (the SSOT the Share modal uses);
  // we self-fetch the row by fileId so editing/persisting merges cleanly.
  const [fileMeta, setFileMeta] = useState<Record<string, any>>({});
  const [metaLoaded, setMetaLoaded] = useState(false);
  const [description, setDescription] = useState('');
  const [descEditing, setDescEditing] = useState(false);
  const [descDraft, setDescDraft] = useState('');

  // "Import" → add the picked files to THIS dataset, then reload the manifest.
  //   update   → same-name overridden, new names added (UPDATE transaction)
  //   snapshot → dataset content entirely replaced (SNAPSHOT transaction)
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
      // Foundry-style per-file outcome (schema mismatches surface here).
      setUploadSummary({
        results: json.results || [],
        submitted: json.submitted ?? list.length,
        uploaded: json.uploaded ?? 0,
        failed: json.failed ?? 0,
      });
      if ((json.uploaded ?? 0) > 0) setReload((n) => n + 1);
    } catch {
      toast.error('Failed to import files');
    }
  }, [datasetId]);

  // "Apply a schema" → tabularize the files (CSV/Excel/JSON); raw types like
  // images are rejected with an honest toast. `silent` suppresses toasts for the
  // automatic single-file apply.
  const applySchema = useCallback(async (silent = false): Promise<boolean> => {
    if (!datasetId) return false;
    try {
      const r = await fetch('/api/projects/media-set/apply-schema', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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

  // Load the artifact's project_files metadata (carries the description).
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

  // Persist the grid view (pinned columns, sort, widths, cell filters) into
  // project_files.metadata.gridView — same JSONB the description lives in. We
  // send only the gridView key; the PUT endpoint merges it server-side so this
  // never clobbers the description and vice-versa.
  const saveGridView = useCallback((view: GridViewState) => {
    if (!fileId) return;
    setFileMeta((m) => ({ ...m, gridView: view }));
    fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: fileId, type: 'file', updates: { metadata: { gridView: view } } }),
    }).catch(() => { /* best-effort */ });
  }, [fileId]);

  // Persist the description into project_files.metadata, merged (preserves
  // media_set/schema_label/dataset_id/… stamped at creation).
  const saveDescription = useCallback(async (next: string) => {
    setDescEditing(false);
    if (next === description) return;
    setDescription(next);
    if (!fileId) return;
    const meta = { ...fileMeta, description: next };
    setFileMeta(meta);
    try {
      const res = await fetch('/api/projects', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: fileId, type: 'file', updates: { metadata: meta } }),
      });
      if (!res.ok) toast.error('Could not save description');
    } catch { toast.error('Could not save description'); }
  }, [fileId, fileMeta, description]);

  // Resolve the backing dataset id + reset paging when the deep-link or a reload
  // (import / apply-schema) changes. Keyed on the deep-link inputs (NOT on the
  // resolved datasetId) so it runs once per open — re-running would clobber the
  // cursors the page fetch accumulates. The row fetch is a separate effect below,
  // keyed on the page, so navigating pages doesn't re-resolve the dataset.
  //
  // Media/unstructured sets carry a trustworthy datasetId (their source_id IS the
  // backing dataset). A regular dataset does NOT — its project_files.source_id is
  // the CREDENTIAL id — so it's resolved by file_id (the reliable datasets.file_id
  // link, exactly how the Datasets tab finds it).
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
      setCursors([null]);
    })();
    return () => { cancelled = true; };
  }, [deepState?.mediaSetFileId, deepState?.datasetId, kind, reload, cfg.typeLabel]);

  // Fetch the current page. Forward nav reuses the cached row_index cursor, so
  // deep pages stay O(1) on million-row datasets (no OFFSET scans).
  useEffect(() => {
    if (!datasetId) return;
    let cancelled = false;
    (async () => {
      setLoadingRows(true);
      setError(null);
      try {
        const cursor = cursors[page] ?? null;
        const params = new URLSearchParams({ datasetId, rows: 'true', pageSize: String(pageSize) });
        if (cursor !== null) params.set('afterIndex', String(cursor));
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
        // Append the next page's cursor so a later "next" is O(1). Guarded so
        // the re-render this triggers doesn't loop.
        if (json.hasMore && typeof json.nextCursor === 'number') {
          setCursors((prev) => {
            if (prev[page + 1] === json.nextCursor) return prev;
            const next = prev.slice(0, page + 1);
            next.push(json.nextCursor);
            return next;
          });
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || `Failed to load ${cfg.noun}.`);
      } finally {
        if (!cancelled) { setLoading(false); setLoadingRows(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [datasetId, page, cursors, pageSize, reload, cfg.noun]);

  const handlePageChange = useCallback((p: number) => { setPage(Math.max(0, p)); }, []);

  const updatedAt = record?.updated_at || record?.last_sync_at || items[0]?.timestamp || null;
  const createdAt = record?.created_at || items[0]?.timestamp || null;
  const creatorName = user?.fullName || null;
  const multimodal = !!record?.metadata?.multimodal;
  // An unstructured dataset becomes tabular once a schema is applied; a regular
  // dataset is always tabular — schema'd from creation.
  const schemaApplied = record?.content_type === 'table' || kind === 'dataset';
  // The grid's columns: the dataset's stored schema, or — when absent — inferred
  // from the first row's keys (mirrors the Datasets tab's getColumns).
  const appliedSchema = useMemo<SchemaColumn[]>(() => {
    const s = (record?.schema ?? []) as SchemaColumn[];
    if (s.length) return s;
    if (kind === 'dataset' && rawRows.length) return Object.keys(rawRows[0]).map((name) => ({ name, type: 'string' }));
    return s;
  }, [record?.schema, rawRows, kind]);

  // Auto-apply "de primeras": a single schema-compatible file tabularizes itself
  // with no Apply click. Mixed / multi-file / non-tabularizable (e.g. a PNG)
  // collections stay a file listing. Once applied you can't import more files.
  const singleTabularizable = !loading && !schemaApplied && items.length === 1
    && TABULARIZABLE_EXTS.has(extOf(items[0].path));
  const shouldAutoApply = cfg.tabular && singleTabularizable && !autoApplyTried;
  useEffect(() => { setAutoApplyTried(false); }, [datasetId]);
  useEffect(() => {
    if (!shouldAutoApply) return;
    let cancelled = false;
    (async () => {
      const ok = await applySchema(true);          // silent
      if (!cancelled && !ok) setAutoApplyTried(true); // only stop retrying on failure
    })();
    return () => { cancelled = true; };
  }, [shouldAutoApply, applySchema]);
  const rid = fileId ? buildArtifactRid(kind, fileId) : '';
  const locationStr = '/' + [artifactPath.space, artifactPath.projectName, ...artifactPath.folders.map((f) => f.name), name]
    .filter(Boolean)
    .join('/');

  const copy = (text: string) => { try { navigator.clipboard?.writeText(text); } catch { /* noop */ } };

  const previewGroupA: Array<[string, React.ReactNode]> = [
    ['Updated', fmtRelative(updatedAt)],
    ['Created', <>{fmtRelative(createdAt)}{creatorName ? <> by <span style={S.link}>{creatorName}</span></> : null}</>],
    ['Location', (
      <span style={{ wordBreak: 'break-word' }}>
        {warehouseCrumb ? warehouseCrumb.join(' / ') : locationStr}
        {' '}<button type="button" style={S.linkBtn} onClick={() => copy(warehouseCrumb ? warehouseCrumb.join(' / ') : locationStr)}>Copy</button>
      </span>
    )],
  ];
  const previewGroupB: Array<[string, React.ReactNode]> = [
    ['Type', cfg.typeLabel],
    ['RID', (
      <span style={S.ridBox}>
        <input readOnly value={rid} style={S.ridInput} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" title="Copy RID" style={S.copyBtn} onClick={() => copy(rid)}>
          {renderIconByName('duplicate', 12, 'var(--ws-text-tertiary)')}
        </button>
      </span>
    )],
    // Schema lives in the About panel for a media set; an unstructured dataset
    // surfaces it in its own Columns tab (and is schemaless here).
    ...(kind === 'media_set'
      ? ([['Schema', describeSchema(items, multimodal)]] as Array<[string, React.ReactNode]>)
      : []),
    ['Size', describeSize(record?.row_count ?? items.length, record?.size_bytes ?? items.reduce((s, it) => s + it.bytes, 0), cfg.itemNoun)],
    ['Retention', 'Never delete'],
    ['Updated via', warehouseCrumb ? <>Warehouse</> : <>File imports • <button type="button" style={S.linkBtn} onClick={() => copy(locationStr)}>Import</button></>],
  ];

  // "Actions" top-bar dropdown — operate on this dataset. Each entry replicates
  // the Data Pipeline's dataset artifact ▸ Actions business logic 1:1
  // (shared analyzeInJupyter / downloadDatasetCsv helpers + the same seed/deep
  // links the canvas uses) so a dataset behaves identically from either surface.
  const actionItems: PipelineContextMenuItem[] = [
    { id: 'sql-console', label: 'SQL Console', iconName: 'console' },
    { id: 'analyze-jupyter', label: 'Analyze in Jupyter', iconName: 'chart' },
    { id: 'download-csv', label: 'Download as CSV', iconName: 'download' },
    // Promote a structured dataset into an ontology object type — datasets only;
    // a media set / raw file collection has no schema to model.
    ...(kind === 'dataset' ? [{ id: 'create-object-type', label: 'Create object type', iconName: 'new-object' }] : []),
    { id: 'new-pipeline', label: 'Create new pipeline', iconName: 'flow-branch' },
    // Explore in the data-lineage canvas — tabular kinds only (a media set has
    // no schema-shaped artifact to seed the lineage node with).
    ...(kind === 'dataset' || kind === 'unstructured_dataset'
      ? [{ id: 'explore-canvas', label: 'Explore in canvas', iconName: 'data-lineage' }]
      : []),
  ];
  const handleActionMenu = async (id: string) => {
    setActionsMenu(null);
    const projectId = deepState?.projectId;
    switch (id) {
      case 'sql-console':
        setSqlOpen(true);
        break;
      case 'analyze-jupyter': {
        // Create/reuse a notebook seeded with a Dataset.read_table() cell and
        // open it — the shared helper owns the fetch + toasts (canvas parity,
        // not a blank +New notebook).
        if (!datasetId) break;
        const target = await createAnalysisNotebook(datasetId, name);
        if (target) {
          ws.navigateTo({
            type: 'jupyter',
            label: target.label,
            deepState: { notebookId: target.notebookId, defaultTabPath: target.defaultTabPath },
          });
        }
        break;
      }
      case 'download-csv':
        // Full server-side export (GET /api/datasets/[id]/export) — the whole
        // dataset, not just the page currently loaded in the grid.
        if (datasetId) void downloadDatasetCsv(datasetId, name);
        break;
      case 'new-pipeline': {
        // Seed THIS artifact as the new pipeline's first node, matching the
        // canvas "Create new pipeline" action. PipelinesTab plants the node
        // into the new pipeline's spec via deepState.seedDatasetNode.
        if (!datasetId) break;
        // An unstructured dataset isn't a first-class dataset, so it seeds the
        // SAME unstructured artifact the canvas uses (a media_set node, kind
        // 'unstructured', imported) rather than a dataset node. A regular
        // dataset seeds a dataset node.
        let seedDatasetNode: { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> };
        if (kind === 'unstructured_dataset') {
          seedDatasetNode = {
            id: fileId ?? datasetId,
            type: 'media_set',
            position: { x: 120, y: 120 },
            data: {
              name,
              kind: 'unstructured',
              imported: true,
              producedDatasetId: datasetId,
              schema: appliedSchema.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable ?? true })),
              createdAt: record?.created_at,
            },
          };
        } else {
          const m = name.match(/^"?([^".]+)"?\."?([^"]+)"?$/);
          seedDatasetNode = {
            id: fileId ?? datasetId,
            type: 'dataset',
            position: { x: 120, y: 120 },
            data: {
              schema: m ? m[1] : undefined,
              table: m ? m[2] : name,
              columnCount: appliedSchema.length || record?.column_count || undefined,
              datasetId,
            },
          };
        }
        ws.navigateTo({
          type: 'pipelines',
          label: 'Pipeline',
          deepState: { create: 'pipeline', seedDatasetNode, locationProjectId: projectId },
        });
        break;
      }
      case 'explore-canvas': {
        // Open the data-lineage canvas as an unsaved scratch sheet with this
        // dataset placed as a lineage node — calqued from the Pipeline canvas's
        // exploreInCanvas action.
        if (!datasetId) break;
        const m = name.match(/^"?([^".]+)"?\."?([^"]+)"?$/);
        const schema = m ? m[1] : undefined;
        const table = m ? m[2] : name;
        const display = schema ? `"${schema}"."${table}"` : table;
        ws.navigateTo({
          type: 'graph',
          label: 'Lineage',
          deepState: {
            graphData: {
              name: `Explore: ${display}`,
              nodes: [{
                id: `node-${datasetId}-${Date.now()}`,
                objectId: datasetId,
                objectTypeId: '',
                objectTypeName: display,
                // The artifact's own connotation carries into the lineage node:
                // green for a first-class dataset, intermediate grey for an
                // unstructured one (cfg keys off the view kind).
                color: cfg.color,
                icon: cfg.icon,
                label: display,
                properties: { datasetId, table, schema, columnCount: appliedSchema.length || record?.column_count },
                x: 0,
                y: 0,
                isLineageMode: true,
              }],
              edges: [],
              viewport: { x: 0, y: 0, zoom: 1 },
            },
          },
        });
        break;
      }
      case 'create-object-type':
        // Jump to the Ontology Manager and auto-open the create wizard with this
        // dataset pre-selected. ModelTab consumes deepState.createObjectTypeSource;
        // no fixed view id → it re-fires on every use.
        if (datasetId) {
          ws.navigateTo({
            type: 'model',
            label: 'Ontology Manager',
            deepState: {
              createObjectTypeSource: {
                sourceId: datasetId,
                sourceName: name,
                sourceIcon: cfg.icon,
                sourceService: record?.service || 'dataset',
                datasetId,
                datasetName: name,
              },
            },
          });
        }
        break;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, minWidth: 0, overflowX: 'hidden', background: 'var(--ws-bg-elevated)', color: 'var(--ws-text)' }}>
      <AppTopBar
        icon={cfg.icon}
        iconColor={cfg.color}
        strongBorder
        // Opened from the Warehouse (Preview) → the icon block becomes a Back
        // control that returns to the Warehouse tree with this item re-selected,
        // instead of leaving the user stranded in Files.
        onIconClick={warehouseCrumb ? () => ws.navigateTo({ id: 'warehouse', type: 'warehouse', label: 'Warehouse', deepState: datasetId ? { selectedItemId: datasetId } : undefined }) : undefined}
        right={fileId ? (
          <>
            <button
              ref={actionsBtnRef}
              type="button"
              onClick={() => { const r = actionsBtnRef.current?.getBoundingClientRect(); if (r) setActionsMenu((m) => (m ? null : { x: r.right, y: r.bottom + 6 })); }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'none', padding: '0 4px', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: actionsMenu ? 'var(--ws-text)' : 'var(--ws-text-secondary)', fontFamily: 'inherit', transition: 'color 0.12s' }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--ws-text)'; }}
              onMouseLeave={(e) => { if (!actionsMenu) e.currentTarget.style.color = 'var(--ws-text-secondary)'; }}
            >
              {renderIconByName('take-action', 14, 'currentColor')}
              <span>Actions</span>
              {renderIconByName('chevron-down', 12, 'currentColor')}
            </button>
            <button
              type="button"
              onClick={() => setSharing(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'none', padding: '0 4px', cursor: 'pointer', fontSize: 13, fontWeight: 500, color: 'var(--ws-text-secondary)', fontFamily: 'inherit', transition: 'color 0.12s' }}
              onMouseEnter={(e) => { e.currentTarget.style.color = 'var(--ws-text)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ws-text-secondary)'; }}
            >
              {renderIconByName('people', 14, 'currentColor')}
              <span>Share</span>
            </button>
          </>
        ) : undefined}
        content={
          <>
            {warehouseCrumb ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--ws-text-secondary)' }}>
                {warehouseCrumb.map((seg, i) => {
                  const isLast = i === warehouseCrumb.length - 1;
                  // 0 = org → Organization · 1 = catalog / 2 = schema → Warehouse detail
                  return (
                    <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {i > 0 && <span style={{ opacity: 0.45 }}>›</span>}
                      {isLast ? (
                        <span style={{ color: 'var(--ws-text)', fontWeight: 600 }}>{seg}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (i === 0) ws.navigateTo({ id: 'organization', type: 'organization', label: 'Organization' });
                            else if (i === 1) ws.navigateTo({ id: 'warehouse', type: 'warehouse', label: 'Warehouse', deepState: { openCatalog: warehouseCrumb[1] } });
                            else if (i === 2) ws.navigateTo({ id: 'warehouse', type: 'warehouse', label: 'Warehouse', deepState: { openSchema: { catalog: warehouseCrumb[1], schema: warehouseCrumb[2] } } });
                          }}
                          style={{ border: 'none', background: 'none', padding: 0, fontFamily: 'inherit', fontSize: 13, color: 'var(--ws-text-secondary)', cursor: 'pointer', textDecoration: 'none', transition: 'color 0.12s' }}
                          onMouseEnter={(e) => { e.currentTarget.style.color = '#2d72d2'; e.currentTarget.style.textDecoration = 'underline'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ws-text-secondary)'; e.currentTarget.style.textDecoration = 'none'; }}
                        >{seg}</button>
                      )}
                    </span>
                  );
                })}
              </div>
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

      <div style={{ display: 'flex', flex: 1, minHeight: 0, minWidth: 0 }}>
        {/* LEFT — About */}
        <aside style={{ width: 400, flexShrink: 0, borderRight: LINE, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ flex: 1, overflowY: 'auto', padding: 16 }}>
            <header style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              {renderIconByName(cfg.icon, 18, cfg.color)}
              <span style={{ fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={name}>{name}</span>
            </header>

            {cfg.tabular && (
              <>
                <div style={S.divider} />
                <div style={U.segTrack} role="tablist">
                  {(['about', 'columns'] as const).map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={sideTab === t} onClick={() => setSideTab(t)} style={U.segTab(sideTab === t)}>
                      {t === 'about' ? 'About' : 'Columns'}
                    </button>
                  ))}
                </div>
                <div style={S.divider} />
              </>
            )}

            {cfg.tabular && sideTab === 'columns' ? (
              <SchemaColumnList
                columns={schemaApplied ? appliedSchema : []}
                showExpand
                emptyText="No schema — this dataset has no columns to infer."
              />
            ) : (
            <>
            {/* A media set has no switcher above, so it keeps a rule to set the
                description off from the header. Tabular kinds already carry the
                switcher's bottom rule, so the description sits plain beneath it. */}
            {!cfg.tabular && <div style={S.divider} />}
            {descEditing ? (
              <input
                autoFocus
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                onBlur={() => saveDescription(descDraft.trim())}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') { e.preventDefault(); setDescEditing(false); }
                  else if (e.key === 'Enter') { e.currentTarget.blur(); }
                }}
                placeholder="Enter description…"
                style={{ width: '100%', margin: '5px 0', padding: '6px 8px', fontSize: 12.5, color: 'var(--ws-text)', background: 'var(--ws-bg)', border: '1px solid var(--ws-border)', borderRadius: 4, fontFamily: 'inherit', outline: 'none', boxSizing: 'border-box' }}
              />
            ) : (
              <div
                role="button"
                tabIndex={0}
                onClick={() => { setDescDraft(description); setDescEditing(true); }}
                onKeyDown={(e) => { if (e.key === 'Enter') { setDescDraft(description); setDescEditing(true); } }}
                title="Click to edit"
                style={{ fontSize: 12.5, color: description ? 'var(--ws-text-secondary)' : 'var(--ws-text-tertiary)', fontStyle: description ? 'normal' : 'italic', padding: '11px 0', cursor: 'text', whiteSpace: 'pre-wrap', wordBreak: 'break-word', minHeight: 18 }}
              >
                {description || 'Enter description…'}
              </div>
            )}

            <dl style={{ ...S.metaGrid, marginTop: 12 }}>
              {previewGroupA.map(([label, value]) => (
                <React.Fragment key={label}>
                  <dt style={S.metaLabel}>{label}</dt>
                  <dd style={S.metaValue}>{value}</dd>
                </React.Fragment>
              ))}
            </dl>
            <dl style={{ ...S.metaGrid, marginTop: 14 }}>
              {previewGroupB.map(([label, value]) => (
                <React.Fragment key={label}>
                  <dt style={S.metaLabel}>{label}</dt>
                  <dd style={S.metaValue}>{value}</dd>
                </React.Fragment>
              ))}
            </dl>

            </>
            )}
          </div>
        </aside>

        {/* RIGHT — file listing (unstructured) or media gallery (media set) */}
        <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {cfg.tabular ? (
            <UnstructuredRightPane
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
              onApplySchema={applySchema}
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
          <>
          <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: LINE, flexShrink: 0 }}>
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 8px',
              background: 'var(--ws-bg)', border: LINE, borderRadius: 4,
              fontSize: 11.5, fontWeight: 600, color: 'var(--ws-text-secondary)',
            }}>
              {renderIconByName(cfg.icon, 13, 'var(--ws-text-secondary)')}
              {items.length} {items.length === 1 ? 'item' : 'items'}
            </span>
            <span style={{ flex: 1 }} />
            <div style={{ display: 'inline-flex', gap: 2 }}>
              {(['grid', 'table'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  title={m === 'grid' ? 'Gallery view' : 'Table view'}
                  onClick={() => setViewMode(m)}
                  style={{
                    display: 'inline-flex', padding: 4, borderRadius: 3, border: 'none', cursor: 'pointer',
                    background: viewMode === m ? 'rgba(45,114,210,.10)' : 'transparent',
                    color: viewMode === m ? '#2d72d2' : 'var(--ws-text-tertiary)',
                  }}
                >
                  {renderIconByName(m === 'grid' ? 'grid-view' : 'th', 14, 'currentColor')}
                </button>
              ))}
            </div>
          </header>

          <div style={{ flex: 1, minHeight: 0, overflow: 'auto', background: 'var(--ws-bg)' }}>
            {loading ? (
              <div style={emptyState}>Loading media set…</div>
            ) : error ? (
              <div style={emptyState}>{renderIconByName(cfg.icon, 28, 'var(--ws-text-quaternary)')}<div>{error}</div></div>
            ) : items.length === 0 ? (
              <EmptyMediaState icon={cfg.icon} noun={cfg.noun} onFiles={(f) => appendFiles(f, 'update')} />
            ) : viewMode === 'grid' ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18, padding: 16, alignContent: 'flex-start' }}>
                {items.map((it, i) => {
                  const media = resolveMedia({ mimeType: it.mimeType, path: it.path });
                  const src = datasetId && it.mediaItemRid
                    ? `/api/projects/media-set/item?datasetId=${encodeURIComponent(datasetId)}&rid=${encodeURIComponent(it.mediaItemRid)}`
                    : '';
                  return (
                    <div
                      key={i}
                      role="button"
                      tabIndex={0}
                      onClick={() => setLightboxIndex(i)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLightboxIndex(i); } }}
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, width: 150, cursor: 'pointer' }}
                    >
                      <div
                        style={{
                          width: 150, height: 150, border: LINE, borderRadius: 4,
                          background: 'var(--ws-bg-elevated)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
                          transition: 'border-color .12s, box-shadow .12s',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#2d72d2'; e.currentTarget.style.boxShadow = '0 0 0 1px #2d72d2'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.borderColor = HAIRLINE; e.currentTarget.style.boxShadow = 'none'; }}
                      >
                        <MediaThumbnail
                          src={src}
                          kind={media.previewKind}
                          icon={media.icon}
                          color={media.color}
                          format={media.format}
                          label={media.label}
                          name={it.path}
                          size={150}
                        />
                      </div>
                      <span style={{ fontSize: 12, color: '#2d72d2', maxWidth: 150, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={it.path}>{it.path}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 12.5 }}>
                <thead>
                  <tr>
                    <th style={thStyle}>#</th>
                    {COLUMNS.map((c) => <th key={c.name} style={thStyle}>{c.name}<TypeBadge type={c.type} darkTooltip compact={false} iconSize={11} style={{ marginLeft: 6 }} /></th>)}
                  </tr>
                </thead>
                <tbody>
                  {items.map((it, idx) => (
                    <tr key={idx}>
                      <td style={tdNum}>{idx + 1}</td>
                      <td style={tdStyle}>{it.mimeType}</td>
                      <td style={tdStyle}>{it.mediaItemRid}</td>
                      <td style={tdStyle}>{it.timestamp}</td>
                      <td style={tdStyle}>{it.path}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          </>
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
        <MediaLightbox
          items={items}
          index={lightboxIndex}
          datasetId={datasetId}
          onClose={() => setLightboxIndex(null)}
          onIndex={setLightboxIndex}
        />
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
      <PipelineNodeContextMenu
        open={!!actionsMenu}
        position={actionsMenu ?? { x: 0, y: 0 }}
        items={actionItems}
        onAction={handleActionMenu}
        onClose={() => setActionsMenu(null)}
        square
        backdrop
      />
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

const emptyState: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
  gap: 10, height: '100%', color: 'var(--ws-text-tertiary)', fontSize: 13,
};

// Empty-state for a media set / file-backed dataset with no items: our family
// glyph + a drag-and-drop zone that imports straight from the user's machine
// (reuses the append flow, so files land as real items).
function EmptyMediaState({
  icon, noun, onFiles,
}: {
  icon: string;
  noun: string;
  onFiles: (files: FileList | File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  return (
    <div style={{ ...emptyState, gap: 14 }}>
      {renderIconByName(icon, 36, 'var(--ws-text-quaternary)')}
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Empty {noun}</div>
        <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', marginTop: 2 }}>Start by adding data.</div>
      </div>
      <div
        onClick={() => inputRef.current?.click()}
        onDragEnter={(e) => { e.preventDefault(); depth.current += 1; setDragging(true); }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => { e.preventDefault(); depth.current -= 1; if (depth.current <= 0) { depth.current = 0; setDragging(false); } }}
        onDrop={(e) => {
          e.preventDefault(); depth.current = 0; setDragging(false);
          if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files);
        }}
        style={{
          marginTop: 4, width: 420, maxWidth: '80%', padding: '26px 20px', cursor: 'pointer',
          border: `1.5px dashed ${dragging ? '#2d72d2' : 'var(--ws-border-strong)'}`,
          borderRadius: 8, background: dragging ? 'rgba(45,114,210,.06)' : 'transparent',
          textAlign: 'center', fontSize: 13, color: 'var(--ws-text-secondary)',
          transition: 'border-color .12s, background .12s',
        }}
      >
        Drop files here or{' '}
        <span style={{ color: '#2d72d2', fontWeight: 500 }}>choose from your computer.</span>
        <input
          ref={inputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => { if (e.target.files?.length) onFiles(e.target.files); e.target.value = ''; }}
        />
      </div>
    </div>
  );
}
const thStyle: React.CSSProperties = {
  position: 'sticky', top: 0, textAlign: 'left', padding: '8px 12px', fontWeight: 600,
  background: 'var(--ws-bg-elevated)', borderBottom: LINE, whiteSpace: 'nowrap',
};
const tdStyle: React.CSSProperties = {
  padding: '7px 12px', borderBottom: LINE, whiteSpace: 'nowrap',
  overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 320,
};
const tdNum: React.CSSProperties = { ...tdStyle, color: 'var(--ws-text-tertiary)', width: 48, textAlign: 'center' };

// About-panel (Preview / History / Details) styles — the Foundry artifact
// inspector pattern: title-case muted labels, blue links, a copyable RID box.
const S = {
  // Full-bleed to the sidebar edges (cancel the 16px content padding) + a
  // softer, less-opaque line than the tertiary hairline.
  divider: { height: 1, background: HAIRLINE, marginLeft: -16, marginRight: -16 } as React.CSSProperties,
  metaGrid: { display: 'grid', gridTemplateColumns: '82px 1fr', columnGap: 10, rowGap: 9, margin: 0, fontSize: 12.5 } as React.CSSProperties,
  metaLabel: { margin: 0, color: 'var(--ws-text-tertiary)', paddingTop: 1 } as React.CSSProperties,
  metaValue: { margin: 0, color: 'var(--ws-text)', minWidth: 0 } as React.CSSProperties,
  link: { color: '#2d72d2' } as React.CSSProperties,
  linkBtn: { border: 'none', background: 'none', color: '#2d72d2', cursor: 'pointer', fontSize: 12.5, padding: 0, fontFamily: 'inherit' } as React.CSSProperties,
  ridBox: { display: 'inline-flex', alignItems: 'center', gap: 4, width: '100%', padding: '3px 4px 3px 7px', border: LINE, borderRadius: 4, background: 'var(--ws-bg)' } as React.CSSProperties,
  ridInput: { flex: 1, minWidth: 0, border: 'none', background: 'transparent', color: 'var(--ws-text)', fontFamily: 'monospace', fontSize: 11, outline: 'none', padding: 0 } as React.CSSProperties,
  copyBtn: { display: 'inline-flex', border: 'none', background: 'none', cursor: 'pointer', padding: 2, flexShrink: 0 } as React.CSSProperties,
};

// Unstructured-dataset (tabular) styles + right pane.
const U = {
  // iOS-style segmented control: an inset track with two equal-width tabs; the
  // active tab lifts onto an elevated, softly-shadowed pill. Centered + elegant.
  segTrack: {
    display: 'flex', gap: 3, padding: 2, margin: '10px 0',
    background: 'var(--ws-bg)', border: LINE, borderRadius: 8,
  } as React.CSSProperties,
  segTab: (active: boolean): React.CSSProperties => ({
    flex: 1, padding: '4px 0', fontSize: 12.5, fontWeight: active ? 600 : 500,
    textAlign: 'center', cursor: 'pointer', border: 'none', borderRadius: 6,
    fontFamily: 'inherit', transition: 'background .14s ease, color .14s ease, box-shadow .14s ease',
    color: active ? 'var(--ws-text)' : 'var(--ws-text-tertiary)',
    background: active ? 'var(--ws-bg-elevated)' : 'transparent',
    boxShadow: active ? '0 1px 2px rgba(0,0,0,.12), 0 0 0 0.5px rgba(0,0,0,.04)' : 'none',
  }),
  headerBtn: { padding: '4px 11px', fontSize: 12.5, fontWeight: 500, border: LINE, background: 'var(--ws-bg-elevated)', borderRadius: 4, cursor: 'pointer', color: 'var(--ws-text)' } as React.CSSProperties,
  headerBtnPrimary: { border: '1px solid #2d72d2', background: '#2d72d2', color: '#fff' } as React.CSSProperties,
  actionLink: { border: 'none', background: 'none', color: '#2d72d2', cursor: 'pointer', fontSize: 12.5, padding: 0, fontFamily: 'inherit', textDecoration: 'none' } as React.CSSProperties,
};

function uRow(i: number): React.CSSProperties {
  return {
    display: 'flex', alignItems: 'center', gap: 9, padding: '7px 16px', minHeight: 30, boxSizing: 'border-box',
    background: i % 2 === 1 ? 'var(--ws-bg)' : 'transparent',
  };
}

// Tabular grid calqued from the "Enter data manually" editor (ManualTableEditor):
// thin --ws-text-tertiary hairlines on every cell, a 44px right-aligned row-number
// column, compact 18px rows, header = name (600) + type (11px) + chevron, and the
// warm cream/parchment palette in light mode (neutral --ws-* in dark).
const GRID_ROW_H = 34;
const GRID_ROWNUM_W = 48;
const GRID_COL_W = 220;
// Cell typeface — the Datasets grid renders its rows in Source Code Pro.
const GRID_FONT = "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace";
// Backgrounds calqued from the Datasets grid (datasets.module.css); the cell
// hairline is the shared perfilado line so the schema zone matches everything else.
function gridPal(dark: boolean) {
  // `stripe` is the odd-row tone (zebra), mirroring the Datasets tab grid
  // (.trStripe). Dark gets a hair-lighter near-black so rows read apart; light
  // stays uniform cream (stripe === cell) — same as the Datasets tab in light.
  return dark
    // Canon (context/DarkModeContext.tsx): cells ride the navy content plane,
    // header + row-number gutter are slate chrome, odd rows a hair-lighter navy.
    ? { header: 'var(--ws-chrome)', rownum: 'var(--ws-chrome)', canvas: 'var(--ws-canvas)', cell: 'var(--ws-canvas)', stripe: 'var(--ws-canvas-stripe)', line: HAIRLINE }
    : { header: '#f6f8fa', rownum: '#f6f8fa', canvas: '#f1ece3', cell: '#faf8f3', stripe: '#faf8f3', line: HAIRLINE };
}

// Map a column's schema type to a comparison strategy. Detection only ever emits
// Integer/Decimal/Boolean/Date/Timestamp/String, but the regex also covers the
// wider base-type catalog (Short/Long/Float/Double/Time/…) case-insensitively so
// a richer schema sorts right too. Unknown → lexical.
function sortKindFor(type?: string): 'number' | 'datetime' | 'boolean' | 'string' {
  const t = (type ?? '').trim().toLowerCase();
  if (/^(short|integer|int|long|bigint|float|double|decimal|numeric|number|real)$/.test(t)) return 'number';
  if (/^(date|timestamp|timestamptz|datetime|time)$/.test(t)) return 'datetime';
  if (/^(bool|boolean)$/.test(t)) return 'boolean';
  return 'string';
}

const BOOL_TRUE = new Set(['true', '1', 'yes', 't']);
const boolRank = (v: any) => (BOOL_TRUE.has(String(v).trim().toLowerCase()) ? 1 : 0);
const isBlank = (v: any) => v == null || (typeof v === 'string' && v.trim() === '');

// Stable, type-aware column comparator. The strategy is decided ONCE from the
// column type (so the comparison stays transitive — a per-pair numeric/lexical
// switch is not), blanks always sort last in both directions (DatasetTab parity),
// and numbers/dates/booleans compare by value rather than lexically.
function makeColumnComparator(column: string, type: string | undefined, dir: 'asc' | 'desc') {
  const kind = sortKindFor(type);
  const sign = dir === 'asc' ? 1 : -1;
  return (a: Record<string, any>, b: Record<string, any>) => {
    const av = a[column], bv = b[column];
    const ae = isBlank(av), be = isBlank(bv);
    if (ae || be) return ae && be ? 0 : ae ? 1 : -1;
    let cmp: number;
    switch (kind) {
      case 'number': {
        const na = Number(av), nb = Number(bv);
        cmp = Number.isNaN(na) || Number.isNaN(nb)
          ? String(av).localeCompare(String(bv), undefined, { numeric: true })
          : na - nb;
        break;
      }
      case 'datetime': {
        const ta = Date.parse(String(av)), tb = Date.parse(String(bv));
        cmp = Number.isNaN(ta) || Number.isNaN(tb)
          ? String(av).localeCompare(String(bv))
          : ta - tb;
        break;
      }
      case 'boolean':
        cmp = boolRank(av) - boolRank(bv);
        break;
      default:
        cmp = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
    }
    return sign * cmp;
  };
}

// Right pane for an unstructured dataset: a tabular file listing (the manifest's
// files as rows) over an empty schemaless grid — no media gallery / lightbox.
function UnstructuredRightPane({ name, icon, iconColor, items, loading, error, datasetId, schemaApplied, autoApplying, schema, rawRows, onImport, onApplySchema, onPreview, initialView, viewReady, onSaveView, page, pageSize, totalRows, hasMore, loadingRows, onPageChange }: {
  name: string;
  icon: string;
  iconColor: string;
  items: ManifestItem[];
  loading: boolean;
  error: string | null;
  datasetId: string | null;
  schemaApplied: boolean;
  autoApplying: boolean;
  schema: SchemaColumn[];
  rawRows: Record<string, any>[];
  onImport: () => void;
  onApplySchema: () => void;
  onPreview: (index: number) => void;
  initialView: GridViewState | null;
  viewReady: boolean;
  onSaveView: (view: GridViewState) => void;
  page: number;
  pageSize: number;
  totalRows: number;
  hasMore: boolean;
  loadingRows: boolean;
  onPageChange: (p: number) => void;
}) {
  const FILL_ROWS = 18;
  const [hovered, setHovered] = useState<number | null>(null);
  const { darkMode } = useDarkMode();
  const pal = gridPal(darkMode);
  const cellLine = `1px solid ${pal.line}`;
  // The row-index gutter is framed a touch heavier: the line right of row index
  // (vertical) and the line below the properties header (horizontal) — which
  // fuse at the gutter-header corner — render at 2px.
  const cellLineThick = `2px solid ${pal.line}`;
  // Once a schema is applied the collection is frozen to that single file —
  // Import (can't add more) and Apply (already done) are suppressed.
  const frozen = schemaApplied || autoApplying;
  // Keyset pagination: total pages from the server's row_count. The pager only
  // shows once the dataset spills past a single page.
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  // Show the pager when there's genuinely more than one page — driven by the
  // server's row_count, but also by `hasMore`/`page` so an unreliable count
  // can't strand the user on a partial first page.
  const paginated = totalPages > 1 || hasMore || page > 0;
  const prevDisabled = page === 0 || loadingRows;
  const nextDisabled = (!hasMore && page >= totalPages - 1) || loadingRows;
  const pager = paginated ? (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, padding: '0 8px' }}>
      <button
        type="button"
        title="Previous page"
        disabled={prevDisabled}
        onClick={() => onPageChange(page - 1)}
        style={pagerBtn(prevDisabled)}
        onMouseEnter={(e) => { if (!prevDisabled) e.currentTarget.style.background = 'rgba(45,114,210,0.10)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
      >
        {renderIconByName('chevron-left', 15, 'currentColor')}
      </button>
      <span style={{ minWidth: 64, textAlign: 'center', fontVariantNumeric: 'tabular-nums', fontSize: 12.5, color: 'var(--ws-text)' }}>
        {(page + 1).toLocaleString()} / {totalPages.toLocaleString()}
      </span>
      <button
        type="button"
        title="Next page"
        disabled={nextDisabled}
        onClick={() => onPageChange(page + 1)}
        style={pagerBtn(nextDisabled)}
        onMouseEnter={(e) => { if (!nextDisabled) e.currentTarget.style.background = 'rgba(45,114,210,0.10)'; }}
        onMouseLeave={(e) => { e.currentTarget.style.background = 'none'; }}
      >
        {renderIconByName('chevron-right', 15, 'currentColor')}
      </button>
    </span>
  ) : null;

  // Cell right-click menu + the include/exclude filters it drives + the
  // "View cell content" modal.
  const [cellMenu, setCellMenu] = useState<{ x: number; y: number; column: string; value: any; row: number } | null>(null);
  const [cellFilters, setCellFilters] = useState<Array<{ column: string; value: string; mode: 'include' | 'exclude' }>>([]);
  const [cellContent, setCellContent] = useState<{ column: string; value: any; row: number } | null>(null);
  // Slide animation for the cell-content inspector — mirrors the Object Explorer
  // detail pane exactly. `cellPane` holds the content through the exit so the
  // collapse animates; `cellPaneOpen` drives the translateX/opacity transition.
  const [cellPane, setCellPane] = useState<{ column: string; value: any; row: number } | null>(null);
  const [cellPaneOpen, setCellPaneOpen] = useState(false);
  useEffect(() => {
    if (cellContent) {
      setCellPane(cellContent);
      // Double rAF: paint the off-screen (translateX 100%) state once before
      // flipping to open, otherwise the entry transition is skipped.
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setCellPaneOpen(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setCellPaneOpen(false);
    const tm = setTimeout(() => setCellPane(null), 300);
    return () => clearTimeout(tm);
  }, [cellContent]);
  // Column header menu + the sort / per-column widths it drives.
  const [columnMenu, setColumnMenu] = useState<{ x: number; y: number; column: string } | null>(null);
  const [columnSort, setColumnSort] = useState<{ column: string; dir: 'asc' | 'desc' } | null>(null);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  // Pinned columns float to the left, in pin order; several can be pinned at once.
  const [pinnedColumns, setPinnedColumns] = useState<string[]>([]);
  // Column finder: the search bar pops a dropdown listing the dataset's columns
  // (filtered by what's typed); clicking one scrolls the grid to it and flashes it.
  const [columnSearch, setColumnSearch] = useState('');
  const [colMenuOpen, setColMenuOpen] = useState(false);
  // Picking a column from the finder isolates it: every other column is hidden
  // until "Show all columns" is clicked. Transient — not persisted to the view.
  const [isolatedColumn, setIsolatedColumn] = useState<string | null>(null);
  const searchWrapRef = useRef<HTMLSpanElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const colDropRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!colMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (colDropRef.current?.contains(t) || searchWrapRef.current?.contains(t)) return;
      setColMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setColMenuOpen(false); };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown, true); document.removeEventListener('keydown', onKey); };
  }, [colMenuOpen]);

  const isolateColumn = (col: string) => {
    setIsolatedColumn(col);
    setColumnSearch(col); // the picked column stays written in the search input
    setColMenuOpen(false);
  };
  // Clears the search box (the × inside the input) and any column isolation,
  // bringing every column back — the single reset, Foundry-style.
  const clearColumnSearch = () => {
    setColumnSearch('');
    setIsolatedColumn(null);
    searchInputRef.current?.focus();
  };

  // Render order: pinned columns first (in the order they were pinned), then the
  // rest in their natural schema order. Drives colgroup, headers and every cell.
  const orderedSchema = useMemo(() => {
    if (!pinnedColumns.length) return schema;
    const pinnedSet = new Set(pinnedColumns);
    const pinned = pinnedColumns
      .map((name) => schema.find((c) => c.name === name))
      .filter(Boolean) as SchemaColumn[];
    return [...pinned, ...schema.filter((c) => !pinnedSet.has(c.name))];
  }, [schema, pinnedColumns]);

  // The finder dropdown's list: every column (pin order), narrowed by the query.
  const visibleSchema = useMemo(() => {
    const q = columnSearch.trim().toLowerCase();
    return q ? orderedSchema.filter((c) => c.name.toLowerCase().includes(q)) : orderedSchema;
  }, [orderedSchema, columnSearch]);

  // What the grid actually paints: just the isolated column when one is picked
  // from the finder, otherwise every column in pin order. Falls back to all if
  // the isolated column has since vanished from the schema (stale selection).
  const renderSchema = useMemo(() => {
    if (!isolatedColumn) return orderedSchema;
    const only = orderedSchema.filter((c) => c.name === isolatedColumn);
    return only.length ? only : orderedSchema;
  }, [orderedSchema, isolatedColumn]);

  // Hydrate the persisted grid view once the parent's metadata fetch resolves,
  // then start persisting subsequent changes (debounced). Restoring is guarded
  // per-facet so a sort/pin set during the loading window survives, and the
  // post-hydration pass diffs against what's already on the server so it only
  // writes when state actually diverged (no redundant PUT on a clean open).
  const hydratedRef = useRef(false);
  const savedSnapRef = useRef('');
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (hydratedRef.current || !viewReady) return;
    hydratedRef.current = true;
    const v = initialView ?? {};
    if (Array.isArray(v.pinned)) setPinnedColumns(v.pinned.filter((c) => typeof c === 'string'));
    if (v.sort && typeof v.sort.column === 'string') setColumnSort(v.sort);
    if (v.widths && typeof v.widths === 'object') setColumnWidths(v.widths);
    if (Array.isArray(v.filters)) setCellFilters(v.filters);
    savedSnapRef.current = JSON.stringify({
      pinned: Array.isArray(v.pinned) ? v.pinned.filter((c) => typeof c === 'string') : [],
      sort: (v.sort && typeof v.sort.column === 'string') ? v.sort : null,
      widths: (v.widths && typeof v.widths === 'object') ? v.widths : {},
      filters: Array.isArray(v.filters) ? v.filters : [],
    });
    setHydrated(true);
  }, [viewReady, initialView]);

  useEffect(() => {
    if (!hydrated) return;
    const view = { pinned: pinnedColumns, sort: columnSort, widths: columnWidths, filters: cellFilters };
    const snap = JSON.stringify(view);
    if (snap === savedSnapRef.current) return;
    const t = setTimeout(() => { savedSnapRef.current = snap; onSaveView(view); }, 500);
    return () => clearTimeout(t);
  }, [hydrated, pinnedColumns, columnSort, columnWidths, cellFilters, onSaveView]);

  const displayedRows = useMemo(() => {
    let rows = cellFilters.length
      ? rawRows.filter((row) => cellFilters.every((f) => {
          const v = row[f.column] == null ? '' : String(row[f.column]);
          return f.mode === 'include' ? v === f.value : v !== f.value;
        }))
      : rawRows;
    if (columnSort) {
      const col = schema.find((c) => c.name === columnSort.column);
      rows = [...rows].sort(makeColumnComparator(columnSort.column, col?.type, columnSort.dir));
    }
    return rows;
  }, [rawRows, cellFilters, columnSort, schema]);

  const colW = (name: string) => columnWidths[name] ?? GRID_COL_W;
  const tableW = GRID_ROWNUM_W + renderSchema.reduce((s, c) => s + colW(c.name), 0);

  const addFilter = (column: string, value: any, mode: 'include' | 'exclude') => {
    const v = value == null ? '' : String(value);
    setCellFilters((prev) => {
      if (mode === 'include') return [...prev.filter((f) => f.column !== column), { column, value: v, mode }];
      return prev.some((f) => f.column === column && f.mode === 'exclude' && f.value === v) ? prev : [...prev, { column, value: v, mode }];
    });
  };
  const copyCell = (value: any) => { try { navigator.clipboard?.writeText(value == null ? '' : String(value)); } catch { /* noop */ } };

  // The finder's "Pin N column(s)" action: pins every column currently matching
  // the search, floats them left, and drops back to the full grid so the pinned
  // ones are visible in context.
  const pinMatchingColumns = () => {
    const names = visibleSchema.map((c) => c.name);
    if (!names.length) return;
    setPinnedColumns((prev) => [...prev, ...names.filter((n) => !prev.includes(n))]);
    setIsolatedColumn(null);
    setColumnSearch('');
    setColMenuOpen(false);
    toast.success(names.length === 1 ? 'Pinned 1 column' : `Pinned ${names.length} columns`);
  };

  // Pin + Sort + Copy column name + Expand + View cell content.
  const handleColumnAction = (action: ColumnMenuAction, column: string) => {
    switch (action) {
      case 'sort-asc': setColumnSort((prev) => prev && prev.column === column && prev.dir === 'asc' ? null : { column, dir: 'asc' }); break;
      case 'sort-desc': setColumnSort((prev) => prev && prev.column === column && prev.dir === 'desc' ? null : { column, dir: 'desc' }); break;
      case 'copy-name': try { navigator.clipboard?.writeText(column); toast.success('Column name copied'); } catch { /* noop */ } break;
      case 'expand': setColumnWidths((prev) => ({ ...prev, [column]: (prev[column] ?? GRID_COL_W) >= GRID_COL_W * 1.8 ? GRID_COL_W : Math.round(GRID_COL_W * 2) })); break;
      case 'pin': setPinnedColumns((prev) => prev.includes(column) ? prev.filter((c) => c !== column) : [...prev, column]); break;
      // Open the inspector on row 1 of this column; from there clicking any cell drives it.
      case 'view-content': { const first = displayedRows[0]; if (first) setCellContent({ column, value: first[column], row: 1 }); break; }
      default: toast.info('Coming soon'); break;
    }
  };
  return (
    <>
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 16px', borderBottom: LINE, flexShrink: 0, background: pal.header }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, maxWidth: 280, marginRight: 2 }}>
          {renderIconByName(icon, 16, iconColor)}
          <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={name}>{name}</span>
        </span>
        {schemaApplied && cellFilters.length > 0 && (
          <button type="button" style={U.actionLink} onClick={() => setCellFilters([])}>
            {renderIconByName('filter-remove', 12, 'currentColor')} Clear {cellFilters.length === 1 ? 'filter' : 'filters'}
          </button>
        )}
        <span style={{ flex: 1 }} />
        {!frozen && <button type="button" style={U.headerBtn} onClick={onImport}>Import</button>}
        {!frozen && (
          <button type="button" style={{ ...U.headerBtn, ...U.headerBtnPrimary }} onClick={() => onApplySchema()}>Apply a schema</button>
        )}
        {/* Counter + column search, far right (capture style): rectangular, full-height
            dividers, no pill. "Showing N rows | N columns | search". */}
        <span style={{ display: 'inline-flex', alignItems: 'stretch', alignSelf: 'stretch', flexShrink: 0, fontSize: 13.5, color: 'var(--ws-text-secondary)' }}>
          {schemaApplied ? (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0 12px' }}>
                Showing {displayedRows.length.toLocaleString()}{paginated && totalRows > 0 ? ` of ${totalRows.toLocaleString()}` : ''} {(paginated && totalRows > 0 ? totalRows : displayedRows.length) === 1 ? 'row' : 'rows'}
              </span>
              <span style={{ width: 1, background: HAIRLINE }} />
              {pager && (<>{pager}<span style={{ width: 1, background: HAIRLINE }} /></>)}
              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0 12px' }}>
                {isolatedColumn
                  ? `${renderSchema.length} of ${orderedSchema.length} columns`
                  : `${orderedSchema.length} ${orderedSchema.length === 1 ? 'column' : 'columns'}`}
              </span>
              <span style={{ width: 1, background: HAIRLINE }} />
              <span ref={searchWrapRef} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, padding: '0 10px 0 12px' }} onClick={() => setColMenuOpen(true)}>
                {renderIconByName('search', 14, 'var(--ws-text-tertiary)')}
                <input
                  ref={searchInputRef}
                  type="text"
                  value={columnSearch}
                  onChange={(e) => setColumnSearch(e.target.value)}
                  onFocus={() => setColMenuOpen(true)}
                  placeholder="Search columns…"
                  style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13.5, color: 'var(--ws-text)', width: 150, fontFamily: 'inherit', padding: 0 }}
                />
                {columnSearch && (
                  <button
                    type="button"
                    title="Clear"
                    onClick={(e) => { e.stopPropagation(); clearColumnSearch(); }}
                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 'none', background: 'none', padding: 0, cursor: 'pointer', color: 'var(--ws-text-tertiary)', flexShrink: 0 }}
                  >
                    {renderIconByName('cross', 13, 'currentColor')}
                  </button>
                )}
              </span>
            </>
          ) : (
            <>
              <span style={{ display: 'inline-flex', alignItems: 'center', padding: '0 12px' }}>
                Showing {items.length.toLocaleString()}{paginated && totalRows > 0 ? ` of ${totalRows.toLocaleString()}` : ''} {(paginated && totalRows > 0 ? totalRows : items.length) === 1 ? 'file' : 'files'}
              </span>
              {pager && (<><span style={{ width: 1, background: HAIRLINE }} />{pager}</>)}
            </>
          )}
        </span>
      </header>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', position: 'relative' }}>
        <div style={{ flex: 1, minWidth: 0, overflow: 'auto', background: schemaApplied ? pal.canvas : 'var(--ws-bg-elevated)' }}>
        {loading ? (
          <div style={emptyState}>Loading dataset…</div>
        ) : autoApplying ? (
          <div style={emptyState}>{renderIconByName('th', 28, 'var(--ws-text-quaternary)')}<div>Applying schema…</div></div>
        ) : error ? (
          <div style={emptyState}>{renderIconByName('th', 28, 'var(--ws-text-quaternary)')}<div>{error}</div></div>
        ) : schemaApplied ? (
          // Schema applied → the files were materialised as a table. Cells +
          // columns calqued from the "Enter data manually" editor.
          <table style={{ borderCollapse: 'collapse', tableLayout: 'fixed', width: tableW, fontSize: 13, fontFamily: GRID_FONT }}>
            <colgroup>
              <col style={{ width: GRID_ROWNUM_W }} />
              {renderSchema.map((c) => <col key={c.name} style={{ width: colW(c.name) }} />)}
            </colgroup>
            <thead>
              <tr>
                <th style={{ width: GRID_ROWNUM_W, padding: '7px 12px', borderBottom: cellLineThick, borderRight: cellLineThick, background: pal.header, position: 'sticky', top: 0, zIndex: 1 }} />
                {renderSchema.map((c) => {
                  const sorted = columnSort?.column === c.name;
                  const pinned = pinnedColumns.includes(c.name);
                  const menuActive = columnMenu?.column === c.name;
                  return (
                    <th
                      key={c.name}
                      onContextMenu={(e) => { e.preventDefault(); setColumnMenu({ x: e.clientX, y: e.clientY, column: c.name }); }}
                      style={{ padding: '7px 12px', borderBottom: cellLineThick, borderRight: cellLine, background: pal.header, textAlign: 'left', position: 'sticky', top: 0, zIndex: 1, cursor: 'default', transition: 'background 0.2s' }}
                    >
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-text)', letterSpacing: '-0.01em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.name || 'column'}</div>
                          <div style={{ marginTop: 1, display: 'flex', alignItems: 'center' }}><TypeBadge type={c.type} darkTooltip compact={false} iconSize={12} /></div>
                        </div>
                        <span style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          {pinned && (
                            <span title="Pinned" style={{ color: '#2d72d2', display: 'inline-flex' }}>
                              {renderIconByName('pin', 12, 'currentColor')}
                            </span>
                          )}
                          <button
                            type="button"
                            title="Column options"
                            onClick={(e) => {
                              e.stopPropagation();
                              const r = e.currentTarget.getBoundingClientRect();
                              setColumnMenu({ x: r.left, y: r.bottom + 4, column: c.name });
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(45,114,210,0.12)'; e.currentTarget.style.color = '#2d72d2'; }}
                            onMouseLeave={(e) => { e.currentTarget.style.background = menuActive ? 'rgba(45,114,210,0.12)' : 'transparent'; e.currentTarget.style.color = (sorted || menuActive) ? '#2d72d2' : 'var(--ws-text-quaternary)'; }}
                            style={{
                              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                              padding: 2, margin: '-2px -2px -2px 0', borderRadius: 3, border: 'none', cursor: 'pointer',
                              background: menuActive ? 'rgba(45,114,210,0.12)' : 'transparent',
                              color: (sorted || menuActive) ? '#2d72d2' : 'var(--ws-text-quaternary)',
                              transition: 'background 0.12s, color 0.12s',
                            }}
                          >
                            {renderIconByName(sorted ? (columnSort!.dir === 'asc' ? 'sort-asc' : 'sort-desc') : 'chevron-down', 12, 'currentColor')}
                          </button>
                          </span>
                          {c.isPrimaryKey && (
                            <DarkTooltip label="Primary key" style={{ flexShrink: 0 }}>
                              {renderIconByName('key', 12, PK_GOLD)}
                            </DarkTooltip>
                          )}
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map((row, idx) => (
                <tr key={idx}>
                  <td style={{ width: GRID_ROWNUM_W, height: GRID_ROW_H, lineHeight: `${GRID_ROW_H}px`, padding: '0 12px', textAlign: 'center', borderBottom: cellLine, borderRight: cellLineThick, color: 'var(--ws-text-secondary)', opacity: 0.6, background: idx % 2 !== 0 ? pal.stripe : pal.rownum, fontSize: 10.5 }}>{page * pageSize + idx + 1}</td>
                  {renderSchema.map((c) => {
                    // While the inspector is open, a plain click switches it to the
                    // clicked cell (Row N → Row M); the active cell is highlighted.
                    const active = !!cellContent && cellContent.row === idx + 1 && cellContent.column === c.name;
                    return (
                      <td
                        key={c.name}
                        onClick={() => { if (cellContent) setCellContent({ column: c.name, value: row[c.name], row: idx + 1 }); }}
                        onContextMenu={(e) => { e.preventDefault(); setCellMenu({ x: e.clientX, y: e.clientY, column: c.name, value: row[c.name], row: idx + 1 }); }}
                        style={{ height: GRID_ROW_H, lineHeight: `${GRID_ROW_H}px`, padding: '0 12px', borderBottom: cellLine, borderRight: cellLine, background: active ? 'rgba(45,114,210,.12)' : (idx % 2 !== 0 ? pal.stripe : pal.cell), fontSize: 13, color: 'var(--ws-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: cellContent ? 'pointer' : 'default', transition: 'background 0.2s' }}
                      >
                        {row[c.name] == null ? '' : String(row[c.name])}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div>
            {items.map((it, i) => {
              const downloadHref = datasetId && it.mediaItemRid
                ? `/api/projects/media-set/item?datasetId=${encodeURIComponent(datasetId)}&rid=${encodeURIComponent(it.mediaItemRid)}&download=${encodeURIComponent(it.path)}`
                : undefined;
              return (
                <div
                  key={i}
                  style={{ ...uRow(i), ...(hovered === i ? { background: 'rgba(45,114,210,.06)' } : null) }}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered((h) => (h === i ? null : h))}
                >
                  {renderIconByName('document', 15, 'var(--ws-text-tertiary)')}
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {it.path} <span style={{ color: 'var(--ws-text-tertiary)' }}>({formatBytes(it.bytes) || '—'})</span>
                  </span>
                  {hovered === i && (
                    <span style={{ display: 'inline-flex', gap: 14, flexShrink: 0 }}>
                      <button type="button" style={U.actionLink} onClick={() => onPreview(i)}>Preview</button>
                      {downloadHref && <a href={downloadHref} style={U.actionLink}>Download</a>}
                    </span>
                  )}
                </div>
              );
            })}
            {Array.from({ length: Math.max(0, FILL_ROWS - items.length) }).map((_, i) => (
              <div key={`e${i}`} style={uRow(items.length + i)} />
            ))}
          </div>
        )}
        </div>

        {/* "View cell content" → right inspector pane. Absolute overlay that
            slides in from the right with exactly the Object Explorer detail-pane
            animation (translateX + opacity, kept mounted through the exit). */}
        {cellPane && schemaApplied && (
          <aside style={{
            position: 'absolute', top: 0, right: 0, bottom: 0, width: 460, zIndex: 2,
            transform: cellPaneOpen ? 'translateX(0)' : 'translateX(100%)',
            opacity: cellPaneOpen ? 1 : 0,
            transition: `transform 0.3s ${PANE_EASE}, opacity 0.24s ${PANE_EASE}`,
            pointerEvents: cellPaneOpen ? 'auto' : 'none',
            borderLeft: PANE_LINE, display: 'flex', flexDirection: 'column', overflow: 'hidden',
            background: 'var(--ws-bg-elevated)',
          }}>
            <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: PANE_LINE, flexShrink: 0 }}>
              <span style={{ flexShrink: 0, fontSize: 13, fontWeight: 600, color: 'var(--ws-text-secondary)', whiteSpace: 'nowrap' }}>Row {cellPane.row}</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={cellPane.column}>{cellPane.column}</span>
              <button type="button" onClick={() => setCellContent(null)} title="Close" style={{ border: 'none', background: 'none', cursor: 'pointer', display: 'inline-flex', color: 'var(--ws-text-tertiary)' }}>{renderIconByName('cross', 15, 'currentColor')}</button>
            </header>
            <pre style={{ flex: 1, margin: 0, padding: 16, overflow: 'auto', fontSize: 12.5, lineHeight: 1.55, color: 'var(--ws-text)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: "'Source Code Pro', Menlo, Consolas, monospace" }}>
              {cellPane.value == null ? '' : String(cellPane.value)}
            </pre>
          </aside>
        )}
      </div>

      {cellMenu && (
        <CellContextMenu
          x={cellMenu.x}
          y={cellMenu.y}
          value={cellMenu.value}
          onIncludeOnly={() => addFilter(cellMenu.column, cellMenu.value, 'include')}
          onExclude={() => addFilter(cellMenu.column, cellMenu.value, 'exclude')}
          onViewContent={() => setCellContent({ column: cellMenu.column, value: cellMenu.value, row: cellMenu.row })}
          onCopy={() => copyCell(cellMenu.value)}
          onClose={() => setCellMenu(null)}
        />
      )}

      {columnMenu && (
        <ColumnContextMenu
          x={columnMenu.x}
          y={columnMenu.y}
          pinned={pinnedColumns.includes(columnMenu.column)}
          onAction={(a) => handleColumnAction(a, columnMenu.column)}
          onClose={() => setColumnMenu(null)}
        />
      )}

      {/* Column finder dropdown — pops under the search bar, lists the dataset's
          columns (filtered live); clicking one scrolls the grid to it. */}
      {colMenuOpen && schemaApplied && searchWrapRef.current && createPortal(
        (() => {
          const r = searchWrapRef.current!.getBoundingClientRect();
          // Keep the menu fully on-screen: it anchors to the trigger's left, but
          // the search bar lives at the far-right of the header, so pull the menu
          // back from the viewport edge before it would clip.
          const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
          const MARGIN = 12;
          const menuW = Math.max(r.width, 240);
          const left = Math.max(MARGIN, Math.min(r.left, vw - MARGIN - menuW));
          const top = r.bottom + 10;
          // Caret points back up at the centre of the search input (falling back
          // to the trigger centre), clamped to stay on the menu body — same pico
          // as the Recents flyout.
          const OUTLINE = 'var(--ws-border-strong, rgba(15,23,42,0.4))';
          const BG = 'var(--ws-bg-elevated, #fff)';
          const ir = searchInputRef.current?.getBoundingClientRect();
          const caretTargetX = ir ? ir.left + ir.width / 2 : r.left + r.width / 2;
          const caretX = Math.max(16, Math.min(caretTargetX - left, menuW - 16));
          return (
            <div ref={colDropRef} style={{ position: 'fixed', left, top, width: menuW, zIndex: 10002 }}>
              {/* Caret — a solid pointer above the card (zIndex 3) whose fill masks
                  the card's top border at the junction, reading as one seamless tab */}
              <div style={{
                position: 'absolute', top: -6, left: caretX - 6, width: 12, height: 12,
                background: BG, borderTop: `1px solid ${OUTLINE}`, borderLeft: `1px solid ${OUTLINE}`,
                borderTopLeftRadius: 2, transform: 'rotate(45deg)', zIndex: 3,
              }} />
              {/* Card — defined outline + lift, owns the height cap + scroll */}
              <div
                className={dropCss.menu}
                style={{
                  position: 'relative', zIndex: 2, width: '100%', maxHeight: 340, overflowY: 'auto',
                  border: `1px solid ${OUTLINE}`,
                  boxShadow: '0 16px 48px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.03)',
                }}
              >
                {visibleSchema.length === 0 ? (
                  <div style={{ padding: '8px 12px', fontSize: 12.5, color: 'var(--ws-text-tertiary)' }}>No columns match</div>
                ) : (
                  <>
                    {visibleSchema.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        className={dropCss.item}
                        style={{ width: '100%', textAlign: 'left', ...(isolatedColumn === c.name ? { background: 'rgba(45,134,89,0.10)', color: '#2D8659' } : null) }}
                        onClick={() => isolateColumn(c.name)}
                      >
                        {c.name}
                      </button>
                    ))}
                    <div className={dropCss.separator} />
                    <button
                      type="button"
                      className={dropCss.item}
                      style={{ width: '100%', textAlign: 'left', color: 'var(--ws-text-secondary)' }}
                      onClick={pinMatchingColumns}
                    >
                      {renderIconByName('pin', 13, 'currentColor')} Pin {visibleSchema.length} {visibleSchema.length === 1 ? 'column' : 'columns'}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })(),
        document.body,
      )}
    </>
  );
}
