// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/datasets/DatasetTab.tsx — v2.2
// ═══════════════════════════════════════════════════════════════════
// Datasets Studio — CSS Modules version (datasets.module.css)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import {
  Search, Filter, Plus, ChevronRight,
  Table2, Code2, FileJson, Columns3, X, ArrowUpDown,
  ArrowUp, ArrowDown, Eye, EyeOff,
  Copy, Trash2, RefreshCw, Database, ChevronLeft,
  Play, Square,
  Check, Loader2, PanelRightClose, AlertCircle,
  ChevronsUpDown,
} from 'lucide-react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import type { OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderDatasetIcon, DATASET_COLOR } from '@/lib/icons/dataset';
import { useWorkspace } from '@/components/workspace/WorkspaceShell';
import CreateDatasetModal from './CreateDatasetModal';
import ImportDropZone from './ImportDropZone';
import RowContextMenu from './RowContextMenu';
import RowEditPanel from './RowEditPanel';
import ColumnEditPanel from './ColumnEditPanel';
import DatasetContextMenu from './DatasetContextMenu';
import DropConfirmDialog from './DropConfirmDialog';
import OrphanIndicator from '@/components/sources/OrphanIndicator';
import { BacklinksButton } from '@/components/workspace/shared/BacklinksButton';
import s from './datasets.module.css';
import AppTopBar from '@/components/workspace/shared/AppTopBar';

const MonacoEditor_ = dynamic(() => import('@monaco-editor/react'), { ssr: false });

// ============================================================================
// TYPES
// ============================================================================

interface SchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

interface DatasetRecord {
  id: string;
  name: string;
  display_name: string | null;
  service: string;
  status: string | null;
  row_count: number | null;
  column_count: number | null;
  size_bytes: number | null;
  last_sync_at: string | null;
  schema: SchemaColumn[] | null;
  created_at: string | null;
  updated_at: string | null;
  file_id: string;
  project_id: string;
  credential_id: string | null;
  sync_active: boolean;
}

interface DatasetRow {
  row_index: number;
  data: Record<string, any>;
  created_at: string;
}

// ============================================================================
// TYPE CONFIG
// ============================================================================

// ============================================================================
// UTILS
// ============================================================================

function fmtNum(n: number | null | undefined): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(n >= 10_000 ? 0 : 1) + 'k';
  return n.toLocaleString();
}

function fmtBytes(b: number | null | undefined): string {
  if (!b) return '—';
  if (b >= 1_073_741_824) return (b / 1_073_741_824).toFixed(1) + ' GB';
  if (b >= 1_048_576) return (b / 1_048_576).toFixed(1) + ' MB';
  if (b >= 1_024) return (b / 1_024).toFixed(1) + ' KB';
  return b + ' B';
}

function getColumns(ds: DatasetRecord, rows: DatasetRow[]): SchemaColumn[] {
  if (ds.schema && Array.isArray(ds.schema) && ds.schema.length > 0) return ds.schema;
  if (rows.length > 0) return Object.keys(rows[0].data).map(name => ({ name, type: 'string', nullable: true }));
  return [];
}


/** Join class names, filtering falsy */
function cx(...args: (string | false | null | undefined)[]) { return args.filter(Boolean).join(' '); }

// ============================================================================
// SIDEBAR
// ============================================================================

function Sidebar({ datasets, selected, search, loading, onSelect, onSearchChange, onInsertName, onCreateNew, onDeleteDataset, onCloneDataset }: {
  datasets: DatasetRecord[]; selected: string | null; search: string;
  loading: boolean; onSelect: (id: string) => void; onSearchChange: (v: string) => void;
  onInsertName?: (name: string) => void;
  onCreateNew?: () => void;
  onDeleteDataset?: (ds: DatasetRecord) => void;
  onCloneDataset?: (ds: DatasetRecord) => void;
}) {
  const [dsMenu, setDsMenu] = useState<{ x: number; y: number; ds: DatasetRecord } | null>(null);
  const [syncTip, setSyncTip] = useState<{ left: number; top: number } | null>(null);
  const filtered = useMemo(() => {
    if (!search.trim()) return datasets;
    const q = search.toLowerCase();
    return datasets.filter(d => d.name.toLowerCase().includes(q) || (d.display_name || '').toLowerCase().includes(q));
  }, [datasets, search]);

  return (
    <div className={s.sidebar}>
      <div className={s.sidebarHeader}>
        <div className={s.sidebarTitleRow}>
          {renderDatasetIcon(16)}
          <span className={s.sidebarTitle}>Datasets</span>
          <span className={s.sidebarCount}>{datasets.length}</span>
        </div>
        <div className={s.sidebarSearch}>
          <Search size={13} className={s.searchIcon} />
          <input value={search} onChange={e => onSearchChange(e.target.value)} placeholder="Search datasets…" className={s.searchInput} />
          {search && <button onClick={() => onSearchChange('')} className={s.searchClear}><X size={12} /></button>}
        </div>
      </div>
      <div className={s.sidebarList}>
        {loading && datasets.length === 0 ? (
          <div className={s.loading} style={{ padding: '40px 0' }}><Loader2 size={16} className={s.spinner} />Loading…</div>
        ) : datasets.length === 0 ? (
          <div className={s.empty} style={{ padding: '40px 16px' }}>
            <div className={s.emptyIcon}>{renderDatasetIcon(22)}</div>
            <div className={s.emptyTitle}>No datasets yet</div>
            <div className={s.emptyDesc}>Upload a CSV/Excel file or connect a data source to create your first dataset.</div>
          </div>
        ) : (
          filtered.map(ds => (
            <button key={ds.id} onClick={() => onSelect(ds.id)}
              onDoubleClick={() => onInsertName?.(`"${ds.display_name || ds.name}"`)}
              className={cx(s.item, ds.id === selected && s.itemActive)}>
              {renderDatasetIcon(13)}
              <span className={s.itemName}>{ds.display_name || ds.name}</span>
              {ds.sync_active && (
                <span
                  className={s.syncBadge}
                  onMouseEnter={e => { const r = e.currentTarget.getBoundingClientRect(); setSyncTip({ left: r.right + 8, top: r.top + r.height / 2 }); }}
                  onMouseLeave={() => setSyncTip(null)}
                >
                  {renderIconByName('refresh', 10, '#d9822b')}
                </span>
              )}
              <OrphanIndicator
                orphaned={ds.status === 'orphaned'}
                size={11}
                className={s.syncBadge}
                title="Orphaned — source has been removed."
              />
              {ds.status === 'syncing' && <span className={s.liveDot} />}
              <span className={s.itemDots} onClick={e => { e.stopPropagation(); setDsMenu({ x: e.clientX, y: e.clientY, ds }); }}>⋮</span>
            </button>
          ))
        )}
      </div>
      <div className={s.sidebarFooter}><button className={s.newBtn} onClick={() => onCreateNew?.()}><Plus size={13} />New dataset</button></div>

      {syncTip && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', left: syncTip.left, top: syncTip.top, transform: 'translateY(-50%)', width: 220, padding: '7px 14px', borderRadius: 6, background: '#1b1f23', color: '#e6edf3', fontSize: 11.5, fontWeight: 500, lineHeight: 1.5, pointerEvents: 'none', zIndex: 10001, boxShadow: '0 4px 16px rgba(0,0,0,0.3)', whiteSpace: 'normal' }}>
          Synced · Read-only
          <div style={{ position: 'absolute', top: '50%', left: -5, transform: 'translateY(-50%)', width: 0, height: 0, borderTop: '5px solid transparent', borderBottom: '5px solid transparent', borderRight: '5px solid #1b1f23' }} />
        </div>,
        document.body
      )}

      {dsMenu && (
        <DatasetContextMenu
          x={dsMenu.x}
          y={dsMenu.y}
          onCopyName={() => {
            navigator.clipboard.writeText(dsMenu.ds.display_name || dsMenu.ds.name);
          }}
          onCopySchema={() => {
            const schema = dsMenu.ds.schema || [];
            navigator.clipboard.writeText(JSON.stringify(schema, null, 2));
          }}
          onCloneDataset={() => {
            onCloneDataset?.(dsMenu.ds);
          }}
          onExport={(format) => {
            // TODO: implement export per format
          }}
          onDeleteTable={() => {
            onDeleteDataset?.(dsMenu.ds);
          }}
          onClose={() => setDsMenu(null)}
        />
      )}
    </div>
  );
}

