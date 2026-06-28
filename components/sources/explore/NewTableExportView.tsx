// components/sources/explore/NewTableExportView.tsx
// Palantir Node — "New table export" configuration view
//
// Opened from the Overview "Table exports" capability card ("New" button).
// Rendered as a sub-view of SourceDetailView; the 3rd breadcrumb segment
// ("New export") is published by the parent via onSubViewChange.

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useUser, useOrganization } from '@clerk/nextjs';
import { toast } from 'sonner';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import { FileTypeIcon } from '@/components/workspace/tabs/projects/FileTypeIcon';
import { describeTime } from '@/lib/schedules/describe';
import styles from '@/app/(app)/[slug]/integraciones/integrations.module.css';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import ProjectLocationPicker from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import type { LocationSelection } from '@/components/workspace/tabs/projects/ProjectLocationPicker';
import FileBrowserModal from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import type { BrowsedItem } from '@/components/workspace/tabs/modelmanager/FileBrowserModal';
import ExploreAutofillModal from './ExploreAutofillModal';
import ExportColumnSelect from './ExportColumnSelect';
import BuildView from './BuildView';
import type { BuildInfo } from './BuildView';
import { buildArtifactRid } from '@/lib/projects/artifactRid';

// A single row in a schedule card's "⋯" actions menu — visual parity with the
// Pipeline Builder's artifact context menu (pipelineNodeContextMenu.module.css
// `.item`), translated to inline styles. icon-color-picker icon + label; `danger`
// tints it red (delete). Hover lifts the background and turns the icon primary.
function ScheduleActionItem({ icon, label, danger, onClick }: { icon: string; label: string; danger?: boolean; onClick: () => void }) {
  const [hover, setHover] = useState(false);
  const iconColor = danger ? 'var(--color-danger, #ef4444)' : (hover ? 'var(--primary, #6366f1)' : 'var(--text-color-secondary, #6b7280)');
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%',
        padding: '6px 11px', border: 'none', borderRadius: 4, fontSize: 13, fontWeight: 500,
        fontFamily: 'inherit', textAlign: 'left', cursor: 'pointer', transition: 'all 0.15s ease',
        color: danger ? 'var(--color-danger, #ef4444)' : 'var(--text-color-primary, #1a1a2e)',
        background: hover ? (danger ? 'rgba(239, 68, 68, 0.08)' : 'var(--input-bg-color, #f5f5f7)') : 'transparent',
      }}
    >
      <span style={{ display: 'flex', alignItems: 'center', gap: 9, flex: 1, minWidth: 0 }}>
        <span style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18, flexShrink: 0, color: iconColor, transition: 'color 0.15s ease' }}>{renderIconByName(icon, 16, 'currentColor')}</span>
        <span style={{ flex: '0 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      </span>
    </button>
  );
}

// ============================================================================
// TYPES
// ============================================================================

type ExportMode =
  | 'mirror'
  | 'full_no_truncate'
  | 'full_truncate'
  | 'incremental'
  | 'incremental_truncate'
  | 'incremental_fail_if_not_append'
  | 'merge';

type ReadMode = 'snapshot' | 'incremental';
type Truncation = 'never' | 'always' | 'on_snapshot';

const READ_MODE_LABEL: Record<ReadMode, string> = {
  snapshot: 'Snapshot',
  incremental: 'Incremental',
};

const TRUNCATION_LABEL: Record<Truncation, string> = {
  never: 'Never',
  always: 'Always',
  on_snapshot: 'When the dataset has a SNAPSHOT',
};

interface ColumnDef {
  name: string;
  type: string;
}

interface ColumnMapping {
  dataset: string;
  dest: string;
}

interface NewTableExportViewProps {
  userId: string;
  /** Integration id (e.g. 'postgresql') — for table/preview discovery endpoints. */
  serviceId: string;
  /** Resolved credential id for the source — required to list tables/columns. */
  credentialId: string | null;
  sourceName: string;
  /** Service display name, e.g. 'PostgreSQL' — used in the destination config card. */
  serviceName: string;
  /** Export kind label, e.g. 'table' → "New table export". */
  kindLabel?: string;
  /** When set, the view loads this saved export (its project_files id) and
   *  mounts straight into the detail/overview phase instead of the create flow. */
  loadExportFileId?: string | null;
  /** Notify the parent breadcrumb when the export gets a real name on save. */
  onTitleChange?: (label: string) => void;
  onBack: () => void;
}

type ExportPhase = 'config' | 'detail';
type DetailTab = 'overview' | 'history' | 'configuration' | 'build';

// The detail tab is remembered per-export (sessionStorage) so a refresh lands
// back where the user was — notably the Build tab with its success/error log.
function readSavedTab(fileId: string | null | undefined): DetailTab {
  if (!fileId || typeof window === 'undefined') return 'overview';
  try {
    const t = sessionStorage.getItem(`teTab:${fileId}`);
    if (t === 'overview' || t === 'history' || t === 'configuration' || t === 'build') return t;
  } catch {}
  return 'overview';
}

// Human labels for the persisted export modes (History transaction detail).
const EXPORT_MODE_LABELS: Record<string, string> = {
  mirror: 'Mirror',
  full_no_truncate: 'Full · no truncate',
  full_truncate: 'Full · truncate',
  incremental: 'Incremental',
  incremental_truncate: 'Incremental · truncate',
  incremental_fail_if_not_append: 'Incremental · append-only',
  merge: 'Merge',
};

function fmtRunDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  try { return new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  catch { return '—'; }
}

function fmtRunDuration(start: string | null | undefined, end: string | null | undefined): string {
  if (!start || !end) return '—';
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!isFinite(ms) || ms < 0) return '—';
  const sec = Math.round(ms / 1000);
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}


interface ExportModeDef {
  id: ExportMode;
  title: string;
  desc: string;
  readMode: ReadMode;
  truncation: Truncation;
  failIfNotAppend?: boolean;
  recommended?: boolean;
}

const EXPORT_MODES: ExportModeDef[] = [
  {
    id: 'mirror',
    title: 'Efficiently mirror dataset to external table',
    desc: 'The external table will always match what you see in the dataset. This is achieved by always incrementally exporting any unexported transactions from the current dataset view, and truncating the external table when the dataset is snapshotted. This mode does not support update and delete transactions in the upstream dataset.',
    readMode: 'incremental',
    truncation: 'on_snapshot',
    recommended: true,
  },
  {
    id: 'merge',
    title: 'Merge into external table (upsert by primary key)',
    desc: 'Insert new rows and update existing ones, matched on the primary key of the destination table — without truncating or deleting. The safe choice when the target table is referenced by foreign keys (it never breaks them), or when you simply want to keep rows in place. Requires a primary key (or unique constraint) on the destination, and that key must be among your column mappings. Rows removed from the source are NOT deleted from the target.',
    readMode: 'snapshot',
    truncation: 'never',
    recommended: true,
  },
  {
    id: 'full_no_truncate',
    title: 'Full dataset without truncation',
    desc: 'Always export a snapshot of the entire view of the dataset, without truncating the external table beforehand. This option is nearly guaranteed to cause duplicates in the external table. It can be useful when external systems consume and remove rows after each run, or when re-exporting already-exported rows is desired.',
    readMode: 'snapshot',
    truncation: 'never',
  },
  {
    id: 'full_truncate',
    title: 'Full dataset with truncation',
    desc: 'Truncate the target table, then export a snapshot of the full current dataset view. The external table always mirrors the dataset, but this is less efficient than the incremental “efficiently mirror to external table” option. Useful if edits to the external table may have happened between exports and you wish to always overwrite them.',
    readMode: 'snapshot',
    truncation: 'always',
  },
  {
    id: 'incremental',
    title: 'Export incrementally',
    desc: 'Export only unexported transactions from the current view, without truncating the target table. This mode does not support update and delete transactions in the upstream dataset. Mirrors the dataset with append transactions only, avoiding re-exporting all data. May produce duplicate records in the target table if the upstream dataset has a snapshot transaction.',
    readMode: 'incremental',
    truncation: 'never',
  },
  {
    id: 'incremental_truncate',
    title: 'Export incrementally with truncation',
    desc: 'Export only transactions from the current view that have not previously been exported. Before every export, the target table is truncated. This mode is useful when treating the target table like a message queue — for example, when another task picks up rows from the table and writes them elsewhere. This mode does not support update and delete transactions in the upstream dataset.',
    readMode: 'incremental',
    truncation: 'always',
  },
  {
    id: 'incremental_fail_if_not_append',
    title: 'Export incrementally and fail if not append',
    desc: 'Export only unexported transactions from the current view, failing if there is a snapshot, update, or delete transaction after the first run. Mirrors the dataset with append transactions only, avoiding re-exporting all data and guarding against duplicate data due to unsupported transactions.',
    readMode: 'incremental',
    truncation: 'never',
    failIfNotAppend: true,
  },
];