// ============================================================================
// DATA GRID
// ============================================================================

type SortDir = 'asc' | 'desc' | null;
type ViewTab = 'data' | 'schema' | 'api';

interface SqlResult { columns: string[]; rows: Record<string, any>[]; time: number; error?: string }

function DataGrid({ dataset, rows, totalRows, page, pageSize, hasMore, loadingRows, columns, onPageChange, onRefresh, onImported, onSelectRow, onEditRow, onEditColumn, onDeleteRow, selectedRow, userId, darkMode, allDatasets, readOnly, insertRef, filterSearch, onFilterChange }: {
  dataset: DatasetRecord; rows: DatasetRow[]; totalRows: number; page: number; pageSize: number;
  hasMore: boolean; loadingRows: boolean; columns: SchemaColumn[];
  onPageChange: (p: number) => void; onRefresh: () => void; onImported: () => void;
  onSelectRow: (row: Record<string, any> | null) => void; onEditRow: (row: Record<string, any>) => void; onEditColumn?: (colName: string) => void; onDeleteRow: (row: Record<string, any>) => void; selectedRow: Record<string, any> | null;
  userId: string; darkMode: boolean; allDatasets: DatasetRecord[]; readOnly: boolean;
  insertRef?: React.MutableRefObject<(text: string) => void>;
  filterSearch: string;
  onFilterChange: (v: string) => void;
}) {
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>(null);
  const gridWrapRef = useRef<HTMLDivElement>(null);
  const [gridHeight, setGridHeight] = useState(400);
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<ViewTab>('data');
  const [showColMenu, setShowColMenu] = useState(false);

  // ── Sync info tooltip ──
  const [syncTip, setSyncTip] = useState(false);
  const syncInfoRef = useRef<HTMLSpanElement>(null);

  // ── Context menu ──
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; row: Record<string, any>; colName: string } | null>(null);

  // ── SQL Console state (always visible) ──
  const [sqlQuery, setSqlQuery] = useState('');
  const [sqlRunning, setSqlRunning] = useState(false);
  const [sqlResult, setSqlResult] = useState<SqlResult | null>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runSqlRef = useRef<() => void>(() => {});

  // ── Resize state ──
  const [editorHeight, setEditorHeight] = useState(120);
  const resizeRef = useRef<{ startY: number; startH: number } | null>(null);
  useEffect(() => {
    const onMove = (e: MouseEvent) => { if (!resizeRef.current) return; setEditorHeight(Math.max(60, Math.min(500, resizeRef.current.startH + (e.clientY - resizeRef.current.startY)))); };
    const onUp = () => { resizeRef.current = null; };
    document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp);
    return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
  }, []);

  // Pre-populate query when dataset changes
  useEffect(() => {
    const name = dataset.display_name || dataset.name;
    setSqlQuery(`SELECT * FROM "${name}" LIMIT 100`);
    setSqlResult(null);
  }, [dataset.id, dataset.display_name, dataset.name]);

  // Switch Monaco theme when darkMode changes
  useEffect(() => { if (monacoRef.current) monacoRef.current.editor.setTheme(darkMode ? 'ds-dark' : 'ds-light'); }, [darkMode]);

  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    // Ctrl+Enter → run query
    editor.addAction({ id: 'run-sql', label: 'Run Query', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => runSqlRef.current() });

    // Define themes (Catppuccin Mocha)
    monaco.editor.defineTheme('ds-dark', { base: 'vs-dark', inherit: true, rules: [
      { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'string', foreground: 'a6e3a1' }, { token: 'number', foreground: 'fab387' },
      { token: 'comment', foreground: '6c7086', fontStyle: 'italic' },
      { token: 'operator.sql', foreground: '89dceb' }, { token: 'predefined.sql', foreground: '89b4fa' },
    ], colors: { 'editor.background': '#1e1e20', 'editor.foreground': '#cdd6f4' } });
    monaco.editor.defineTheme('ds-light', { base: 'vs', inherit: true, rules: [
      { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'string', foreground: '16a34a' }, { token: 'number', foreground: 'ea580c' },
      { token: 'comment', foreground: '9ca3af', fontStyle: 'italic' },
    ], colors: { 'editor.background': '#fafafa', 'editor.foreground': '#1f2937' } });
    monaco.editor.setTheme(darkMode ? 'ds-dark' : 'ds-light');

    // Autocomplete: dataset names + column names
    monaco.languages.registerCompletionItemProvider('pgsql', {
      provideCompletionItems: (model: any, position: any) => {
        const word = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        const suggestions: any[] = [];
        // Dataset names
        for (const d of allDatasets) {
          const name = d.display_name || d.name;
          suggestions.push({
            label: name, kind: monaco.languages.CompletionItemKind.Struct,
            insertText: `"${name}"`, range, detail: `${fmtNum(d.row_count)} rows · ${d.service}`,
            sortText: '0_' + name,
          });
          // Column names for this dataset
          if (d.schema && Array.isArray(d.schema)) {
            for (const col of d.schema) {
              suggestions.push({
                label: col.name, kind: monaco.languages.CompletionItemKind.Field,
                insertText: col.name, range, detail: `${col.type} — ${name}`,
                sortText: '1_' + col.name,
              });
            }
          }
        }
        return { suggestions };
      },
    });

    // Clear any previous error markers
    const model = editor.getModel();
    if (model) monaco.editor.setModelMarkers(model, 'sql-error', []);
    editor.focus();
  }, [darkMode, allDatasets]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Set error markers on the Monaco editor at the relevant line */
  const setErrorMarkers = useCallback((errorMsg: string) => {
    if (!editorRef.current || !monacoRef.current) return;
    const model = editorRef.current.getModel();
    if (!model) return;
    const lineMatch = errorMsg.match(/line (\d+)/i);
    const line = lineMatch ? parseInt(lineMatch[1], 10) : 1;
    monacoRef.current.editor.setModelMarkers(model, 'sql-error', [{
      severity: monacoRef.current.MarkerSeverity.Error,
      message: errorMsg,
      startLineNumber: line, startColumn: 1,
      endLineNumber: line, endColumn: model.getLineMaxColumn(line),
    }]);
  }, []);

  /** Clear error markers */
  const clearErrorMarkers = useCallback(() => {
    if (!editorRef.current || !monacoRef.current) return;
    const model = editorRef.current.getModel();
    if (model) monacoRef.current.editor.setModelMarkers(model, 'sql-error', []);
  }, []);

  /** Insert text at the cursor position in the editor */
  const insertAtCursor = useCallback((text: string) => {
    if (!editorRef.current) return;
    const editor = editorRef.current;
    const sel = editor.getSelection();
    if (sel) editor.executeEdits('insert', [{ range: sel, text, forceMoveMarkers: true }]);
    editor.focus();
  }, []);

  // Expose insertAtCursor to parent via ref
  useEffect(() => { if (insertRef) insertRef.current = insertAtCursor; }, [insertRef, insertAtCursor]);

  const runSql = useCallback(async () => {
    const q = editorRef.current?.getValue()?.trim() || sqlQuery.trim();
    if (!q || sqlRunning) return;
    setSqlRunning(true); setSqlResult(null);
    clearErrorMarkers();
    abortRef.current = new AbortController();
    const t0 = Date.now();
    try {
      const res = await fetch('/api/sql-editor/execute', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, query: q, mode: 'internal' }),
        signal: abortRef.current.signal,
      });
      const data = await res.json();
      const time = Date.now() - t0;
      if (!res.ok || !data.success) {
        const errMsg = data.error || 'Query failed';
        setErrorMarkers(errMsg);
        setSqlResult({ columns: [], rows: [], time, error: errMsg });
      } else {
        const r = data.data || [];
        const cols = r.length > 0 ? Object.keys(r[0]) : [];
        setSqlResult({ columns: cols, rows: r, time });
        setActiveTab('data');
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setErrorMarkers(err.message);
        setSqlResult({ columns: [], rows: [], time: Date.now() - t0, error: err.message });
      }
    } finally { setSqlRunning(false); abortRef.current = null; }
  }, [userId, sqlQuery, sqlRunning, clearErrorMarkers, setErrorMarkers]);

  // Keep ref stable so Monaco action always calls latest runSql
  useEffect(() => { runSqlRef.current = runSql; }, [runSql]);

  const cancelSql = useCallback(() => { abortRef.current?.abort(); setSqlRunning(false); }, []);

  // Merge SQL result rows into display when available
  const effectiveRows = sqlResult && !sqlResult.error && sqlResult.rows.length > 0 ? sqlResult.rows : null;
  const effectiveCols = effectiveRows ? sqlResult!.columns.map(c => ({ name: c, type: 'string', nullable: true })) : columns;

  useEffect(() => { setSortCol(null); setSortDir(null); onFilterChange(''); setHiddenCols(new Set()); setActiveTab('data'); setShowColMenu(false); }, [dataset.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Measure the grid wrapper height with ResizeObserver so we can give the scrollable div an explicit pixel height
  useEffect(() => {
    const el = gridWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(entries => {
      for (const entry of entries) {
        setGridHeight(entry.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const flatRows = useMemo(() => rows.map(r => ({ _row_index: r.row_index, ...r.data } as Record<string, any>)), [rows]);

  const displayRows = useMemo(() => {
    // Filter is now pushed down to the API (`?filter=…`) so it applies to
    // the WHOLE dataset, not just the current page. We only sort here.
    // NOTE: sort is intentionally still client-side and only orders the
    // visible page — JSONB sort with no index would be a footgun on
    // million-row datasets. Treat the header sort as a "tidy this page"
    // affordance, not a global sort.
    let result = effectiveRows ? [...effectiveRows] : [...flatRows];
    if (sortCol && sortDir) {
      result.sort((a, b) => {
        const va = a[sortCol]; const vb = b[sortCol];
        if (va == null) return 1; if (vb == null) return -1;
        if (typeof va === 'number' && typeof vb === 'number') return sortDir === 'asc' ? va - vb : vb - va;
        return sortDir === 'asc' ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
      });
    }
    return result;
  }, [flatRows, effectiveRows, sortCol, sortDir]);

  const activeCols = effectiveCols;
  const visibleCols = activeCols.filter(c => !hiddenCols.has(c.name));
  const totalPages = effectiveRows ? 1 : Math.max(1, Math.ceil(totalRows / pageSize));

  const handleSort = (col: string) => { if (sortCol === col) { if (sortDir === 'asc') setSortDir('desc'); else { setSortCol(null); setSortDir(null); } } else { setSortCol(col); setSortDir('asc'); } };
  const toggleCol = (name: string) => { setHiddenCols(prev => { const n = new Set(prev); if (n.has(name)) n.delete(name); else n.add(name); return n; }); };

  useEffect(() => { if (!showColMenu) return; const h = () => setShowColMenu(false); const t = setTimeout(() => document.addEventListener('click', h), 0); return () => { clearTimeout(t); document.removeEventListener('click', h); }; }, [showColMenu]);

  const renderCell = (val: any, col: SchemaColumn) => {
    if (val == null) return <span className={s.cellNull}>NULL</span>;
    const t = col.type.toLowerCase();
    if (t === 'boolean' || t === 'bool') { const bv = val === true || val === 'true' || val === 't' || val === '1'; return <span className={cx(s.cellBool, bv ? s.cellBoolTrue : s.cellBoolFalse)}>{bv ? <><Check size={12} /> true</> : <><X size={12} /> false</>}</span>; }
    if (t === 'jsonb' || t === 'json') { const str = typeof val === 'string' ? val : JSON.stringify(val); return <span className={s.cellJson}>{str.length > 60 ? str.slice(0, 60) + '…' : str}</span>; }
    if (t.includes('timestamp') || t === 'datetime' || t === 'date') { try { return <span className={s.cellTimestamp}>{new Date(val).toISOString().replace('T', ' ').slice(0, 19)}</span>; } catch { return <span>{String(val)}</span>; } }
    if (t === 'uuid') return <span className={s.cellUuid}>{String(val).slice(0, 8)}…</span>;
    if (['integer','int4','int8','serial','bigint'].includes(t)) return <span className={s.cellNumber}>{Number(val).toLocaleString()}</span>;
    if (t === 'decimal' || t === 'float8') return <span className={s.cellNumber}>{Number(val).toFixed(2)}</span>;
    return <span style={{ fontSize: '12.5px' }}>{String(val)}</span>;
  };

  const resultTabIcons: Record<ViewTab, any> = { data: Table2, schema: Columns3, api: FileJson };

  return (
    <div className={s.main} style={{ display: 'flex', flexDirection: 'column' }}>

      {/* ═══ TOP: SQL Console (always visible) ═══ */}
      <div style={{ display: 'flex', flexDirection: 'column', flexShrink: 0 }}>

        {/* Monaco editor */}
        <div style={{ height: editorHeight, flexShrink: 0 }}>
          <MonacoEditor_
            height="100%"
            language="pgsql"
            theme={darkMode ? 'ds-dark' : 'ds-light'}
            value={sqlQuery}
            onChange={v => setSqlQuery(v || '')}
            onMount={handleEditorMount}
            options={{
              fontSize: 13, lineNumbers: 'on', lineNumbersMinChars: 3,
              minimap: { enabled: false }, scrollBeyondLastLine: false,
              wordWrap: 'on', automaticLayout: true, folding: false,
              tabSize: 2, renderLineHighlight: 'gutter',
              overviewRulerLanes: 0, hideCursorInOverviewRuler: true,
              scrollbar: { vertical: 'auto', horizontal: 'auto', verticalScrollbarSize: 8 },
              padding: { top: 8, bottom: 8 },
            }}
          />
        </div>
        {/* Resize handle */}
        <div
          onMouseDown={e => { resizeRef.current = { startY: e.clientY, startH: editorHeight }; }}
          style={{ height: 4, cursor: 'row-resize', background: 'var(--ws-border-subtle)', flexShrink: 0, transition: 'background 0.1s' }}
          onMouseEnter={e => (e.currentTarget.style.background = '#2D8659')}
          onMouseLeave={e => (e.currentTarget.style.background = 'var(--ws-border-subtle)')}
        />
      </div>

      {/* ═══ BOTTOM: Result tabs + data ═══ */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
        {/* Result tabs toolbar */}
        <div className={s.toolbar}>
          <div className={s.tabs}>
            {(['data', 'schema', 'api'] as ViewTab[]).map(tab => {
              const Icon = resultTabIcons[tab];
              const label = tab === 'data' ? 'Result Table' : tab === 'schema' ? 'Schema' : 'API';
              return <button key={tab} onClick={() => setActiveTab(tab)} className={cx(s.tab, activeTab === tab && s.tabActive)}><Icon size={13} />{label}</button>;
            })}
            {readOnly && (
              <span
                ref={syncInfoRef}
                className={s.syncInfoTab}
                onMouseEnter={() => setSyncTip(true)}
                onMouseLeave={() => setSyncTip(false)}
              >
                {renderIconByName('info-sign', 14, '#2D8659')}
              </span>
            )}
          </div>
          <div className={s.spacer} />
          <div style={{ marginRight: 8, display: 'flex' }}>
            <BacklinksButton resourceId={dataset.file_id || dataset.id} resourceType="dataset" />
          </div>
          {activeTab === 'data' && (
            <>
              <div className={s.filter}>
                <Filter size={12} className={s.filterIcon} />
                <input value={filterSearch} onChange={e => onFilterChange(e.target.value)} placeholder="Filter all rows…" className={s.filterInput} />
              </div>
              <div style={{ position: 'relative' }}>
                <button onClick={e => { e.stopPropagation(); setShowColMenu(!showColMenu); }} className={cx(s.toolbarBtn)}>
                  <Columns3 size={13} />Columns
                  {hiddenCols.size > 0 && <span style={{ fontSize: 10, color: '#2D8659', fontWeight: 600 }}>({activeCols.length - hiddenCols.size})</span>}
                </button>
                {showColMenu && (
                  <div className={s.colMenu} onClick={e => e.stopPropagation()}>
                    {activeCols.map(col => (
                      <button key={col.name} onClick={() => toggleCol(col.name)} className={cx(s.colMenuItem, hiddenCols.has(col.name) && s.colMenuItemHidden)}>
                        {hiddenCols.has(col.name) ? <EyeOff size={12} /> : <Eye size={12} style={{ color: '#2D8659' }} />}{col.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button onClick={onRefresh} className={cx(s.toolbarBtn, s.toolbarBtnIcon)} title="Refresh">
                <RefreshCw size={13} className={loadingRows ? s.spinner : undefined} />
              </button>
              <div className={s.rowBadge}>{effectiveRows ? `${effectiveRows.length} rows` : `${fmtNum(totalRows)} rows`}</div>
            </>
          )}
          {sqlResult && !sqlRunning && !sqlResult.error && (
            <span className={s.sqlMeta}>{sqlResult.time}ms · {sqlResult.rows.length} rows</span>
          )}
          {sqlRunning ? (
            <button onClick={cancelSql} className={s.runBtnCancel}><Square size={10} />Cancel</button>
          ) : (
            <button onClick={runSql} disabled={!sqlQuery.trim()} className={cx(s.runBtn, !sqlQuery.trim() && s.runBtnDisabled)}><Play size={10} />Run</button>
          )}
        </div>

        {/* SQL error — shown in the output area */}
        {sqlResult?.error && activeTab === 'data' && (
          <div className={s.sqlErrorOutput}>
            <div className={s.sqlErrorIcon}><AlertCircle size={20} /></div>
            <div className={s.sqlErrorMsg}>{sqlResult.error}</div>
          </div>
        )}

        {/* Result Table tab */}
        {activeTab === 'data' && !sqlResult?.error && (
          loadingRows && rows.length === 0 && !effectiveRows ? (
            <div className={s.loading}><Loader2 size={18} className={s.spinner} />Loading rows…</div>
          ) : displayRows.length === 0 ? (
            effectiveRows ? (
              <div className={s.emptyOutput}>
                <div className={s.emptyOutputIcon}>{renderDatasetIcon(28)}</div>
                <div className={s.emptyOutputText}>Query returned no results.</div>
              </div>
            ) : readOnly ? (
              <div className={s.emptyOutput}>
                <div className={s.emptyOutputIcon}>{renderIconByName('refresh', 28, '#d9822b')}</div>
                <div className={s.emptyOutputText}>This dataset is synced automatically. Waiting for next sync.</div>
              </div>
            ) : (
              <ImportDropZone
                datasetId={dataset.id}
                datasetName={dataset.display_name || dataset.name}
                projectId={dataset.project_id}
                userId={userId}
                onImported={onImported}
              />
            )
          ) : (
            <>
              {/* Scrollable table — explicit pixel height so overflow:scroll works */}
              <div ref={gridWrapRef} style={{ flex: 1, minHeight: 0, position: 'relative' }}>
              <div style={{ position: 'absolute', inset: 0, overflowX: 'scroll', overflowY: 'auto' }}>
                <table style={{ borderCollapse: 'separate', borderSpacing: 0, minWidth: 'max-content', width: '100%', fontSize: '13px', fontFamily: '"Source Code Pro", "SF Mono", "Fira Code", "JetBrains Mono", Menlo, Consolas, monospace' }}>
                  <thead><tr>
                    <th className={s.thRownum}>#</th>
                    {visibleCols.map(col => (
                      <th key={col.name} onClick={() => handleSort(col.name)} className={s.th}>
                        <div className={s.thInner}>
                          <span className={s.thName}>{col.name}</span>
                          <TypeBadge type={col.type} />
                          <span className={cx(s.thSort, sortCol === col.name && s.thSortActive)}>
                            {sortCol === col.name && sortDir === 'asc' ? <ArrowUp size={11} style={{ color: '#2D8659' }} /> :
                             sortCol === col.name && sortDir === 'desc' ? <ArrowDown size={11} style={{ color: '#2D8659' }} /> :
                             <ArrowUpDown size={11} />}
                          </span>
                          {/* Per-column edit affordance — only on non-synced
                              datasets. Hidden by default; revealed on the
                              header's hover via the s.thEditBtn rule. Click
                              stops propagation so it doesn't trigger sort. */}
                          {!readOnly && onEditColumn && (
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); onEditColumn(col.name); }}
                              className={s.thEditBtn}
                              title={`Edit "${col.name}"`}
                              aria-label={`Edit column ${col.name}`}
                            >
                              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                                <path d="M18.5 2.5a2.121 2.121 0 113 3L12 15l-4 1 1-4 9.5-9.5z" />
                              </svg>
                            </button>
                          )}
                        </div>
                      </th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {displayRows.map((row, idx) => {
                      const isSel = selectedRow === row;
                      return (
                        <tr key={row._row_index ?? idx} onClick={() => onSelectRow(isSel ? null : row)} className={cx(s.tr, isSel ? s.trSelected : idx % 2 !== 0 ? s.trStripe : '')}>
                          <td className={s.tdRownum}>{effectiveRows ? idx + 1 : (row._row_index ?? (page * pageSize + idx)) + 1}</td>
                          {visibleCols.map(col => (
                            <td key={col.name} className={s.td} onContextMenu={e => { e.preventDefault(); setCtxMenu({ x: e.clientX, y: e.clientY, row, colName: col.name }); }}>
                              <span className={s.tdContent}>{renderCell(row[col.name], col)}</span>
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </div>
              <div className={s.pagination}>
                {effectiveRows ? (
                  <span className={s.paginationInfo}>Showing {effectiveRows.length} of {effectiveRows.length} rows · {sqlResult?.time}ms</span>
                ) : (
                  <>
                    <span className={s.paginationInfo}>Page {page + 1} of {totalPages} · {totalRows.toLocaleString()} total rows</span>
                    <div className={s.spacer} />
                    <button onClick={() => onPageChange(page - 1)} disabled={page === 0} className={s.paginationBtn}><ChevronLeft size={14} /></button>
                    <span className={s.paginationPage}>{page + 1} / {totalPages}</span>
                    <button onClick={() => onPageChange(page + 1)} disabled={!hasMore && page >= totalPages - 1} className={s.paginationBtn}><ChevronRight size={14} /></button>
                  </>
                )}
              </div>
            </>
          )
        )}

        {/* Schema tab */}
        {activeTab === 'schema' && (
          activeCols.length === 0 ? (
            readOnly ? (
              <div className={s.emptyOutput}>
                <div className={s.emptyOutputIcon}>{renderIconByName('refresh', 28, '#d9822b')}</div>
                <div className={s.emptyOutputText}>This dataset is synced automatically. Waiting for next sync.</div>
              </div>
            ) : (
              <ImportDropZone
                datasetId={dataset.id}
                datasetName={dataset.display_name || dataset.name}
                projectId={dataset.project_id}
                userId={userId}
                onImported={onImported}
              />
            )
          ) : (
            <div className={s.schema} style={{ flex: 1, overflow: 'auto' }}>
              <div className={s.schemaContainer}>
                <div className={s.schemaTitle}>{dataset.display_name || dataset.name}</div>
                <div className={s.schemaSubtitle}>
                  {activeCols.length} columns · {fmtNum(dataset.row_count)} rows · {fmtBytes(dataset.size_bytes)}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <div className={s.schemaGridHeader}><span>Column</span><span>Type</span><span>Nullable</span><span></span><span></span></div>
                  {activeCols.map(col => (
                    <div key={col.name} className={s.schemaRow}>
                      <span className={s.schemaColName}>{col.name}</span>
                      <TypeBadge type={col.type} />
                      <span className={s.schemaNull}>{col.nullable ? 'YES' : 'NO'}</span>
                      <span />
                      <span />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )
        )}

        {/* API tab */}
        {activeTab === 'api' && (
          <div className={s.codeView} style={{ flex: 1, overflow: 'auto' }}>
            <div className={s.codeLabel}>REST API for <span style={{ fontFamily: '"Source Code Pro", "SF Mono", Menlo, Consolas, monospace', color: '#2D8659' }}>{dataset.display_name || dataset.name}</span></div>
            <div className={cx(s.codeBlock, s.codeBlockCompact)}>
              <div><span className={s.apiGet}>GET </span>/api/datasets?datasetId=<span className={s.sqlIdent}>{dataset.id}</span>&amp;rows=true&amp;pageSize=100</div>
              <div><span className={s.apiGet}>GET </span>/api/datasets?datasetId=<span className={s.sqlIdent}>{dataset.id}</span>&amp;rows=true&amp;afterIndex=99</div>
              <div><span className={s.apiPost}>POST</span> /api/datasets  <span className={s.sqlPunct}>(create new dataset)</span></div>
              <div><span className={s.apiPost}>POST</span> /api/datasets/parse  <span className={s.sqlPunct}>(parse uploaded file)</span></div>
            </div>
          </div>
        )}
      </div>

      {/* Context menu */}
      {ctxMenu && (
        <RowContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          readOnly={readOnly}
          onCopyCell={() => {
            const val = ctxMenu.row[ctxMenu.colName];
            navigator.clipboard.writeText(val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val));
          }}
          onCopyRow={() => {
            navigator.clipboard.writeText(JSON.stringify(ctxMenu.row, null, 2));
          }}
          onEditRow={() => {
            onEditRow(ctxMenu.row);
          }}
          onDeleteRow={() => {
            onDeleteRow(ctxMenu.row);
          }}
          onClose={() => setCtxMenu(null)}
        />
      )}

      {/* Sync info tooltip (portal) */}
      {syncTip && syncInfoRef.current && typeof document !== 'undefined' && createPortal(
        (() => { const r = syncInfoRef.current!.getBoundingClientRect(); return (
          <div style={{ position: 'fixed', left: r.left + r.width / 2, top: r.bottom + 8, transform: 'translateX(-50%)', width: 280, padding: '7px 14px', borderRadius: 6, background: '#1b1f23', color: '#e6edf3', fontSize: 11.5, fontWeight: 500, lineHeight: 1.5, pointerEvents: 'none', zIndex: 10001, boxShadow: '0 4px 16px rgba(0,0,0,0.3)', whiteSpace: 'normal' }}>
            This dataset is read-only because it has an active sync schedule.
            <div style={{ position: 'absolute', top: -5, left: '50%', transform: 'translateX(-50%)', width: 0, height: 0, borderLeft: '5px solid transparent', borderRight: '5px solid transparent', borderBottom: '5px solid #1b1f23' }} />
          </div>
        ); })(),
        document.body
      )}
    </div>
  );
}

// ============================================================================
// ROW INSPECTOR
// ============================================================================

function RowInspector({ row, columns, onClose }: { row: Record<string, any>; columns: SchemaColumn[]; onClose: () => void }) {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const copyValue = (name: string, val: any) => {
    const text = val == null ? 'NULL' : typeof val === 'object' ? JSON.stringify(val, null, 2) : String(val);
    navigator.clipboard?.writeText(text); setCopiedField(name); setTimeout(() => setCopiedField(null), 1500);
  };

  return (
    <div className={s.inspector}>
      <div className={s.inspectorHeader}>
        <PanelRightClose size={15} style={{ color: 'var(--text-color-secondary)' }} />
        <span className={s.inspectorTitle}>Row Inspector</span>
        <button onClick={onClose} className={s.inspectorClose}><X size={14} /></button>
      </div>
      <div className={s.inspectorBody}>
        {columns.map(col => {
          const val = row[col.name];
          const isNull = val == null;
          const isObj = typeof val === 'object' && val !== null;
          const isJson = (col.type === 'jsonb' || col.type === 'json') && !isNull;
          const isMono = isJson || isObj || col.type === 'uuid' || col.type.includes('timestamp');
          const copied = copiedField === col.name;
          let displayVal: string;
          if (isNull) displayVal = 'NULL';
          else if (isObj) displayVal = JSON.stringify(val, null, 2);
          else displayVal = String(val);

          return (
            <div key={col.name} className={s.field}>
              <div className={s.fieldHeader}>
                <span className={s.fieldName}>{col.name}</span>
                <TypeBadge type={col.type} />
                <button onClick={e => { e.stopPropagation(); copyValue(col.name, val); }} className={cx(s.copyBtn, copied && s.copyBtnCopied)}>
                  {copied ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </div>
              <div className={cx(s.fieldValue, isNull && s.fieldValueNull, (isJson || isObj) && s.fieldValueJson, isMono && !isJson && !isObj && s.fieldValueMono)}>
                {displayVal}
              </div>
            </div>
          );
        })}
      </div>
      <div className={s.inspectorFooter}>
        <button className={s.inspectorAction}><Copy size={12} /> Clone row</button>
        <button className={cx(s.inspectorAction, s.inspectorActionDanger)}><Trash2 size={13} /></button>
      </div>
    </div>
  );
}

// ============================================================================
// MAIN EXPORT
// ============================================================================

const PAGE_SIZE = 100;

export default function DatasetTab({ deepState }: { deepState?: Record<string, any> }) {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const userId = user?.id || '';
  const { trackRecent } = useWorkspace();

  const [datasets, setDatasets] = useState<DatasetRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [rows, setRows] = useState<DatasetRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const [page, setPage] = useState(0);
  // Cursor history for keyset pagination — cursors[i] is the afterIndex
  // needed to fetch page i (cursors[0] = null → first page). Forward nav
  // is O(1) regardless of depth, so navigating to page 10K on a 1M-row
  // dataset stays sub-50ms instead of degrading to O(N) offset scans.
  const [cursors, setCursors] = useState<(number | null)[]>([null]);
  // Filter is lifted to the parent so it can be pushed down to the API
  // and apply to the WHOLE dataset, not just the current page (which is
  // the trap with the previous in-grid filter). Debounced before fetch.
  const [filterSearch, setFilterSearch] = useState('');
  const [debouncedFilter, setDebouncedFilter] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedFilter(filterSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [filterSearch]);
  const [selectedRow, setSelectedRow] = useState<Record<string, any> | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [cloneSource, setCloneSource] = useState<DatasetRecord | null>(null);
  const [editingRow, setEditingRow] = useState<Record<string, any> | null>(null);
  // Column-edit overlay state. Stores the column NAME (not the
  // SchemaColumn) so the panel always reads from the live `columns`
  // array — that way a successful save's refetch flushes the latest
  // shape into the panel without staleness.
  const [editingColumnName, setEditingColumnName] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DatasetRecord | null>(null);

  const dataset = datasets.find(d => d.id === selectedId) || null;
  const columns = useMemo(() => dataset ? getColumns(dataset, rows) : [], [dataset, rows]);

  const fetchDatasets = useCallback(async (selectAfter?: string) => {
    if (!userId) return;
    setLoadingList(true);
    try {
      const res = await fetch(`/api/datasets?limit=500`);
      if (res.ok) {
        const json = await res.json();
        const list: DatasetRecord[] = json.datasets || [];
        setDatasets(list);
        // If caller requested a specific selection, honour it
        if (selectAfter && list.some(d => d.id === selectAfter)) {
          setSelectedId(selectAfter);
          return;
        }
        // Deep-link: pre-select dataset from deepState (from Files, Recents, Search)
        const targetId = deepState?.selectedDatasetId;
        const targetFileId = deepState?.fileId;
        if (targetId && list.some(d => d.id === targetId)) {
          setSelectedId(targetId);
        } else if (targetFileId) {
          const match = list.find(d => d.file_id === targetFileId);
          if (match) setSelectedId(match.id);
          else if (list.length > 0 && !selectedId) setSelectedId(list[0].id);
        } else if (list.length > 0 && !selectedId) {
          setSelectedId(list[0].id);
        }
      }
    } catch (err) { console.error('[DatasetTab] fetch datasets error:', err); }
    finally { setLoadingList(false); }
  }, [userId, deepState?.selectedDatasetId, deepState?.fileId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { fetchDatasets(); }, [fetchDatasets]);

  // ── +New auto-create (deepState contract) ──
  // When the user clicked +New → "Dataset" in Project & Files, ProjectDetailView
  // navigates here with deepState.create === 'dataset' plus the destination
  // (locationProjectId/locationFolderId). Auto-open CreateDatasetModal once,
  // seeded with that destination. The one-shot ref keeps it from re-popping on
  // re-render / back-forward / restore.
  const autoCreateDone = useRef(false);
  useEffect(() => {
    if (autoCreateDone.current) return;
    if (deepState?.create === 'dataset') {
      autoCreateDone.current = true;
      setShowCreateModal(true);
    }
  }, [deepState?.create]);

  // ── Cross-tab refetch on dataset rebirth ──
  // SourceDetailView dispatches `node:dataset-rebirth` after a successful
  // sync run that refreshed an orphaned dataset. We refresh the sidebar
  // list so the orphan badge disappears in real-time without requiring
  // a manual reload. The /api/datasets endpoint runs the canonical orphan
  // enricher, so the new state is always coherent.
  useEffect(() => {
    const handler = () => { fetchDatasets(); };
    window.addEventListener('node:dataset-rebirth', handler);
    return () => window.removeEventListener('node:dataset-rebirth', handler);
  }, [fetchDatasets]);

  const fetchRows = useCallback(async () => {
    if (!userId || !selectedId) return;
    setLoadingRows(true);
    try {
      const cursor = cursors[page] ?? null;
      const params = new URLSearchParams({
        userId,
        datasetId: selectedId,
        rows: 'true',
        pageSize: String(PAGE_SIZE),
      });
      if (cursor !== null) params.set('afterIndex', String(cursor));
      if (debouncedFilter) params.set('filter', debouncedFilter);

      const res = await fetch(`/api/datasets?${params.toString()}`);
      if (res.ok) {
        const json = await res.json();
        setRows(json.rows || []);
        setTotalRows(json.totalRows ?? 0);
        setHasMore(json.hasMore ?? false);
        // Append next cursor so forward nav stays O(1).
        if (json.hasMore && typeof json.nextCursor === 'number') {
          setCursors(prev => {
            if (prev[page + 1] === json.nextCursor) return prev;
            const next = prev.slice(0, page + 1);
            next.push(json.nextCursor);
            return next;
          });
        }
      }
    } catch (err) { console.error('[DatasetTab] fetch rows error:', err); }
    finally { setLoadingRows(false); }
  }, [userId, selectedId, page, cursors, debouncedFilter]);

  useEffect(() => { fetchRows(); }, [fetchRows]);

  // Reset paging whenever the filter changes — the previous cursor history
  // is meaningless against a different result set.
  useEffect(() => {
    setPage(0);
    setCursors([null]);
  }, [debouncedFilter]);

  // Auto-refresh: poll for new data every 30s when selected dataset has active sync
  useEffect(() => {
    if (!dataset?.sync_active) return;
    const id = setInterval(() => { fetchRows(); fetchDatasets(dataset.id); }, 30_000);
    return () => clearInterval(id);
  }, [dataset?.sync_active, dataset?.id, fetchRows, fetchDatasets]);

  const handleSelectDataset = useCallback((id: string) => {
    setSelectedId(id); setPage(0); setCursors([null]); setSelectedRow(null); setRows([]);
    const ds = datasets.find(d => d.id === id);
    if (ds) {
      trackRecent({
        key: `dataset:${ds.id}`,
        iconType: 'dataset',
        label: ds.display_name || ds.name,
        path: `Dataset > ${ds.display_name || ds.name}`,
        // A dataset artifact always opens in its integral Project & Files
        // detail view (DataAssetView under 'media-set'), never the Datasets
        // tab — even when opened from here. Mirrors openProjectFile's dataset case.
        nav: { viewType: 'media-set', viewLabel: ds.display_name || ds.name, deepState: { kind: 'dataset', mediaSetFileId: ds.file_id, mediaSetName: ds.display_name || ds.name, datasetId: ds.id, projectId: ds.project_id } },
      });
    }
  }, [datasets, trackRecent]);
  const handlePageChange = useCallback((p: number) => { setPage(Math.max(0, p)); setSelectedRow(null); }, []);

  const handleDeleteRow = useCallback(async (row: Record<string, any>) => {
    if (!dataset || !userId) return;
    const rowIndex = row._row_index;
    if (rowIndex == null) return;
    try {
      const res = await fetch('/api/datasets/rows', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, datasetId: dataset.id, rowIndex }),
      });
      if (res.ok) {
        fetchDatasets(dataset.id);
        fetchRows();
        if (selectedRow === row) setSelectedRow(null);
        if (editingRow === row) setEditingRow(null);
      }
    } catch (err) {
      console.error('[DatasetTab] delete row error:', err);
    }
  }, [dataset, userId, fetchDatasets, fetchRows, selectedRow, editingRow]);

  const insertRef = useRef<(text: string) => void>(() => {});

  return (
    <div className={cx(s.appFrame, darkMode && s.dark)}>
      <AppTopBar icon="th" iconColor="#2D8659" shadedIcon title="Dataset" />
      <div className={s.root}>
      <Sidebar datasets={datasets} selected={selectedId} search={sidebarSearch} loading={loadingList} onSelect={handleSelectDataset} onSearchChange={setSidebarSearch} onInsertName={(t) => insertRef.current(t)} onCreateNew={() => setShowCreateModal(true)} onDeleteDataset={(ds) => setDropTarget(ds)} onCloneDataset={(ds) => { setCloneSource(ds); setShowCreateModal(true); }} />
      {dataset ? (
        <>
          <DataGrid dataset={dataset} rows={rows} totalRows={totalRows} page={page} pageSize={PAGE_SIZE} hasMore={hasMore} loadingRows={loadingRows} columns={columns} onPageChange={handlePageChange} onRefresh={fetchRows} onImported={() => { fetchDatasets(dataset.id); fetchRows(); }} onSelectRow={setSelectedRow} onEditRow={setEditingRow} onEditColumn={setEditingColumnName} onDeleteRow={handleDeleteRow} selectedRow={selectedRow} userId={userId} darkMode={darkMode} allDatasets={datasets} readOnly={dataset.sync_active} insertRef={insertRef} filterSearch={filterSearch} onFilterChange={setFilterSearch} />
          {selectedRow && <RowInspector row={selectedRow} columns={columns} onClose={() => setSelectedRow(null)} />}
        </>
      ) : (
        <div className={s.empty} style={{ flex: 1 }}>
          <div className={s.emptyIcon}>{renderDatasetIcon(24)}</div>
          <div className={s.emptyTitle}>{loadingList ? 'Loading datasets…' : 'Select a dataset'}</div>
          <div className={s.emptyDesc}>{loadingList ? 'Fetching your datasets from the server.' : 'Choose a dataset from the sidebar to browse its data, schema, and API.'}</div>
          {loadingList && <Loader2 size={20} className={s.spinner} style={{ color: '#2D8659', marginTop: 8 }} />}
        </div>
      )}

      {/* Edit row panel (portal — full-height right overlay) */}
      {editingRow && dataset && !dataset.sync_active && typeof document !== 'undefined' && createPortal(
        <div className={s.editOverlay} onClick={e => { if (e.target === e.currentTarget) setEditingRow(null); }}>
          <RowEditPanel
            row={editingRow}
            columns={columns}
            datasetId={dataset.id}
            userId={userId}
            onSaved={() => { setEditingRow(null); fetchRows(); }}
            onClose={() => setEditingRow(null)}
          />
        </div>,
        document.body,
      )}

      {/* Column edit panel — only on editable datasets. The trigger
          in DataGrid header hides on synced datasets, but we belt-
          and-suspenders gate the mount too. Successful save refetches
          the dataset (so columns shape refreshes) AND the rows page
          (so cells render with the new types). */}
      {editingColumnName && dataset && !dataset.sync_active && typeof document !== 'undefined' && (() => {
        const target = columns.find(c => c.name === editingColumnName);
        if (!target) return null;
        return createPortal(
          <div className={s.editOverlay} onClick={e => { if (e.target === e.currentTarget) setEditingColumnName(null); }}>
            <ColumnEditPanel
              column={target}
              allColumns={columns}
              datasetName={dataset.display_name || dataset.name}
              datasetId={dataset.id}
              onSaved={() => {
                setEditingColumnName(null);
                fetchDatasets(dataset.id);
                fetchRows();
              }}
              onClose={() => setEditingColumnName(null)}
            />
          </div>,
          document.body,
        );
      })()}

      {showCreateModal && (
        <CreateDatasetModal
          userId={userId}
          initialName={cloneSource ? `${cloneSource.display_name || cloneSource.name} (1)` : undefined}
          initialProjectId={!cloneSource && deepState?.create === 'dataset' ? deepState?.locationProjectId : undefined}
          initialFolderId={!cloneSource && deepState?.create === 'dataset' ? (deepState?.locationFolderId ?? null) : undefined}
          initialFolderName={!cloneSource && deepState?.create === 'dataset' ? (deepState?.locationFolderName ?? null) : undefined}
          onClose={() => { setShowCreateModal(false); setCloneSource(null); }}
          onCreated={async ({ id }) => {
            // If cloning, copy rows from source to new dataset
            if (cloneSource) {
              try {
                const srcRows = await fetch(`/api/datasets?&datasetId=${cloneSource.id}&rows=true&pageSize=50000`);
                if (srcRows.ok) {
                  const { rows: srcData } = await srcRows.json();
                  if (srcData && srcData.length > 0) {
                    await fetch('/api/datasets/ingest', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        action: 'upsert_rows',
                        userId,
                        datasetId: id,
                        datasetName: `${cloneSource.display_name || cloneSource.name} (1)`,
                        projectId: cloneSource.project_id,
                        service: 'postgres',
                        schema: cloneSource.schema || [],
                        rows: srcData.map((r: any) => r.data),
                      }),
                    });
                  }
                }
              } catch (err) {
                console.error('[DatasetTab] clone rows error:', err);
              }
              setCloneSource(null);
            }
            setShowCreateModal(false);
            fetchDatasets(id);
          }}
        />
      )}

      {dropTarget && (
        <DropConfirmDialog
          datasetName={dropTarget.display_name || dropTarget.name}
          onCancel={() => setDropTarget(null)}
          onConfirm={async () => {
            await fetch('/api/datasets', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, datasetId: dropTarget.id }) });
            if (selectedId === dropTarget.id) setSelectedId(null);
            const id = dropTarget.id;
            setDropTarget(null);
            fetchDatasets();
          }}
        />
      )}
      </div>
    </div>
  );
}