// Non-relational destinations (Cosmos document store, DynamoDB key-value, HBase
// wide-column, Excel file) support only the 3 NON-truncating, insert-mode
// exports — they have no relational TRUNCATE, and a write is an upsert by
// key/row-id or an append. Order matches the relational catalog.
const DOC_STORE_MODE_IDS: ExportMode[] = ['full_no_truncate', 'incremental', 'incremental_fail_if_not_append'];

// ============================================================================
// SUBCOMPONENTS
// ============================================================================

function WarnIcon() {
  return (
    <span style={{ display: 'inline-flex', flexShrink: 0, marginTop: 1, color: 'currentColor' }}>
      {renderIconByName('warning-sign', 16, 'currentColor')}
    </span>
  );
}

function MiniTable({ label, rows, highlight }: { label: string; rows: [string, string][]; highlight?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--ws-text-tertiary)', textAlign: 'center' }}>{label}</span>
      <div style={{ border: '1px solid var(--ws-border)', borderRadius: 3, overflow: 'hidden', background: 'var(--ws-bg-elevated)', minWidth: 96 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', fontSize: 10, fontWeight: 600, color: 'var(--ws-text-secondary)', background: 'rgba(45,114,210,0.08)', borderBottom: '1px solid var(--ws-border-light)' }}>
          <span style={{ padding: '3px 8px' }}>ID</span>
          <span style={{ padding: '3px 8px' }}>Value</span>
        </div>
        {rows.map(([id, val], i) => (
          <div key={i} style={{
            display: 'grid', gridTemplateColumns: '1fr 1.4fr', fontSize: 10.5, color: 'var(--ws-text)',
            background: highlight === i ? 'rgba(205,66,70,0.1)' : 'transparent',
            borderTop: i > 0 ? '1px solid var(--ws-border-light)' : 'none',
          }}>
            <span style={{ padding: '3px 8px' }}>{id}</span>
            <span style={{ padding: '3px 8px' }}>{val}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ModeDiagram() {
  return (
    <div style={{ background: 'var(--ws-bg-subtle)', border: '1px solid var(--ws-border-light)', borderRadius: 4, padding: '20px 24px', margin: '0 0 18px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 18, flexWrap: 'wrap' }}>
      <MiniTable label="Build 1" rows={[['1', 'foo']]} />
      <MiniTable label="Build 2" rows={[['1', 'foo'], ['2', 'bar']]} highlight={1} />
      <span style={{ display: 'inline-flex', flexShrink: 0, color: 'var(--ws-text-tertiary)' }}>
        {renderIconByName('chevron-right', 22, 'currentColor')}
      </span>
      <MiniTable label="External table" rows={[['1', 'foo'], ['2', 'bar']]} highlight={1} />
    </div>
  );
}

function Toggle({ on, onChange, ariaLabel }: { on: boolean; onChange: (v: boolean) => void; ariaLabel?: string }) {
  return (
    <button
      role="switch" aria-checked={on} aria-label={ariaLabel} onClick={() => onChange(!on)}
      style={{ width: 38, height: 22, borderRadius: 11, border: 'none', cursor: 'pointer', background: on ? '#2d72d2' : 'var(--ws-border)', position: 'relative', flexShrink: 0, transition: 'background 0.15s ease', padding: 0 }}
    >
      <span style={{ position: 'absolute', top: 3, left: on ? 19 : 3, width: 16, height: 16, borderRadius: '50%', background: '#fff', transition: 'left 0.15s ease', boxShadow: '0 1px 2px rgba(0,0,0,0.25)' }} />
    </button>
  );
}

const RED = '#cd4246';

// ============================================================================
// COMPONENT
// ============================================================================

export default function NewTableExportView({ userId, serviceId, credentialId, sourceName, serviceName, kindLabel = 'table', loadExportFileId, onTitleChange, onBack }: NewTableExportViewProps) {
  const { user } = useUser();
  const { navigateTo, trackRecent } = useWorkspace();
  const [phase, setPhase] = useState<ExportPhase>(loadExportFileId ? 'detail' : 'config');
  // project_files id of this export (= its lineage node id). From the deep-link
  // prop when opened saved, or from the POST response right after creating.
  const [exportFileId, setExportFileId] = useState<string | null>(loadExportFileId || null);
  const [activeTab, setActiveTab] = useState<DetailTab>(() => readSavedTab(loadExportFileId));
  const [exportRid, setExportRid] = useState('');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [ridCopied, setRidCopied] = useState(false);
  const [build, setBuild] = useState<BuildInfo | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [exportId, setExportId] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  // Guards the one-shot Build re-hydration from the latest run on mount.
  const hydratedRunRef = useRef(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [exploreOpen, setExploreOpen] = useState(false);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);
  const [selected, setSelected] = useState<BrowsedItem | null>(null);
  const [datasetColumns, setDatasetColumns] = useState<ColumnDef[]>([]);
  const [exportName, setExportName] = useState('');
  const [exportLocation, setExportLocation] = useState<LocationSelection | null>(null);
  const [dupError, setDupError] = useState<string | null>(null);
  const [dupChecking, setDupChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  // Cosmos DB / DynamoDB / Excel / HBase are non-relational destinations: only the
  // 3 non-truncating export modes apply (a write is an upsert-by-key, or an append
  // for Excel — none truncate), and the config card keeps the same database /
  // schema / table fields for parity with the Foundry card. Each native writer
  // uses only what it needs: Cosmos → id + partition key, DynamoDB → table +
  // region (from the credential), Excel → "{workbookId}:{worksheet}" in the
  // table field (the Explore picker's format) + Graph auth from the credential,
  // HBase → namespace (database) + table + column families (writer pending).
  const isCosmos = serviceId === 'azure';
  const isDynamo = serviceId === 'dynamodb';
  const isExcel = serviceId === 'excel';
  const isHbase = serviceId === 'hbase';
  const isDocStore = isCosmos || isDynamo || isExcel || isHbase;
  const [mode, setMode] = useState<ExportMode>(isDocStore ? 'incremental' : 'mirror');
  const [showMoreModes, setShowMoreModes] = useState(false);
  const [destDatabase, setDestDatabase] = useState('');
  const [destSchema, setDestSchema] = useState('');
  const [destTable, setDestTable] = useState('');
  const [destColumns, setDestColumns] = useState<ColumnDef[]>([]);
  const [loadingDestCols, setLoadingDestCols] = useState(false);
  const [mappings, setMappings] = useState<ColumnMapping[]>([]);
  const [configureColumns, setConfigureColumns] = useState(true);
  const [enableBatching, setEnableBatching] = useState(false);
  const [batchSize, setBatchSize] = useState(1000);

  // ── Persisted schedules that touch this export (overview ▸ Schedules) ──
  const { organization } = useOrganization();
  const [schedules, setSchedules] = useState<any[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [memberNames, setMemberNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!organization) return;
    let cancelled = false;
    (organization.getMemberships({ pageSize: 100 } as any) as Promise<any>).then((res: any) => {
      if (cancelled) return;
      const map: Record<string, string> = {};
      for (const m of (res?.data ?? [])) {
        const pud = m.publicUserData ?? {};
        const nm = [pud.firstName, pud.lastName].filter(Boolean).join(' ').trim() || pud.identifier;
        if (pud.userId && nm) map[pud.userId] = nm;
      }
      setMemberNames(map);
    }).catch(() => { /* keep empty */ });
    return () => { cancelled = true; };
  }, [organization]);
  useEffect(() => {
    if (phase !== 'detail' || !exportFileId) { setSchedules([]); return; }
    let cancelled = false;
    setLoadingSchedules(true);
    fetch(`/api/schedules?resourceId=${encodeURIComponent(exportFileId)}`)
      .then(r => (r.ok ? r.json() : { schedules: [] }))
      .then(j => { if (!cancelled) setSchedules(j.schedules || []); })
      .catch(() => { /* keep prior */ })
      .finally(() => { if (!cancelled) setLoadingSchedules(false); });
    return () => { cancelled = true; };
  }, [phase, exportFileId, activeTab]);
  const userFullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim() || (user?.fullName ?? '').trim() || user?.primaryEmailAddress?.emailAddress || 'You';
  const resolveScheduleUser = (uid?: string) => (uid ? (uid === user?.id ? userFullName : (memberNames[uid] || 'A member')) : 'Unknown');

  // Refresh the schedule list after an action (run / enable-disable / delete).
  const reloadSchedules = useCallback(async () => {
    if (!exportFileId) return;
    try {
      const res = await fetch(`/api/schedules?resourceId=${encodeURIComponent(exportFileId)}`);
      if (res.ok) { const j = await res.json(); setSchedules(j.schedules || []); }
    } catch { /* keep prior list */ }
  }, [exportFileId]);
  // The schedule card's "⋯" actions menu (portalled). Holds the schedule + anchor.
  const [actionsMenu, setActionsMenu] = useState<{ schedule: any; x: number; y: number } | null>(null);

  // A table_export is a first-class Project & Files artifact → mark it in Recents
  // when its detail opens, and persist the integrations deep-link so re-opening
  // from Recents lands right back on this export.
  useEffect(() => {
    if (phase !== 'detail' || !exportFileId) return;
    trackRecent({
      key: `table_export:${exportFileId}`,
      iconType: 'table_export',
      label: exportName.trim() || 'Table export',
      path: `Data Connection · ${sourceName}`,
      // deepState carries the export deep-link so clicking the recent re-opens the
      // export's detail view (IntegrationsTab consumes it), like the P&F item does.
      nav: { viewType: 'integrations', viewLabel: exportName.trim() || 'Table export', deepState: { activeView: 'source-detail', integrationId: serviceId, credentialId, openExportFileId: exportFileId } },
    });
  }, [phase, exportFileId, exportName, serviceId, credentialId, sourceName]); // eslint-disable-line react-hooks/exhaustive-deps

  const datasetLabel = selected ? (selected.displayName || selected.name) : null;
  const nameInvalid = !exportName.trim();
  const tableInvalid = !destTable.trim();
  const destReady = isDocStore ? !!destTable.trim() : (!!destSchema.trim() && !!destTable.trim());
  // Location is only needed to CREATE; an existing export (exportId set) updates
  // in place, so it doesn't require picking a location again.
  const canSave = !!selected && !nameInvalid && !tableInvalid && (!!exportId || !!exportLocation) && !dupError && !dupChecking;
  // No more rows than columns available on the narrower side.
  const canAddMapping = mappings.length < Math.min(datasetColumns.length, destColumns.length);

  // Debounced duplicate-name check at the chosen location (mirrors the
  // source wizard's Name & Location step). Aborts in-flight requests so a
  // fast typer never sees a stale verdict.
  useEffect(() => {
    const trimmed = exportName.trim();
    if (!trimmed || !exportLocation) { setDupError(null); setDupChecking(false); return; }
    setDupChecking(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          userId,
          projectId: exportLocation.projectId,
          ...(exportLocation.folderId ? { parentId: exportLocation.folderId } : {}),
        });
        const resp = await fetch(`/api/projects?${params}`, { signal: controller.signal });
        if (!resp.ok) throw new Error('check failed');
        const data = await resp.json();
        const exists = (data.files || []).some((f: { name: string }) => f.name.toLowerCase() === trimmed.toLowerCase());
        if (!controller.signal.aborted) {
          setDupError(exists ? `An item named “${trimmed}” already exists at this location` : null);
        }
      } catch (err: any) {
        if (err?.name !== 'AbortError') setDupError(null);
      } finally {
        if (!controller.signal.aborted) setDupChecking(false);
      }
    }, 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [exportName, exportLocation, userId]);

  const visibleModes = isDocStore
    ? EXPORT_MODES.filter(m => DOC_STORE_MODE_IDS.includes(m.id))
    : (showMoreModes ? EXPORT_MODES : EXPORT_MODES.filter(m => m.recommended));

  const loadDatasetColumns = useCallback(async (item: BrowsedItem) => {
    const toCols = (schema: any[]): ColumnDef[] =>
      (schema || []).map((c: any) => ({ name: c.name, type: c.type || 'string' }));
    try {
      // Primary: by project_files id (BrowsedItem.id) — the /api/datasets
      // fileId branch returns { dataset } with its schema directly.
      const r = await fetch(`/api/datasets?fileId=${encodeURIComponent(item.id)}`);
      if (r.ok) {
        const d = await r.json();
        const cols = toCols(d?.dataset?.schema);
        if (cols.length) { setDatasetColumns(cols); return; }
      }
      // Fallback: by datasetId stamped on the file metadata.
      const dsId = (item.metadata?.datasetId ?? item.metadata?.dataset_id) as string | undefined;
      if (dsId) {
        const r2 = await fetch(`/api/datasets?datasetId=${encodeURIComponent(dsId)}`);
        if (r2.ok) {
          const d2 = await r2.json();
          setDatasetColumns(toCols(d2?.dataset?.schema));
          return;
        }
      }
      setDatasetColumns([]);
    } catch {
      setDatasetColumns([]);
    }
  }, []);

  const handlePick = useCallback((items: BrowsedItem[]) => {
    const item = items[0];
    setPickerOpen(false);
    if (!item) return;
    setSelected(item);
    setMappings([]);
    setDatasetColumns([]);
    loadDatasetColumns(item);
  }, [loadDatasetColumns]);

  const handlePickTable = useCallback(async (schema: string, table: string) => {
    setDestSchema(schema);
    setDestTable(table);
    setExploreOpen(false);
    if (!credentialId) return;
    setLoadingDestCols(true);
    let destCols: ColumnDef[] = [];
    try {
      const url = `/api/integrations/${serviceId}/preview?userId=${encodeURIComponent(userId)}&credentialId=${encodeURIComponent(credentialId)}&table=${encodeURIComponent(table)}&schema=${encodeURIComponent(schema)}&limit=1&offset=0`;
      const r = await fetch(url);
      const d = await r.json();
      destCols = (d?.columns || []).map((c: any) => ({ name: c.name, type: c.type || 'string' }));
    } catch {
      destCols = [];
    } finally {
      setLoadingDestCols(false);
    }
    setDestColumns(destCols);
    // Autofill: map dataset columns onto destination columns that share a name.
    if (datasetColumns.length && destCols.length) {
      const destByName = new Map(destCols.map(c => [c.name.toLowerCase(), c.name]));
      const auto = datasetColumns
        .filter(dc => destByName.has(dc.name.toLowerCase()))
        .map(dc => ({ dataset: dc.name, dest: destByName.get(dc.name.toLowerCase())! }));
      setMappings(auto.length ? auto : [{ dataset: '', dest: '' }]);
    } else {
      setMappings([{ dataset: '', dest: '' }]);
    }
  }, [credentialId, serviceId, userId, datasetColumns]);

  const updateMapping = useCallback((i: number, side: keyof ColumnMapping, v: string) => {
    setMappings(prev => prev.map((m, idx) => (idx === i ? { ...m, [side]: v } : m)));
  }, []);
  const addMapping = useCallback(() => setMappings(prev => [...prev, { dataset: '', dest: '' }]), []);
  const removeMapping = useCallback((i: number) => setMappings(prev => prev.filter((_, idx) => idx !== i)), []);
  const clearMappings = useCallback(() => setMappings([]), []);

  // The current (in-memory) export config as an API payload — shared by Save and
  // by Run, so Run can persist exactly what's on screen before executing.
  const currentConfigBody = useCallback(() => ({
    service: serviceId,
    credentialId,
    datasetFileId: selected?.id,
    datasetName: datasetLabel,
    destinationSchema: destSchema.trim(),
    destinationTable: destTable.trim(),
    exportMode: mode,
    columnMappings: mappings.filter(m => m.dataset && m.dest),
    batchingEnabled: enableBatching,
    batchSize,
    config: { kindLabel, ...(isDocStore ? { destinationDatabase: destDatabase.trim() } : {}) },
  }), [serviceId, credentialId, selected, datasetLabel, destSchema, destTable, mode, mappings, enableBatching, batchSize, kindLabel, isDocStore, destDatabase]);

  const handleSave = useCallback(async () => {
    const isUpdate = !!exportId;
    if (!canSave || saving || (!isUpdate && !exportLocation)) return;
    setSaving(true);
    try {
      const resp = await fetch('/api/table-exports', {
        method: isUpdate ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(isUpdate
            ? { id: exportId }
            : { projectId: exportLocation!.projectId, folderId: exportLocation!.folderId }),
          name: exportName.trim(),
          ...currentConfigBody(),
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        if (resp.status === 409 || err?.error === 'name_in_use') {
          setDupError('An export with that name already exists at this location');
          return;
        }
        throw new Error(err?.error || 'Failed to save export');
      }
      const data = await resp.json();
      if (!isUpdate) {
        const newFileId = data.export?.file_id || data.export?.fileId || null;
        setExportId(data.export?.id || null);
        setExportFileId(newFileId);
        setExportRid(newFileId ? buildArtifactRid('table_export', newFileId) : '');
        setPhase('detail');
      }
      setSavedAt(new Date());
      setActiveTab('overview');
      onTitleChange?.(exportName.trim());
      toast.success(isUpdate ? 'Export updated' : 'Export saved');
    } catch (e: any) {
      toast.error(e?.message || 'Failed to save export');
    } finally {
      setSaving(false);
    }
  }, [canSave, saving, exportId, exportLocation, exportName, currentConfigBody, onTitleChange]);

  // Deep-link load: hydrate a saved export from its satellite row and mount
  // straight into the detail view. Fired when opened from a Project & Files
  // table_export artifact.
  useEffect(() => {
    if (!loadExportFileId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/table-exports?fileId=${encodeURIComponent(loadExportFileId)}`);
        if (!r.ok) return;
        const d = await r.json();
        const ex = d?.export;
        if (!ex || cancelled) return;
        setExportId(ex.id || null);
        setExportName(ex.name || '');
        setExportRid(ex.file_id ? buildArtifactRid('table_export', ex.file_id) : '');
        setSavedAt(ex.created_at ? new Date(ex.created_at) : null);
        setDestDatabase(ex.config?.destinationDatabase || '');
        setDestSchema(ex.destination_schema || '');
        setDestTable(ex.destination_table || '');
        setMode((ex.export_mode as ExportMode) || 'mirror');
        setMappings(Array.isArray(ex.column_mappings) ? ex.column_mappings : []);
        setEnableBatching(!!ex.batching_enabled);
        if (ex.batch_size) setBatchSize(ex.batch_size);
        if (ex.dataset_name || ex.dataset_file_id) {
          const ds: BrowsedItem = {
            id: ex.dataset_file_id || '', name: ex.dataset_name || 'dataset',
            displayName: ex.dataset_name || 'dataset', type: 'dataset', projectId: '', projectName: '',
          };
          setSelected(ds);
          if (ex.dataset_file_id) loadDatasetColumns(ds);
        }
        if (ex.destination_schema && ex.destination_table && credentialId) {
          try {
            const url = `/api/integrations/${serviceId}/preview?userId=${encodeURIComponent(userId)}&credentialId=${encodeURIComponent(credentialId)}&table=${encodeURIComponent(ex.destination_table)}&schema=${encodeURIComponent(ex.destination_schema)}&limit=1&offset=0`;
            const pr = await fetch(url);
            const pd = await pr.json();
            if (!cancelled) setDestColumns((pd?.columns || []).map((c: any) => ({ name: c.name, type: c.type || 'string' })));
          } catch { /* noop */ }
        }
        if (cancelled) return;
        setActiveTab(readSavedTab(loadExportFileId));
        setPhase('detail');
        onTitleChange?.(ex.name || '');
      } catch { /* noop */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadExportFileId]);

  // Remember the active tab per-export so a refresh restores it (the Build tab
  // must persist exactly as the user left it).
  useEffect(() => {
    if (!exportFileId) return;
    try { sessionStorage.setItem(`teTab:${exportFileId}`, activeTab); } catch {}
  }, [activeTab, exportFileId]);

  const fmtTime = (s: string | null) => s ? new Date(s).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '—';

  const buildFromRun = useCallback((run: any): BuildInfo => {
    const jobStatus: 'succeeded' | 'running' | 'failed' | 'pending' =
      run.status === 'succeeded' ? 'succeeded'
        : (run.status === 'failed' || run.status === 'cancelled') ? 'failed'
        : run.status === 'queued' ? 'pending'
        : 'running';
    let duration = '—';
    if (run.started_at && run.finished_at) {
      const ms = new Date(run.finished_at).getTime() - new Date(run.started_at).getTime();
      duration = `${Math.max(0, Math.round(ms / 1000))}s`;
    }
    const status: BuildInfo['status'] =
      (['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const).includes(run.status) ? run.status : 'running';
    return {
      id: run.id,
      status,
      startedAt: fmtTime(run.started_at || run.created_at),
      endedAt: run.finished_at ? fmtTime(run.finished_at) : null,
      duration,
      error: (status === 'failed' && run.error_message)
        ? { message: run.error_message as string, code: (run.error_code as string) || undefined }
        : undefined,
      datasets: [{
        id: `job-${run.id}`,
        name: run.dataset_name || exportName.trim() || destTable || 'export',
        path: run.destination || `${destSchema || 'public'}.${destTable}`,
        status: jobStatus,
      }],
    };
  }, [exportName, destSchema, destTable]);

  const pollRun = useCallback(async (runId: string, attempt = 0) => {
    if (activeRunIdRef.current !== runId) return; // superseded by a newer run
    if (attempt > 80) { // ~2 min cap — stop spinning if the worker never reports
      toast.message('Export is taking longer than expected', { description: 'The Build tab will update once the run finishes.' });
      return;
    }
    try {
      const r = await fetch(`/api/table-exports/runs/${encodeURIComponent(runId)}`);
      if (activeRunIdRef.current !== runId) return;
      if (r.ok) {
        const d = await r.json();
        const run = d?.run;
        if (run) {
          setBuild(buildFromRun(run));
          if (run.status === 'succeeded' || run.status === 'failed' || run.status === 'cancelled') {
            if (run.status === 'failed') {
              toast.error('Export failed', { description: run.error_message || 'See the Build tab for details', duration: 7000 });
            } else if (run.status === 'succeeded') {
              toast.success('Export complete', {
                description: typeof run.rows_exported === 'number'
                  ? `${run.rows_exported.toLocaleString()} rows written to ${run.destination ?? 'the destination'}`
                  : undefined,
              });
            }
            return; // terminal — stop polling
          }
        }
      }
    } catch { /* transient — keep polling */ }
    if (activeRunIdRef.current !== runId) return;
    pollRef.current = setTimeout(() => pollRun(runId, attempt + 1), 1500);
  }, [buildFromRun]);

  // On mount (once exportId is known), re-hydrate the Build tab from the
  // export's most recent run so a finished run's success/error survives a
  // refresh; resume polling if the run is still in flight.
  useEffect(() => {
    if (phase !== 'detail' || !exportId || hydratedRunRef.current) return;
    hydratedRunRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/table-exports/runs?exportId=${encodeURIComponent(exportId)}`);
        if (!r.ok || cancelled) return;
        const d = await r.json();
        const run = d?.run;
        if (!run || cancelled) return;
        setBuild(buildFromRun(run));
        if (run.status === 'queued' || run.status === 'running') {
          activeRunIdRef.current = run.id;
          pollRun(run.id, 0);
        }
      } catch { /* no run yet */ }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, exportId]);

  // Persist the current config to the existing export (PUT) before running, so the
  // worker exports exactly what's configured on screen — not the last saved row.
  const persistConfig = useCallback(async (): Promise<boolean> => {
    if (!exportId) return false;
    try {
      const resp = await fetch('/api/table-exports', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: exportId, ...currentConfigBody() }),
      });
      return resp.ok;
    } catch { return false; }
  }, [exportId, currentConfigBody]);

  const handleRun = useCallback(async () => {
    if (!exportId) { toast.error('Save the export before running it'); return; }
    // Save the current config first so the run exports exactly what's on screen.
    const persisted = await persistConfig();
    if (!persisted) { toast.error('Could not save the configuration before running'); return; }
    if (pollRef.current) { clearTimeout(pollRef.current); pollRef.current = null; }
    activeRunIdRef.current = null; // invalidate any in-flight poll loop
    setActiveTab('build');
    setBuild({
      id: 'queued', status: 'queued',
      startedAt: new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
      endedAt: null, duration: '—',
      datasets: [{ id: 'job', name: exportName.trim() || destTable || 'export', path: `${destSchema || 'public'}.${destTable}`, status: 'pending' }],
    });
    try {
      const resp = await fetch('/api/table-exports/run', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exportId }),
      });
      if (!resp.ok) {
        const e = await resp.json().catch(() => ({}));
        throw new Error(e?.message || e?.error || 'Failed to start export');
      }
      const d = await resp.json();
      if (d?.runId) { activeRunIdRef.current = d.runId; pollRun(d.runId, 0); }
    } catch (e: any) {
      toast.error('Could not start export', { description: e?.message });
      setBuild(null);
    }
  }, [exportId, persistConfig, exportName, destSchema, destTable, pollRun]);

  // Stop polling on unmount.
  useEffect(() => () => { activeRunIdRef.current = null; if (pollRef.current) clearTimeout(pollRef.current); }, []);

  // History tab: load every successful build (with its transaction details).
  useEffect(() => {
    if (activeTab !== 'history' || !exportId) return;
    let cancelled = false;
    setHistoryLoading(true);
    (async () => {
      try {
        const r = await fetch(`/api/table-exports/runs?exportId=${encodeURIComponent(exportId)}&history=1`);
        if (!r.ok || cancelled) return;
        const d = await r.json();
        if (!cancelled) setHistory(Array.isArray(d.runs) ? d.runs : []);
      } catch { /* keep prior list */ }
      finally { if (!cancelled) setHistoryLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [activeTab, exportId]);

  const copyRid = useCallback(() => {
    if (!exportRid) return;
    try { navigator.clipboard?.writeText(exportRid); } catch { /* noop */ }
    setRidCopied(true);
    setTimeout(() => setRidCopied(false), 1500);
  }, [exportRid]);

  const adapterId = `${serviceId}-table-export-adapter`;
  const fmtDate = (d: Date | null) => d
    ? d.toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '—';
  const createdBy = [user?.firstName, user?.lastName].filter(Boolean).join(' ').trim()
    || (user?.fullName ?? '').trim()
    || user?.username
    || 'You';

  const configBody = (
    <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 40px' }}>
          <h2 style={{ fontSize: 20, fontWeight: 600, margin: '0 0 22px', color: 'var(--ws-text)' }}>
            Configuring export of {datasetLabel || 'unknown dataset'}
          </h2>

          {/* Dataset and destination */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Dataset and destination</h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'start', gap: 20 }}>
              {/* Dataset */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className={styles.wizFieldLabel}>Dataset</span>
                {selected ? (
                  <button
                    onClick={() => setPickerOpen(true)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 8, width: 'fit-content', maxWidth: '100%', padding: '7px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text)', fontSize: 13 }}
                  >
                    <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderDatasetIcon(15)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{datasetLabel}</span>
                  </button>
                ) : (
                  <button
                    onClick={() => setPickerOpen(true)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, width: 'fit-content', padding: '7px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text)', fontSize: 13, fontWeight: 500 }}
                  >
                    <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('add', 15, 'currentColor')}</span>
                    Select dataset
                  </button>
                )}
                <span className={styles.wizFieldHint}>Select the dataset you want to export.</span>
              </div>

              {/* Arrow */}
              <span style={{ display: 'inline-flex', marginTop: 28, flexShrink: 0, color: 'var(--ws-text-tertiary)' }}>
                {renderIconByName('arrow-right', 20, 'currentColor')}
              </span>

              {/* Source (destination) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className={styles.wizFieldLabel}>Source</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 0', color: '#2d72d2', fontSize: 13, minWidth: 0 }}>
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('data-cloud', 16, '#8b949e')}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sourceName}</span>
                </span>
                <span className={styles.wizFieldHint}>This will be the destination of your export.</span>
              </div>
            </div>
          </div>

          {/* Export — the artifact's name + location in Project & Files */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Export</h4>

            {/* Name */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className={styles.wizFieldLabel}>Name</label>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <input
                  className={styles.wizFieldInput} value={exportName}
                  onChange={e => setExportName(e.target.value)} placeholder="Enter a name for this export"
                  style={{ paddingRight: 34, ...((nameInvalid || dupError) ? { borderColor: RED } : {}) }}
                />
                <span style={{ position: 'absolute', right: 10, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, pointerEvents: 'none' }}>
                  {dupChecking ? <span className={styles.ofSpinner} />
                    : dupError ? renderIconByName('cross', 16, '#c23030')
                    : (exportName.trim() && exportLocation) ? renderIconByName('tick', 16, '#15B371')
                    : null}
                </span>
              </div>
              <span style={{ fontSize: 12, lineHeight: 1.45, color: (nameInvalid || dupError) ? RED : 'var(--ws-text-tertiary)' }}>
                {dupError || (nameInvalid ? 'Resource names may not be empty' : 'Provide a unique, distinguishable name for this export.')}
              </span>
            </div>

            {/* Location */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 16 }}>
              <label className={styles.wizFieldLabel}>Location</label>
              {exportLocation ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)' }}>
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('folder-open', 18, '#E8A838')}</span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {exportLocation.folderPath.split('/').filter(Boolean).pop() || exportLocation.projectName}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{exportLocation.folderPath}</div>
                  </div>
                  <button onClick={() => setLocationPickerOpen(true)} style={{ flexShrink: 0, border: '1px solid var(--ws-border)', borderRadius: 3, background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 12.5, fontWeight: 500, padding: '5px 12px', fontFamily: 'inherit' }}>Change</button>
                </div>
              ) : (
                <button onClick={() => setLocationPickerOpen(true)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-start', gap: 8, width: '100%', padding: '10px 12px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('folder-open', 15, '#E8A838')}</span>
                  Select location
                </button>
              )}
              <span style={{ fontSize: 12, lineHeight: 1.45, color: 'var(--ws-text-tertiary)' }}>Choose where this export is saved in Project &amp; Files.</span>
            </div>
          </div>

          {/* Export mode */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Export mode</h4>
            <div className={styles.sdvWarnBanner}>
              <WarnIcon />
              <span>Modifying the export mode after an export has already been run at least once may cause data to be overwritten or deleted.</span>
            </div>

            <ModeDiagram />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {visibleModes.map(m => {
                const isSel = mode === m.id;
                return (
                  <button
                    key={m.id} onClick={() => setMode(m.id)}
                    style={{ display: 'flex', alignItems: 'flex-start', gap: 12, textAlign: 'left', padding: '14px 16px', borderRadius: 4, cursor: 'pointer', background: isSel ? 'rgba(45,114,210,0.04)' : 'var(--ws-bg-elevated)', border: `1px solid ${isSel ? '#2d72d2' : 'var(--ws-border)'}` }}
                  >
                    <span style={{ flexShrink: 0, width: 16, height: 16, borderRadius: '50%', marginTop: 1, border: `1.5px solid ${isSel ? '#2d72d2' : '#a7b6c2'}`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {isSel && <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#2d72d2' }} />}
                    </span>
                    <span style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, flex: 1 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>{m.title}</span>
                      <span style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', lineHeight: 1.5 }}>{m.desc}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--ws-text-secondary)', marginTop: 2 }}>
                        <span>Mode: <span style={{ color: 'var(--ws-text)', fontWeight: 500 }}>{READ_MODE_LABEL[m.readMode]}</span></span>
                        <span style={{ color: '#a7b6c2' }}>│</span>
                        <span>Truncation: <span style={{ color: 'var(--ws-text)', fontWeight: 500 }}>{TRUNCATION_LABEL[m.truncation]}</span></span>
                        {m.failIfNotAppend && (
                          <>
                            <span style={{ color: '#a7b6c2' }}>│</span>
                            <span>Special: <span style={{ color: 'var(--ws-text)', fontWeight: 500 }}>Fail if not append</span></span>
                          </>
                        )}
                        {m.recommended && (
                          <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 500, padding: '2px 8px', borderRadius: 3, background: 'rgba(45,114,210,0.1)', color: '#2d72d2' }}>Recommended</span>
                        )}
                      </div>
                    </span>
                  </button>
                );
              })}
            </div>

            {!isDocStore && (
              <button
                onClick={() => setShowMoreModes(v => !v)}
                style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, padding: '10px', marginTop: 10, border: '1px solid var(--ws-border)', borderRadius: 4, background: 'var(--ws-bg-elevated)', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 13, fontWeight: 500 }}
              >
                {renderIconByName('eye-open', 16, 'currentColor')}
                {showMoreModes ? 'Show fewer export modes' : 'Show more export modes'}
              </button>
            )}
          </div>

          {/* Destination configuration (service-specific) */}
          <div className={styles.wizCard}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h4 className={styles.wizCardHeading} style={{ margin: 0 }}>Configuration for {serviceName}</h4>
              <button
                onClick={() => setExploreOpen(true)}
                disabled={!credentialId}
                title={!credentialId ? 'Source connection not available' : undefined}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', cursor: credentialId ? 'pointer' : 'not-allowed', opacity: credentialId ? 1 : 0.5, color: '#2d72d2', fontSize: 13, fontWeight: 500, padding: 0, flexShrink: 0 }}
              >
                {renderIconByName('search', 15, 'currentColor')}
                Explore &amp; autofill
              </button>
            </div>
            <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', margin: '0 0 16px', lineHeight: 1.5 }}>
              These are the {serviceName}-specific settings to specify where you would like the exported data to be written. Your inputs must precisely match the values at the destination you&apos;re writing to.
            </p>
            {isDocStore && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                <label className={styles.wizFieldLabel}>Destination database</label>
                <input className={styles.wizFieldInput} placeholder="my-database-name" value={destDatabase} onChange={e => setDestDatabase(e.target.value)} />
              </div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
              <label className={styles.wizFieldLabel}>Destination schema</label>
              <input className={styles.wizFieldInput} placeholder="my-schema-name" value={destSchema} onChange={e => setDestSchema(e.target.value)} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label className={styles.wizFieldLabel}>Destination table</label>
              <input
                className={styles.wizFieldInput} placeholder="my-table-name" value={destTable}
                onChange={e => setDestTable(e.target.value)}
                style={tableInvalid ? { borderColor: RED } : undefined}
              />
              {tableInvalid && <span style={{ fontSize: 12, color: RED }}>Table name is required to save this export configuration</span>}
            </div>
          </div>

          {/* Configure columns to export */}
          <div className={styles.wizCard}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: configureColumns ? 16 : 0 }}>
              <h4 className={styles.wizCardHeading} style={{ margin: 0 }}>Configure columns to export</h4>
              <Toggle on={configureColumns} onChange={setConfigureColumns} ariaLabel="Configure columns to export" />
            </div>
            {configureColumns && (
              !destReady ? (
                <div className={styles.sdvWarnBanner} style={{ marginBottom: 0 }}>
                  <WarnIcon />
                  <span>A destination schema and table must be selected before column mapping</span>
                </div>
              ) : loadingDestCols ? (
                <div style={{ padding: '16px 0', fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Loading destination columns…</div>
              ) : destColumns.length === 0 ? (
                <div className={styles.sdvWarnBanner} style={{ marginBottom: 0 }}>
                  <WarnIcon />
                  <span>Could not read columns for {destSchema}.{destTable} from the destination.</span>
                </div>
              ) : (
                <div>
                  {/* Header — dataset (left) → destination (right) with counts */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 20px minmax(0,1fr) 24px', gap: 8, alignItems: 'center', marginBottom: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: 12.5, color: 'var(--ws-text)' }}>
                        <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderDatasetIcon(14)}</span>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{datasetLabel || 'Dataset'}</span>
                      </span>
                      <span style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)', flexShrink: 0 }}>{mappings.length} of {datasetColumns.length} dataset columns</span>
                    </div>
                    <div />
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
                      <span style={{ fontSize: 12.5, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{destTable}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--ws-text-tertiary)', flexShrink: 0 }}>{mappings.length} of {destColumns.length} destination columns</span>
                    </div>
                    <div />
                  </div>

                  {/* Mapping rows */}
                  {mappings.map((m, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 20px minmax(0,1fr) 24px', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                      <ExportColumnSelect
                        columns={datasetColumns} value={m.dataset}
                        onChange={v => updateMapping(i, 'dataset', v)}
                        excludeValues={mappings.filter((_, idx) => idx !== i).map(mm => mm.dataset)}
                      />
                      <span style={{ display: 'inline-flex', justifyContent: 'center', color: 'var(--ws-text-tertiary)' }}>{renderIconByName('arrow-right', 16, 'currentColor')}</span>
                      <ExportColumnSelect
                        columns={destColumns} value={m.dest}
                        onChange={v => updateMapping(i, 'dest', v)}
                        excludeValues={mappings.filter((_, idx) => idx !== i).map(mm => mm.dest)}
                      />
                      <button onClick={() => removeMapping(i)} aria-label="Remove mapping" style={{ display: 'flex', justifyContent: 'center', border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-tertiary)' }}>
                        {renderIconByName('cross', 14, 'currentColor')}
                      </button>
                    </div>
                  ))}

                  {/* Footer actions */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12 }}>
                    <button
                      onClick={addMapping} disabled={!canAddMapping}
                      title={!canAddMapping ? 'All available columns are already mapped' : undefined}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', cursor: canAddMapping ? 'pointer' : 'not-allowed', opacity: canAddMapping ? 1 : 0.45, color: '#2d72d2', fontSize: 13, fontWeight: 500, padding: 0 }}
                    >
                      {renderIconByName('add', 15, 'currentColor')}
                      Add new column mapping
                    </button>
                    {mappings.length > 0 && (
                      <button onClick={clearMappings} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#2d72d2', fontSize: 13, fontWeight: 500, padding: 0 }}>Clear all</button>
                    )}
                  </div>
                </div>
              )
            )}
          </div>

          {/* Export batching */}
          <div className={styles.wizCard}>
            <h4 className={styles.wizCardHeading}>Export batching</h4>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
              <Toggle on={enableBatching} onChange={setEnableBatching} ariaLabel="Enable export batching" />
              <span style={{ fontSize: 13, color: 'var(--ws-text)' }}>Enable export batching</span>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ws-text-secondary)', margin: 0, lineHeight: 1.5 }}>
              The export batch size refers to the number of records processed in a single batch when transferring data between the platform and your source. Adjusting the batch size can impact the performance and efficiency of data export operations, allowing for optimized resource usage and reduced execution time.
            </p>
            {enableBatching && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14 }}>
                <label className={styles.wizFieldLabel}>Batch size</label>
                <input
                  type="number" min={1} className={styles.wizFieldInput}
                  value={batchSize} onChange={e => setBatchSize(Math.max(1, Number(e.target.value) || 1))}
                  style={{ maxWidth: 200 }}
                />
              </div>
            )}
          </div>
    </div>
  );

  return (
    <div className={styles.sdvContainer}>
      {phase === 'config' ? (
        <>
          {/* ── SUB-HEADER (slim, sticky) ── */}
          <div style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', alignItems: 'center', gap: 11, padding: '7px 24px', borderBottom: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', flexShrink: 0 }}>
            <button onClick={onBack} aria-label="Back" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 26, height: 26, border: 'none', background: 'transparent', borderRadius: 3, cursor: 'pointer', color: 'var(--ws-text-secondary)' }}>
              {renderIconByName('arrow-left', 16, 'currentColor')}
            </button>
            <div style={{ width: 28, height: 28, borderRadius: 6, background: 'rgba(45,114,210,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              {renderIconByName('cloud-upload', 16, '#2d72d2')}
            </div>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>
                {exportName.trim() || `New ${kindLabel} export`}
              </span>
              <span style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: 1, minWidth: 0 }}>
                · {sourceName}
              </span>
            </div>
            <button className={styles.wizContinueBtn} onClick={handleSave} disabled={!canSave || saving} title={!canSave ? 'Name, location, dataset and destination table are required' : undefined} style={{ padding: '7px 16px', ...((!canSave || saving) ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}>
              {saving ? 'Saving…' : 'Save and continue →'}
            </button>
          </div>
          <div className={styles.sdvContent}>{configBody}</div>
        </>
      ) : (
        <>
          {/* ── DETAIL CHROME: tabs + actions ── */}
          <div style={{ position: 'sticky', top: 0, zIndex: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 24px', borderBottom: '1px solid var(--ws-border)', background: 'var(--ws-bg-elevated)', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
              {(['overview', 'history', 'configuration', 'build'] as DetailTab[]).map(id => (
                <button key={id} onClick={() => setActiveTab(id)} style={{ border: 'none', background: 'transparent', cursor: 'pointer', fontFamily: 'inherit', fontSize: 13.5, padding: '13px 0', color: activeTab === id ? 'var(--ws-text)' : 'var(--ws-text-secondary)', fontWeight: activeTab === id ? 600 : 500, borderBottom: `2px solid ${activeTab === id ? '#2d72d2' : 'transparent'}`, textTransform: 'capitalize' }}>
                  {id}
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <button onClick={onBack} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-secondary)', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
                {renderIconByName('trash', 14, 'currentColor')}
                Move to trash
              </button>
              <button className={styles.wizContinueBtn} onClick={handleRun} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 16px' }}>
                {renderIconByName('play', 13, '#fff')}
                Run
              </button>
            </div>
          </div>

          <div className={styles.sdvContent}>
            {activeTab === 'overview' && (
              <div style={{ maxWidth: 720, width: '100%', margin: '0 auto', padding: '28px 24px' }}>
                {/* Header */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 24 }}>
                  <div style={{ width: 48, height: 48, borderRadius: 8, background: 'rgba(45,114,210,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    {renderIconByName('cloud-upload', 26, '#2d72d2')}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 22, fontWeight: 600, color: 'var(--ws-text)' }}>{exportName.trim() || 'Untitled export'}</div>
                    <div style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>{adapterId}</div>
                  </div>
                </div>

                {/* Properties */}
                <div className={styles.wizCard} style={{ padding: 0 }}>
                  <div style={{ padding: '16px 24px', borderBottom: '1px solid var(--ws-border-light)' }}>
                    <h4 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>Properties</h4>
                  </div>
                  <div style={{ padding: '18px 24px', display: 'grid', gridTemplateColumns: '150px minmax(0,1fr)', rowGap: 18, columnGap: 16, fontSize: 13, alignItems: 'center' }}>
                    <span style={{ color: 'var(--ws-text-secondary)' }}>Exported dataset</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderDatasetIcon(15)}</span>
                      <span style={{ color: '#2d72d2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{datasetLabel || '—'}</span>
                    </span>
                    <span style={{ color: 'var(--ws-text-secondary)' }}>Source</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderIconByName('data-cloud', 15, '#8b949e')}</span>
                      <span style={{ color: '#2d72d2', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sourceName}</span>
                    </span>
                    <span style={{ color: 'var(--ws-text-secondary)' }}>Export RID</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', padding: '5px 10px', border: '1px solid var(--ws-border)', borderRadius: 3, background: 'var(--ws-bg-subtle)', fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: 'var(--ws-text)', maxWidth: 300, minWidth: 0 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{exportRid}</span>
                      </span>
                      <button onClick={copyRid} aria-label="Copy RID" title={ridCopied ? 'Copied' : 'Copy RID'} style={{ display: 'flex', border: 'none', background: 'transparent', cursor: 'pointer', color: ridCopied ? '#2d8659' : 'var(--ws-text-tertiary)', flexShrink: 0 }}>
                        {renderIconByName(ridCopied ? 'small-tick' : 'clipboard', 14, 'currentColor')}
                      </button>
                    </span>
                    <span style={{ color: 'var(--ws-text-secondary)' }}>Last modified</span>
                    <span style={{ color: 'var(--ws-text)' }}>{fmtDate(savedAt)}</span>
                    <span style={{ color: 'var(--ws-text-secondary)' }}>Created by</span>
                    <span style={{ color: 'var(--ws-text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{createdBy} on {fmtDate(savedAt)}</span>
                  </div>
                </div>

                {/* Schedules */}
                <div className={styles.wizCard} style={{ padding: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 24px', borderBottom: '1px solid var(--ws-border-light)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
                      <span style={{ display: 'inline-flex', color: 'var(--ws-text-secondary)' }}>{renderIconByName('calendar', 15, 'currentColor')}</span>
                      Schedules
                    </span>
                    <button onClick={() => {
                      if (!exportFileId) { toast.error('Save the export before scheduling it.'); return; }
                      navigateTo({ type: 'graph', label: 'Schedules', deepState: { scheduleForArtifact: { id: exportFileId, type: 'table_export', name: exportName.trim() || 'export', listOnly: true } } });
                    }} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: 'none', background: 'transparent', cursor: 'pointer', color: '#2d72d2', fontSize: 13, fontWeight: 500, fontFamily: 'inherit' }}>
                      View all schedules
                      {renderIconByName('arrow-top-right', 13, 'currentColor')}
                    </button>
                  </div>
                  <div style={{ padding: '14px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {loadingSchedules && schedules.length === 0 ? (
                      <span style={{ fontSize: 13, color: 'var(--ws-text-tertiary)' }}>Loading schedules…</span>
                    ) : schedules.map((s: any) => {
                      const targets = s.targets || [];
                      const triggers = s.triggers || [];
                      return (
                        <div key={s.id} style={{ border: '1px solid var(--ws-border-light)', borderRadius: 8, overflow: 'hidden' }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 16px' }}>
                            <span style={{ display: 'inline-flex', marginTop: 1, color: 'var(--ws-text-secondary)' }}>{renderIconByName('timeline-events', 16, 'currentColor')}</span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    // Saved canvas → open it. Otherwise reconstruct an ephemeral
                                    // canvas from the schedule's own refs — no saved canvas needed.
                                    navigateTo(s.graph_file_id
                                      ? { type: 'graph', label: s.name || 'Schedule', deepState: { graphFileId: s.graph_file_id, openScheduleId: s.id } }
                                      : { type: 'graph', label: s.name || 'Schedule', deepState: { reconstructSchedule: s } });
                                  }}
                                  title="Open in canvas"
                                  style={{ border: 'none', background: 'transparent', padding: 0, margin: 0, font: 'inherit', fontSize: 14, fontWeight: 600, color: 'var(--ws-text)', cursor: 'pointer', textAlign: 'left' }}
                                  onMouseEnter={e => { e.currentTarget.style.textDecoration = 'underline'; }}
                                  onMouseLeave={e => { e.currentTarget.style.textDecoration = 'none'; }}
                                >{s.name}</button>
                                {s.paused && (
                                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 600, color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-subtle, #eef1f5)', borderRadius: 4, padding: '1px 7px' }}>
                                    <svg width="9" height="9" viewBox="0 0 16 16" fill="currentColor"><rect x="4" y="3" width="3" height="10" rx="1" /><rect x="9" y="3" width="3" height="10" rx="1" /></svg>Paused
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--ws-text-tertiary)', marginTop: 2 }}>
                                Updated by {resolveScheduleUser(s.created_by)} {fmtDate(s.updated_at ? new Date(s.updated_at) : null)} · Created by {resolveScheduleUser(s.created_by)} {fmtDate(s.created_at ? new Date(s.created_at) : null)}
                              </div>
                            </div>
                            <button onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setActionsMenu({ schedule: s, x: r.right, y: r.bottom + 4 }); }} style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: 'var(--ws-text-tertiary)', padding: 2, display: 'inline-flex' }} aria-label="Schedule actions">
                              <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></svg>
                            </button>
                          </div>
                          <div style={{ padding: '0 16px 12px 42px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, color: 'var(--ws-text)' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                              <span style={{ display: 'inline-flex', color: 'var(--ws-text-secondary)' }}>{renderIconByName('build', 14, 'currentColor')}</span>
                              <span style={{ color: 'var(--ws-text-secondary)' }}>Builds {s.build_type === 'connecting' ? 'connecting' : 'only'}</span>
                              {targets.map((t: any) => (
                                <span key={t.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#2d72d2' }}><FileTypeIcon type={t.type} metadata={t.metadata} size={14} />{t.name}</span>
                              ))}
                            </div>
                            {s.trigger_type === 'update' ? (
                              <>
                                <div style={{ color: 'var(--ws-text-secondary)' }}>When <strong style={{ color: 'var(--ws-text)' }}>{s.config?.waitForAll === false ? 'any' : 'all'}</strong> of these conditions are met:</div>
                                {triggers.map((t: any) => (
                                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: 8, flexWrap: 'wrap' }}>
                                    <span style={{ color: 'var(--ws-text-secondary)' }}>When</span>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: '#2d72d2' }}><FileTypeIcon type={t.type} metadata={t.metadata} size={14} />{t.name}</span>
                                    <span style={{ color: 'var(--ws-text-secondary)' }}>has updated</span>
                                  </div>
                                ))}
                              </>
                            ) : s.trigger_type === 'time' ? (
                              <div style={{ color: 'var(--ws-text-secondary)' }}>{describeTime(s.config?.time)}</div>
                            ) : (
                              <div style={{ color: 'var(--ws-text-secondary)' }}>Triggered manually</div>
                            )}
                          </div>
                          <div style={{ borderTop: '1px solid var(--ws-border-light)', padding: '10px 16px', fontSize: 12, color: 'var(--ws-text-tertiary)' }}>
                            {s.latest_run ? `Last run: ${s.latest_run.status}` : 'No runs'}
                          </div>
                        </div>
                      );
                    })}
                    {/* Once a schedule card exists, drop the "Add schedule" button. */}
                    {schedules.length === 0 && (
                      <button onClick={() => {
                        if (!exportFileId) { toast.error('Save the export before scheduling it.'); return; }
                        navigateTo({ type: 'graph', label: 'New schedule', deepState: { scheduleForArtifact: { id: exportFileId, type: 'table_export', name: exportName.trim() || 'export' } } });
                      }} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, border: 'none', background: 'transparent', cursor: 'pointer', color: '#2d72d2', fontSize: 13, fontWeight: 500, fontFamily: 'inherit', padding: 0, alignSelf: 'flex-start' }}>
                        {renderIconByName('plus', 15, 'currentColor')}
                        Add schedule
                      </button>
                    )}
                    {actionsMenu && createPortal(
                      <>
                        <div onMouseDown={() => setActionsMenu(null)} style={{ position: 'fixed', inset: 0, zIndex: 9998 }} />
                        <div style={{ position: 'fixed', top: actionsMenu.y, left: actionsMenu.x, transform: 'translateX(-100%)', minWidth: 180, maxWidth: 240, background: 'var(--card-bg-light, #ffffff)', border: '1px solid var(--border-color-light, rgba(0,0,0,0.08))', borderRadius: 6, boxShadow: '0 0 0 1px rgba(0,0,0,0.04), 0 4px 8px rgba(0,0,0,0.08), 0 12px 24px rgba(0,0,0,0.12)', overflow: 'hidden', backdropFilter: 'blur(12px)', padding: 5, zIndex: 9999 }}>
                          <ScheduleActionItem icon="data-lineage" label="Explore lineage and edit" onClick={() => {
                            const s = actionsMenu.schedule; setActionsMenu(null);
                            navigateTo(s.graph_file_id
                              ? { type: 'graph', label: s.name || 'Schedule', deepState: { graphFileId: s.graph_file_id, openScheduleId: s.id } }
                              : { type: 'graph', label: s.name || 'Schedule', deepState: { reconstructSchedule: s } });
                          }} />
                          <ScheduleActionItem icon="build" label="Run now" onClick={async () => {
                            const s = actionsMenu.schedule; setActionsMenu(null);
                            try {
                              const res = await fetch(`/api/schedules/${s.id}/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
                              if (res.status === 202) { toast.success('Run started'); reloadSchedules(); }
                              else if (res.status === 409) { toast.info('A run is already in progress'); }
                              else { const b = await res.json().catch(() => ({} as any)); toast.error(b?.error === 'schedule_paused' ? 'Schedule is paused — enable it first' : (b?.error || 'Failed to start run')); }
                            } catch { toast.error('Failed to start run'); }
                          }} />
                          <div style={{ height: 1, background: 'var(--border-color-light, #e5e7eb)', margin: '5px 4px' }} />
                          <ScheduleActionItem
                            icon={actionsMenu.schedule.paused ? 'play' : 'pause'}
                            label={actionsMenu.schedule.paused ? 'Enable schedule' : 'Disable schedule'}
                            onClick={async () => {
                              const s = actionsMenu.schedule; setActionsMenu(null);
                              try {
                                const res = await fetch(`/api/schedules/${s.id}/pause`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ paused: !s.paused }) });
                                if (res.ok) { toast.success(s.paused ? 'Schedule enabled' : 'Schedule disabled'); reloadSchedules(); }
                                else { toast.error('Failed to update schedule'); }
                              } catch { toast.error('Failed to update schedule'); }
                            }} />
                          <ScheduleActionItem icon="trash" label="Delete schedule" danger onClick={async () => {
                            const s = actionsMenu.schedule; setActionsMenu(null);
                            try {
                              const res = await fetch(`/api/schedules?id=${encodeURIComponent(s.id)}`, { method: 'DELETE' });
                              if (res.ok) { toast.success('Schedule deleted'); reloadSchedules(); }
                              else { toast.error('Failed to delete schedule'); }
                            } catch { toast.error('Failed to delete schedule'); }
                          }} />
                        </div>
                      </>,
                      document.body
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'history' && (
              <div style={{ maxWidth: 880, width: '100%', margin: '0 auto', padding: '28px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <h3 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 6px', color: 'var(--ws-text)' }}>History</h3>
                  <p style={{ fontSize: 13, color: 'var(--ws-text-secondary)', margin: 0 }}>A record of every successful export build and the transaction it wrote.</p>
                </div>

                {historyLoading && history.length === 0 ? (
                  <div style={{ padding: '40px 20px', textAlign: 'center', color: 'var(--ws-text-tertiary)', fontSize: 13 }}>Loading history…</div>
                ) : history.length === 0 ? (
                  <div className={styles.wizCard} style={{ padding: '48px 24px', textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', marginBottom: 14, color: 'var(--ws-text-quaternary, #b4bcc4)' }}>{renderIconByName('history', 40, 'currentColor')}</div>
                    <h3 style={{ fontSize: 16, fontWeight: 600, margin: '0 0 6px', color: 'var(--ws-text)' }}>No successful builds yet</h3>
                    <p style={{ fontSize: 13, color: 'var(--ws-text-tertiary)', margin: 0 }}>Once an export run completes successfully, it&apos;s recorded here with its transaction details.</p>
                  </div>
                ) : (
                  history.map((run) => (
                    <div key={run.id} className={styles.wizCard} style={{ padding: 0 }}>
                      {/* Header — succeeded + when, rows badge on the right */}
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '13px 20px', borderBottom: '1px solid var(--ws-border-light)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 600, color: 'var(--ws-text)' }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" style={{ flexShrink: 0 }}><circle cx="12" cy="12" r="10" fill="#238551" /><polyline points="8 12 11 15 16 9" fill="none" stroke="#fff" strokeWidth="2" /></svg>
                          Succeeded
                          <span style={{ fontSize: 12.5, fontWeight: 400, color: 'var(--ws-text-tertiary)' }}>· {fmtRunDateTime(run.finished_at || run.created_at)}</span>
                        </span>
                        {typeof run.rows_exported === 'number' && (
                          <span style={{ fontSize: 12, fontWeight: 600, padding: '3px 10px', borderRadius: 20, background: 'rgba(35,133,81,0.12)', color: '#238551', whiteSpace: 'nowrap' }}>
                            {run.rows_exported.toLocaleString()} rows
                          </span>
                        )}
                      </div>

                      {/* Transaction details */}
                      <div style={{ padding: '16px 20px', display: 'grid', gridTemplateColumns: '130px minmax(0, 1fr)', rowGap: 12, columnGap: 16, fontSize: 13, alignItems: 'center' }}>
                        <span style={{ color: 'var(--ws-text-secondary)' }}>Rows exported</span>
                        <span style={{ color: 'var(--ws-text)' }}>{typeof run.rows_exported === 'number' ? run.rows_exported.toLocaleString() : '—'}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Destination</span>
                        <span style={{ color: 'var(--ws-text)', fontFamily: 'var(--font-mono, monospace)', fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{run.destination || '—'}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Mode</span>
                        <span style={{ color: 'var(--ws-text)' }}>{EXPORT_MODE_LABELS[run.export_mode] || run.export_mode || '—'}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Dataset</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--ws-text)', minWidth: 0 }}>
                          <span style={{ display: 'inline-flex', flexShrink: 0 }}>{renderDatasetIcon(14, 'var(--ws-text-secondary)')}</span>
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{run.dataset_name || '—'}</span>
                        </span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Duration</span>
                        <span style={{ color: 'var(--ws-text)' }}>{fmtRunDuration(run.started_at, run.finished_at)}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Started</span>
                        <span style={{ color: 'var(--ws-text)' }}>{fmtRunDateTime(run.started_at)}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Ended</span>
                        <span style={{ color: 'var(--ws-text)' }}>{fmtRunDateTime(run.finished_at)}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Triggered by</span>
                        <span style={{ color: 'var(--ws-text)' }}>{resolveScheduleUser(run.triggered_by)}</span>

                        <span style={{ color: 'var(--ws-text-secondary)' }}>Build ID</span>
                        <span style={{ display: 'inline-flex', minWidth: 0 }}>
                          <span style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: 'var(--ws-text)', padding: '3px 9px', borderRadius: 3, border: '1px solid var(--ws-border)', background: 'var(--ws-bg-subtle)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '100%' }}>{run.id}</span>
                        </span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'configuration' && (
              <>
                {configBody}
                <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '4px 24px 28px' }}>
                  <button
                    className={styles.wizContinueBtn}
                    onClick={handleSave}
                    disabled={!canSave || saving}
                    title={!canSave ? 'A dataset and destination table are required' : undefined}
                    style={{ padding: '7px 16px', ...((!canSave || saving) ? { opacity: 0.5, cursor: 'not-allowed' } : {}) }}
                  >
                    {saving ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </>
            )}

            {activeTab === 'build' && (
              build ? (
                <BuildView
                  build={build}
                  onExplain={async (err) => {
                    const resp = await fetch('/api/table-exports/explain', {
                      method: 'POST', headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ error: err.message, code: err.code, destination: `${destSchema.trim() || 'public'}.${destTable.trim()}` }),
                    });
                    if (!resp.ok) { const e = await resp.json().catch(() => ({})); throw new Error(e?.message || 'Explain failed'); }
                    const d = await resp.json();
                    return d?.explanation || '';
                  }}
                />
              ) : (
                <div className={styles.buildEmpty}>
                  <div className={styles.buildEmptyIcon}>
                    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1">
                      <rect x="3" y="3" width="18" height="18" rx="2" /><line x1="3" y1="9" x2="21" y2="9" /><line x1="9" y1="3" x2="9" y2="21" />
                    </svg>
                  </div>
                  <h3>No builds yet</h3>
                  <p>Run this export to see its build progress here.</p>
                </div>
              )
            )}
          </div>
        </>
      )}

      {pickerOpen && (
        <FileBrowserModal
          userId={userId}
          mode="single"
          title="Select a dataset to export"
          confirmLabel="Select dataset"
          selectableTypes={['dataset']}
          onConfirm={handlePick}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {exploreOpen && (
        <ExploreAutofillModal
          serviceId={serviceId}
          rootLabel={serviceName}
          credentialId={credentialId}
          userId={userId}
          onPick={handlePickTable}
          onClose={() => setExploreOpen(false)}
        />
      )}

      {locationPickerOpen && typeof document !== 'undefined' && createPortal(
        <ProjectLocationPicker
          userId={userId}
          title="Select where to save this export"
          onSelect={(loc) => { setExportLocation(loc); setLocationPickerOpen(false); }}
          onClose={() => setLocationPickerOpen(false)}
        />,
        document.body,
      )}
    </div>
  );
}
