// components/workspace/tabs/dashboards/builder/DatasetEditorPanel.tsx
/**
 * DatasetEditorPanel — Unified data exploration panel (Databricks-style)
 *
 * KEY BEHAVIOR: When a reference dataset is clicked in the sidebar, the panel
 * opens with a pre-populated SELECT * query that auto-runs, showing the user
 * both the SQL and the results. From there they can iterate on the query.
 * This mirrors Databricks' dataset explorer behavior.
 *
 * Layout (top to bottom):
 *   ┌──────────────────────────────────────────────┐
 *   │  Toolbar: Run, Cancel, time, language toggle, │
 *   │  Templates, Export, Edit                       │
 *   ├──────────────────────────────────────────────┤
 *   │  Monaco editor (SQL or Cypher)               │
 *   │  Resizable — drag handle below               │
 *   ├══════════════════════════════════════════════│ ← resize handle
 *   │  Result Table / Schema / Plan tabs            │
 *   │  "10 fields and 1 measure" info line         │
 *   │  Scrollable data table with row count footer │
 *   └──────────────────────────────────────────────┘
 *
 * Features:
 *   - Auto-SELECT on reference dataset click
 *   - AbortController for cancel in-flight queries
 *   - EXPLAIN/PROFILE support (Cypher) with plan tree viewer
 *   - Export to CSV/JSON
 *   - Cypher template library
 *   - Query parameters ($param syntax)
 *   - Query history (in-session)
 *   - Keyboard shortcuts: Ctrl+Enter = Run, Ctrl+Shift+E = Explain
 *
 * Reuses Catppuccin Mocha themes and Cypher tokenizer from SqlEditorTab.
 */

'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import Editor, { Monaco, OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from '../dashboards.module.css';
import type { DashboardDataset, DatasetColumn, PlanNode, QueryHistoryEntry } from './types';
import { inferRole, uid } from './types';
import PaginationFooter from '@/components/workspace/shared/PaginationFooter';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import { inferType, normalizeDbType } from '@/lib/types/base-types';

// ============================================================================
// PROPS
// ============================================================================

interface Props {
  /** Currently selected dataset (null = empty state) */
  dataset: DashboardDataset | null;
  /** Is this a new dataset being created? */
  isCreating: boolean;
  userId: string;
  /** Callback: save/update the dataset after successful run */
  onSaveDataset: (dataset: DashboardDataset) => void;
  /** Callback: cancel creation (hide editor) */
  onCancelCreate: () => void;
  /** For reference datasets: preview rows fetched externally */
  previewRows?: Record<string, any>[];
  previewColumns?: { name: string; type: string }[];
  previewTotalRows?: number;
  previewLoading?: boolean;
  /**
   * Optional pagination metadata for the preview rows. When supplied, the
   * preview header shows the precise range and an elegant Prev/Next footer is
   * rendered below the table. Owned by the parent (DashboardBuilder) so the
   * fetch state stays in one place.
   */
  previewPagination?: {
    page: number;
    pageSize: number;
    totalRows: number;
    hasMore: boolean;
    loading: boolean;
    onPrev: () => void;
    onNext: () => void;
  };
  /** Auto-run: when true, execute the query on mount (for dataset clicks) */
  autoRun?: boolean;
}

// ============================================================================
// MONACO THEMES (same as SqlEditorTab — Catppuccin Mocha)
// ============================================================================

let themesRegistered = false;
function ensureThemes(monaco: Monaco) {
  if (themesRegistered) return;
  themesRegistered = true;

  monaco.editor.defineTheme('storely-dark', {
    base: 'vs-dark', inherit: true,
    rules: [
      { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'keyword.cypher', foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'string', foreground: 'a6e3a1' },
      { token: 'string.cypher', foreground: 'a6e3a1' },
      { token: 'number', foreground: 'fab387' },
      { token: 'number.cypher', foreground: 'fab387' },
      { token: 'comment', foreground: '6c7086', fontStyle: 'italic' },
      { token: 'comment.cypher', foreground: '6c7086', fontStyle: 'italic' },
      { token: 'variable.cypher', foreground: '89dceb' },
      { token: 'type.cypher', foreground: 'f9e2af', fontStyle: 'bold' },
      { token: 'delimiter.cypher', foreground: '9399b2' },
      { token: 'identifier', foreground: 'cdd6f4' },
    ],
    colors: {
      'editor.background': '#1e1e2e',
      'editor.foreground': '#cdd6f4',
      'editorLineNumber.foreground': '#585b70',
      'editorCursor.foreground': '#f5e0dc',
      'editor.selectionBackground': '#45475a',
      'editor.lineHighlightBackground': '#2a2b3d',
    },
  });

  monaco.editor.defineTheme('storely-light', {
    base: 'vs', inherit: true,
    rules: [
      { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'keyword.cypher', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'string', foreground: '16a34a' },
      { token: 'string.cypher', foreground: '16a34a' },
      { token: 'number', foreground: 'ea580c' },
      { token: 'number.cypher', foreground: 'ea580c' },
      { token: 'comment', foreground: '9ca3af', fontStyle: 'italic' },
      { token: 'comment.cypher', foreground: '9ca3af', fontStyle: 'italic' },
      { token: 'variable.cypher', foreground: '0891b2' },
      { token: 'type.cypher', foreground: 'ca8a04', fontStyle: 'bold' },
    ],
    colors: {
      'editor.background': '#fafafa',
      'editor.foreground': '#1e1e1e',
      'editorLineNumber.foreground': '#9ca3af',
      'editor.selectionBackground': '#dbeafe',
      'editor.lineHighlightBackground': '#f3f4f6',
    },
  });

  // Register Cypher language
  if (!monaco.languages.getLanguages().some((l: { id: string }) => l.id === 'cypher')) {
    monaco.languages.register({ id: 'cypher' });
    monaco.languages.setMonarchTokensProvider('cypher', {
      keywords: [
        'MATCH','OPTIONAL','WHERE','RETURN','WITH','ORDER','BY','SKIP','LIMIT',
        'CREATE','MERGE','DELETE','DETACH','SET','REMOVE','FOREACH','UNWIND',
        'UNION','ALL','CALL','YIELD','AS','AND','OR','NOT','IN','IS','NULL',
        'TRUE','FALSE','CASE','WHEN','THEN','ELSE','END','DISTINCT','COUNT',
        'COLLECT','NODES','RELATIONSHIPS','TYPE','LABELS','PROPERTIES',
        'EXPLAIN','PROFILE',
      ],
      typeKeywords: ['String','Integer','Float','Boolean','Node','Relationship','Path'],
      operators: ['=','<>','<','<=','>','>=','+','-','*','/','%','=~'],
      symbols: /[=><!~?:&|+\-*\/\^%]+/,
      tokenizer: {
        root: [
          [/\/\/.*$/, 'comment.cypher'],
          [/\/\*/, 'comment.cypher', '@comment'],
          [/\$[a-zA-Z_]\w*/, 'variable.cypher'],
          [/:[A-Z][a-zA-Z_]*/, 'type.cypher'],
          [/'[^']*'/, 'string.cypher'],
          [/"[^"]*"/, 'string.cypher'],
          [/\d+(\.\d+)?/, 'number.cypher'],
          [/[a-zA-Z_]\w*/, { cases: { '@keywords': 'keyword.cypher', '@typeKeywords': 'type.cypher', '@default': 'identifier' } }],
          [/[{}()\[\]]/, 'delimiter.cypher'],
          [/@symbols/, 'delimiter.cypher'],
        ],
        comment: [[/[^/*]+/, 'comment.cypher'],[/\*\//, 'comment.cypher', '@pop'],[/[/*]/, 'comment.cypher']],
      },
    } as any);
  }
}

// ============================================================================
// EXPORT HELPERS
// ============================================================================

function exportCSV(columns: string[], rows: Record<string, any>[], filename: string) {
  const header = columns.map(c => `"${c.replace(/"/g, '""')}"`).join(',');
  const lines = rows.map(row =>
    columns.map(c => {
      const v = row[c];
      if (v == null) return '';
      if (typeof v === 'string') return `"${v.replace(/"/g, '""')}"`;
      return String(v);
    }).join(',')
  );
  const csv = [header, ...lines].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${filename}.csv`; a.click();
  URL.revokeObjectURL(url);
}

function exportJSON(rows: Record<string, any>[], filename: string) {
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = `${filename}.json`; a.click();
  URL.revokeObjectURL(url);
}

// ============================================================================
// PLAN TREE RENDERER (for EXPLAIN/PROFILE)
// ============================================================================

function PlanTree({ node, depth = 0 }: { node: PlanNode; depth?: number }) {
  const [collapsed, setCollapsed] = useState(depth > 2);
  const hasChildren = node.children && node.children.length > 0;

  return (
    <div style={{ paddingLeft: depth * 16 }}>
      <div
        onClick={() => hasChildren && setCollapsed(p => !p)}
        style={{
          display: 'flex', alignItems: 'center', gap: 6, padding: '3px 6px',
          fontSize: 12, fontFamily: "'SF Mono', monospace", cursor: hasChildren ? 'pointer' : 'default',
          borderRadius: 3, marginBottom: 1,
        }}
      >
        {hasChildren && (
          <svg width="8" height="8" viewBox="0 0 10 10" fill="var(--ws-text-quaternary)"
            style={{ flexShrink: 0, transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)', transition: 'transform .12s' }}>
            <path d="M3 1l5 4-5 4z" />
          </svg>
        )}
        {!hasChildren && <span style={{ width: 8 }} />}
        <span style={{ fontWeight: 600, color: '#2d72d2' }}>{node.operatorType}</span>
        {node.estRows != null && <span style={{ color: 'var(--ws-text-quaternary)' }}>~{Math.round(node.estRows)} rows</span>}
        {node.rows != null && <span style={{ color: '#238551' }}>{node.rows} rows</span>}
        {node.dbHits != null && <span style={{ color: '#ca8a04' }}>{node.dbHits} hits</span>}
      </div>
      {!collapsed && hasChildren && node.children!.map((child, i) => (
        <PlanTree key={i} node={child} depth={depth + 1} />
      ))}
    </div>
  );
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function DatasetEditorPanel({
  dataset, isCreating, userId,
  onSaveDataset, onCancelCreate,
  previewRows, previewColumns, previewTotalRows, previewLoading,
  previewPagination,
  autoRun,
}: Props) {
  const { darkMode } = useDarkMode();
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);

  // ── Always show editor (unified view — Databricks style) ──
  // For reference datasets, we still show the editor with a SELECT * pre-populated
  const isQueryMode = isCreating || (dataset?.type === 'query') || (dataset?.type === 'reference');

  // ── Editor state ──
  const [name, setName] = useState(dataset?.name || '');
  const [language, setLanguage] = useState<'sql' | 'cypher'>(dataset?.queryLanguage || 'sql');
  const [query, setQuery] = useState(dataset?.query || '');
  const [isRunning, setIsRunning] = useState(false);
  const [resultColumns, setResultColumns] = useState<string[]>([]);
  const [resultRows, setResultRows] = useState<Record<string, any>[]>([]);
  const [resultError, setResultError] = useState<string | null>(null);
  const [resultTime, setResultTime] = useState(0);
  const [resultTab, setResultTab] = useState<'table' | 'schema' | 'plan'>('table');

  // ── EXPLAIN/PROFILE state ──
  const [planData, setPlanData] = useState<PlanNode | null>(null);
  const [planType, setPlanType] = useState<'explain' | 'profile' | null>(null);

  // ── Abort controller ──
  const abortRef = useRef<AbortController | null>(null);

  // ── Query parameters ──
  const [queryParams, setQueryParams] = useState<Record<string, string>>(dataset?.queryParams || {});
  const [showParams, setShowParams] = useState(false);

  // ── Query history (session only) ──
  const [history, setHistory] = useState<QueryHistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  // ── Export dropdown ──
  const [showExport, setShowExport] = useState(false);

  // ── Auto-save: triggers after successful run to persist dataset without manual Save button ──
  const autoSavePending = useRef(false);
  useEffect(() => {
    if (!autoSavePending.current || resultRows.length === 0 || !name.trim()) return;
    autoSavePending.current = false;

    const resultSchema: DatasetColumn[] = resultColumns.map(col => {
      const sample = resultRows.find(r => r[col] != null)?.[col];
      let type = 'text';
      if (typeof sample === 'number') type = Number.isInteger(sample) ? 'bigint' : 'numeric';
      else if (typeof sample === 'boolean') type = 'boolean';
      else if (typeof sample === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sample)) type = 'timestamp';
      return { name: col, type, displayName: col, role: inferRole(type) };
    });

    const saved: DashboardDataset = {
      id: dataset?.id || uid('qds'),
      name: name.trim(),
      type: 'query',
      queryLanguage: language,
      query: query.trim(),
      queryStatus: 'success',
      queryParams: Object.keys(queryParams).length > 0 ? queryParams : undefined,
      sourceId: dataset?.sourceId,
      resultSchema,
      resultRowCount: resultRows.length,
      lastExecutedAt: new Date().toISOString(),
      cachedPreviewRows: resultRows.slice(0, 50),
    };

    onSaveDataset(saved);
  }, [resultRows, resultColumns]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Resize handle (editor ↔ results) ──
  const [editorHeight, setEditorHeight] = useState<number | null>(null);
  const resizing = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizing.current = true;
    const startY = e.clientY;
    const startH = editorHeight || (containerRef.current ? containerRef.current.clientHeight * 0.35 : 200);

    const onMove = (ev: MouseEvent) => {
      if (!resizing.current) return;
      const delta = ev.clientY - startY;
      setEditorHeight(Math.max(80, Math.min(startH + delta, 600)));
    };
    const onUp = () => { resizing.current = false; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [editorHeight]);

  // ── Generate SELECT * for reference datasets ──
  const generateSelectForDataset = useCallback((ds: DashboardDataset) => {
    if (ds.type === 'reference' && ds.name) {
      return `SELECT * FROM "${ds.name}" LIMIT 100`;
    }
    return ds.query || '';
  }, []);

  // ── Sync state when dataset changes ──
  const prevDatasetIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!dataset) {
      if (isCreating) {
        setName('');
        setQuery('');
        setLanguage('sql');
        setResultRows([]);
        setResultColumns([]);
        setResultError(null);
        setPlanData(null);
        setQueryParams({});
      }
      prevDatasetIdRef.current = null;
      return;
    }

    // Only reset when dataset actually changes
    if (dataset.id === prevDatasetIdRef.current) return;
    prevDatasetIdRef.current = dataset.id;

    setName(dataset.name || '');
    setQueryParams(dataset.queryParams || {});
    setPlanData(null);
    setPlanType(null);
    setResultTab('table');
    setResultError(null);

    if (dataset.type === 'query') {
      setLanguage(dataset.queryLanguage || 'sql');
      setQuery(dataset.query || '');
      // Load cached results if available
      if (dataset.cachedPreviewRows?.length) {
        setResultRows(dataset.cachedPreviewRows);
        setResultColumns(Object.keys(dataset.cachedPreviewRows[0] || {}));
      } else {
        setResultRows([]);
        setResultColumns([]);
      }
    } else if (dataset.type === 'reference') {
      // Reference dataset → generate SELECT * and show it
      setLanguage('sql');
      const selectQuery = generateSelectForDataset(dataset);
      setQuery(selectQuery);
      // Use preview rows if available (from DashboardBuilder's fetch)
      if (previewRows && previewRows.length > 0) {
        setResultRows(previewRows);
        setResultColumns(previewColumns?.map(c => c.name) || Object.keys(previewRows[0] || {}).filter(k => k !== '_row_index'));
      } else {
        setResultRows([]);
        setResultColumns([]);
      }
    }
  }, [dataset?.id, isCreating, generateSelectForDataset]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Update preview rows when they arrive from parent (for reference datasets) ──
  useEffect(() => {
    if (dataset?.type === 'reference' && previewRows && previewRows.length > 0 && resultRows.length === 0) {
      setResultRows(previewRows);
      setResultColumns(previewColumns?.map(c => c.name) || Object.keys(previewRows[0] || {}));
    }
  }, [previewRows, previewColumns]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Auto-run on mount when autoRun is true ──
  const autoRanRef = useRef<string | null>(null);
  useEffect(() => {
    if (autoRun && dataset && query.trim() && !isRunning && autoRanRef.current !== dataset.id) {
      autoRanRef.current = dataset.id;
      // Small delay so editor renders first
      const timer = setTimeout(() => handleRun(), 200);
      return () => clearTimeout(timer);
    }
  }, [autoRun, dataset?.id, query]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Monaco mount ──
  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;
    ensureThemes(monaco);
    monaco.editor.setTheme(darkMode ? 'storely-dark' : 'storely-light');

    editor.addAction({
      id: 'run-query', label: 'Run Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      run: () => handleRun(),
    });

    editor.addAction({
      id: 'explain-query', label: 'Explain Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyE],
      run: () => handleExplain(),
    });

    editor.focus();
  }, [darkMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (monacoRef.current) monacoRef.current.editor.setTheme(darkMode ? 'storely-dark' : 'storely-light');
  }, [darkMode]);

  useEffect(() => {
    if (editorRef.current && monacoRef.current) {
      const model = editorRef.current.getModel();
      if (model) monacoRef.current.editor.setModelLanguage(model, language === 'cypher' ? 'cypher' : 'pgsql');
    }
  }, [language]);

  // ── Cancel running query ──
  const handleCancel = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsRunning(false);
  }, []);

  // ── Execute query ──
  const handleRun = useCallback(async () => {
    if (!query.trim() || isRunning) return;
    setIsRunning(true);
    setResultError(null);
    setResultRows([]);
    setResultColumns([]);
    setPlanData(null);
    setPlanType(null);
    setResultTab('table');
    const start = Date.now();

    // Create abort controller
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      if (language === 'cypher') {
        const resp = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            action: 'cypher-query',
            query: query.trim(),
            params: Object.keys(queryParams).length > 0 ? queryParams : undefined,
          }),
          signal: controller.signal,
        });
        const data = await resp.json();
        if (!resp.ok || data.error) { setResultError(data.error || 'Cypher execution failed'); setResultTime(Date.now() - start); return; }

        // Handle EXPLAIN/PROFILE responses
        if (data.type === 'explain' || data.type === 'profile') {
          setPlanData(data.plan);
          setPlanType(data.type);
          setResultTab('plan');
          setResultTime(Date.now() - start);
          return;
        }

        const columns: string[] = data.columns || [];
        const rows: Record<string, any>[] = data.rows || [];
        setResultColumns(columns.length > 0 ? columns : (rows.length > 0 ? Object.keys(rows[0]) : []));
        setResultRows(rows);
        setResultTime(Date.now() - start);
      } else {
        const resp = await fetch('/api/sql-editor/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            query: query.trim(),
            mode: 'internal',
            params: Object.keys(queryParams).length > 0 ? queryParams : undefined,
          }),
          signal: controller.signal,
        });
        const data = await resp.json();
        if (!data.success) { setResultError(data.error || 'Execution failed'); setResultTime(data.executionTimeMs || Date.now() - start); return; }
        const rows = data.data || [];
        setResultColumns(rows.length > 0 ? Object.keys(rows[0]) : []);
        setResultRows(rows);
        setResultTime(data.executionTimeMs || Date.now() - start);
      }

      // Add to history
      const elapsed = Date.now() - start;
      setHistory(prev => [{
        id: uid('qh'),
        query: query.trim(),
        language,
        executedAt: new Date().toISOString(),
        executionTimeMs: elapsed,
        rowCount: resultRows.length,
        status: 'success' as const,
      }, ...prev].slice(0, 50));

      // ── Auto-save: persist dataset immediately on successful run ──
      // This eliminates the need for a manual "Save" button
      autoSavePending.current = true;

    } catch (err: any) {
      if (err.name === 'AbortError') {
        setResultError('Query cancelled');
      } else {
        setResultError(err.message);
      }
      setResultTime(Date.now() - start);

      // Add error to history
      setHistory(prev => [{
        id: uid('qh'),
        query: query.trim(),
        language,
        executedAt: new Date().toISOString(),
        executionTimeMs: Date.now() - start,
        rowCount: 0,
        status: 'error' as const,
        error: err.name === 'AbortError' ? 'Cancelled' : err.message,
      }, ...prev].slice(0, 50));
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  }, [query, language, userId, isRunning, queryParams]);

  // ── EXPLAIN query (Cypher only) ──
  const handleExplain = useCallback(async () => {
    if (!query.trim() || isRunning || language !== 'cypher') return;
    // Prepend EXPLAIN if not already there
    let explainQuery = query.trim();
    const upper = explainQuery.toUpperCase();
    if (!upper.startsWith('EXPLAIN ') && !upper.startsWith('PROFILE ')) {
      explainQuery = 'EXPLAIN ' + explainQuery;
    }
    setQuery(explainQuery);
    // Run will be triggered by the user pressing Run, or we can auto-run
    setTimeout(() => handleRun(), 100);
  }, [query, language, isRunning]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Cleanup abort on unmount ──
  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  // ── Column canonical types ──
  // Resolve each column to a canonical base type from the platform's closed
  // list (lib/types/base-types). Prefers the raw DB type carried in
  // `previewColumns` (reference datasets + backing object-type schemas) and
  // falls back to value inference for query results. Reused by the result
  // table header, the Schema tab, and the schema info line — all sharing the
  // same icon + colour as the Datasets tab via <TypeBadge/>.
  const columnTypeMap = useMemo(() => {
    const map = new Map<string, string>();
    if (previewColumns) {
      for (const c of previewColumns) {
        if (c?.name) map.set(c.name, normalizeDbType(c.type || ''));
      }
    }
    for (const col of resultColumns) {
      if (map.has(col)) continue;
      const samples: any[] = [];
      for (const r of resultRows) {
        if (samples.length >= 20) break;
        const v = r[col];
        if (v != null) samples.push(v);
      }
      map.set(col, inferType(samples));
    }
    return map;
  }, [previewColumns, resultColumns, resultRows]);

  // ── Schema info line ──
  const schemaInfo = useMemo(() => {
    if (!resultColumns.length) return '';
    const measureCount = resultColumns.filter(col => {
      const sample = resultRows.find(r => r[col] != null)?.[col];
      return typeof sample === 'number';
    }).length;
    const fieldCount = resultColumns.length - measureCount;
    return `${fieldCount} field${fieldCount !== 1 ? 's' : ''} and ${measureCount} measure${measureCount !== 1 ? 's' : ''}`;
  }, [resultColumns, resultRows]);

  // ── Export filename ──
  const exportFilename = name.trim() || 'query_results';

  // ════════════════════════════════════════════════════════════════
  // RENDER: Empty state (no dataset selected, no creation)
  // ════════════════════════════════════════════════════════════════

  if (!dataset && !isCreating) {
    return (
      <div className={styles.dataPreview}>
        <div className={styles.dataPreviewEmpty}>
          <svg width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.3">
            <rect x="6" y="8" width="36" height="32" rx="4" /><path d="M6 16h36M16 8v8" /><path d="M20 28h8M24 24v8" strokeWidth="1.5" />
          </svg>
          <div className={styles.dataPreviewEmptyTitle}>No datasets yet</div>
          <div className={styles.dataPreviewEmptyDesc}>Use "+ Create from SQL" or "+ Add data source" to attach data to this dashboard.</div>
        </div>
      </div>
    );
  }

  // ════════════════════════════════════════════════════════════════
  // RENDER: Unified editor — always shows Monaco + results
  // (Databricks-style: clicking a dataset opens the editor)
  // ════════════════════════════════════════════════════════════════

  return (
    <div className={styles.dataPreview} ref={containerRef} style={{ display: 'flex', flexDirection: 'column' }}>

      {/* ── Toolbar ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 6, padding: '5px 10px',
        background: 'var(--ws-bg-elevated)', borderBottom: '1px solid var(--ws-border-subtle)',
        flexShrink: 0, minHeight: 38, flexWrap: 'wrap',
      }}>
        {/* Run / Cancel button */}
        {isRunning ? (
          <button onClick={handleCancel}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '4px 14px', border: 'none', borderRadius: 5,
              background: '#cd4246', color: '#fff', fontSize: 12, fontWeight: 700,
              cursor: 'pointer', fontFamily: 'inherit',
            }}>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="#fff"><rect x="1" y="1" width="8" height="8" rx="1" /></svg>
            Cancel
          </button>
        ) : (
          <button onClick={handleRun} disabled={!query.trim()}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 5,
              padding: '4px 14px', border: 'none', borderRadius: 5,
              background: '#2d72d2', color: '#fff', fontSize: 12, fontWeight: 700,
              cursor: !query.trim() ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit', opacity: !query.trim() ? 0.5 : 1,
            }}>
            <svg width="9" height="9" viewBox="0 0 12 12" fill="#fff"><path d="M2 1l9 5-9 5z" /></svg>
            Run
          </button>
        )}
        <style>{`@keyframes depSpin { to { transform: rotate(360deg); } }`}</style>

        {/* Last run time */}
        {resultTime > 0 && !isRunning && (
          <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary)', fontFamily: "'SF Mono', monospace" }}>{resultTime}ms</span>
        )}

        {/* Row count badge */}
        {resultRows.length > 0 && !isRunning && (
          <span style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary)', background: 'var(--ws-bg-subtle)', padding: '2px 8px', borderRadius: 3, fontWeight: 500 }}>
            {resultRows.length.toLocaleString()} rows
          </span>
        )}

        <div style={{ flex: 1 }} />

        {/* Language toggle */}
        <div style={{
          display: 'flex', alignItems: 'center', background: 'var(--ws-bg-subtle)',
          borderRadius: 5, padding: 2, gap: 1,
        }}>
          {(['sql', 'cypher'] as const).map(lang => (
            <button key={lang} onClick={() => setLanguage(lang)}
              style={{
                padding: '2px 10px', border: 'none', borderRadius: 4,
                background: language === lang ? 'rgba(45,114,210,.12)' : 'transparent',
                color: language === lang ? '#2d72d2' : 'var(--ws-text-tertiary)',
                fontSize: 11, fontWeight: language === lang ? 600 : 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
              {lang === 'sql' ? 'SQL' : 'Cypher'}
            </button>
          ))}
        </div>

        {/* Export dropdown */}
        {resultRows.length > 0 && (
          <div style={{ position: 'relative' }}>
            <button onClick={() => { setShowExport(p => !p); setShowHistory(false); }}
              style={{
                padding: '3px 8px', border: '1px solid var(--ws-border-subtle)', borderRadius: 4,
                background: 'transparent', color: 'var(--ws-text-secondary)', fontSize: 11, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 4,
              }}>
              <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M6 1v7M3 5l3 3 3-3M2 10h8" /></svg>
              Export
            </button>
            {showExport && (
              <div style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 4, zIndex: 100,
                background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
                borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.15)', minWidth: 140, overflow: 'hidden',
              }}>
                <div onClick={() => { exportCSV(resultColumns, resultRows, exportFilename); setShowExport(false); }}
                  style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ws-text)' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-subtle)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                  Export as CSV
                </div>
                <div onClick={() => { exportJSON(resultRows, exportFilename); setShowExport(false); }}
                  style={{ padding: '8px 12px', cursor: 'pointer', fontSize: 12, color: 'var(--ws-text)', borderTop: '1px solid var(--ws-border-subtle)' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-subtle)')}
                  onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                  Export as JSON
                </div>
              </div>
            )}
          </div>
        )}

        {/* History */}
        {history.length > 0 && (
          <div style={{ position: 'relative' }}>
            <button onClick={() => { setShowHistory(p => !p); setShowExport(false); }}
              style={{
                padding: '3px 8px', border: '1px solid var(--ws-border-subtle)', borderRadius: 4,
                background: 'transparent', color: 'var(--ws-text-secondary)', fontSize: 11, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
              History ({history.length})
            </button>
            {showHistory && (
              <div style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 4, zIndex: 100,
                background: 'var(--ws-bg-elevated)', border: '1px solid var(--ws-border)',
                borderRadius: 6, boxShadow: '0 8px 24px rgba(0,0,0,.15)', minWidth: 320, maxHeight: 300, overflow: 'auto',
              }}>
                {history.map(h => (
                  <div key={h.id} onClick={() => { setQuery(h.query); setLanguage(h.language); setShowHistory(false); }}
                    style={{
                      padding: '8px 12px', cursor: 'pointer', borderBottom: '1px solid var(--ws-border-subtle)',
                      fontSize: 11,
                    }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--ws-bg-subtle)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
                      <span style={{ color: h.status === 'error' ? '#cd4246' : '#238551', fontWeight: 600 }}>
                        {h.status === 'error' ? '✗' : '✓'}
                      </span>
                      <span style={{ color: 'var(--ws-text-quaternary)' }}>{new Date(h.executedAt).toLocaleTimeString()}</span>
                      <span style={{ color: 'var(--ws-text-quaternary)' }}>{h.executionTimeMs}ms</span>
                      <span style={{ color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', fontSize: 9, fontWeight: 700 }}>{h.language}</span>
                    </div>
                    <div style={{ fontFamily: "'SF Mono', monospace", fontSize: 10.5, color: 'var(--ws-text-tertiary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {h.query}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Monaco Editor ── */}
      <div style={{ height: editorHeight || '35%', minHeight: 80, flexShrink: 0, overflow: 'hidden' }}>
        <Editor
          height="100%"
          language={language === 'cypher' ? 'cypher' : 'pgsql'}
          theme={darkMode ? 'storely-dark' : 'storely-light'}
          value={query}
          onChange={v => setQuery(v || '')}
          onMount={handleEditorMount}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            lineHeight: 20,
            lineNumbers: 'on',
            lineNumbersMinChars: 3,
            scrollBeyondLastLine: false,
            wordWrap: 'on',
            tabSize: 2,
            automaticLayout: true,
            padding: { top: 8, bottom: 8 },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
            renderLineHighlight: 'line',
            folding: false,
            readOnly: dataset?.type === 'reference' ? false : false, // always editable
          }}
        />
      </div>

      {/* ── Query parameters bar (collapsible) ── */}
      {showParams && (
        <div style={{
          padding: '6px 12px', borderBottom: '1px solid var(--ws-border-subtle)',
          background: 'var(--ws-bg-subtle)', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center',
          flexShrink: 0,
        }}>
          <span style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', fontWeight: 600 }}>Parameters:</span>
          {Object.entries(queryParams).map(([key, val]) => (
            <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
              <span style={{ fontSize: 11, color: '#2d72d2', fontFamily: "'SF Mono', monospace" }}>${key}</span>
              <span style={{ color: 'var(--ws-text-quaternary)' }}>=</span>
              <input
                value={val}
                onChange={e => setQueryParams(prev => ({ ...prev, [key]: e.target.value }))}
                style={{
                  padding: '2px 6px', border: '1px solid var(--ws-border)', borderRadius: 3,
                  background: 'var(--ws-input-bg)', color: 'var(--ws-text)', fontSize: 11,
                  fontFamily: "'SF Mono', monospace", width: 100,
                }}
              />
              <button onClick={() => setQueryParams(prev => { const n = { ...prev }; delete n[key]; return n; })}
                style={{ border: 'none', background: 'none', color: 'var(--ws-text-quaternary)', cursor: 'pointer', fontSize: 14, lineHeight: 1, padding: 0 }}>
                ×
              </button>
            </div>
          ))}
          <button
            onClick={() => {
              const key = `param${Object.keys(queryParams).length + 1}`;
              setQueryParams(prev => ({ ...prev, [key]: '' }));
            }}
            style={{
              padding: '2px 8px', border: '1px dashed var(--ws-border)', borderRadius: 3,
              background: 'transparent', color: 'var(--ws-text-tertiary)', fontSize: 11,
              cursor: 'pointer', fontFamily: 'inherit',
            }}>
            + Add
          </button>
        </div>
      )}

      {/* ── Add parameter / toggle button ── */}
      <div style={{
        display: 'flex', alignItems: 'center', padding: '3px 12px',
        borderBottom: '1px solid var(--ws-border-subtle)', flexShrink: 0, gap: 8,
      }}>
        <button onClick={() => setShowParams(p => !p)}
          style={{
            padding: '2px 8px', border: 'none', background: 'none',
            color: 'var(--ws-text-quaternary)', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
            display: 'flex', alignItems: 'center', gap: 4,
          }}>
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.3"><path d="M6 1v10M1 6h10" /></svg>
          {showParams ? 'Hide parameters' : 'Add parameter'}
          {Object.keys(queryParams).length > 0 && <span style={{ fontSize: 10, color: '#2d72d2', fontWeight: 600 }}>({Object.keys(queryParams).length})</span>}
        </button>
      </div>

      {/* ── Resize handle ── */}
      <div
        onMouseDown={handleResizeStart}
        style={{
          height: 4, background: 'var(--ws-border-strong)', cursor: 'row-resize',
          flexShrink: 0, position: 'relative',
        }}
      >
        <div style={{
          position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
          width: 40, height: 2, borderRadius: 1, background: 'var(--ws-text-quaternary)',
        }} />
      </div>

      {/* ── Results section ── */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 100 }}>

        {/* Results header bar */}
        <div style={{
          display: 'flex', alignItems: 'center', padding: '0 14px', height: 32,
          borderBottom: '1px solid var(--ws-border-subtle)', background: 'var(--ws-bg-elevated)',
          flexShrink: 0, gap: 2,
        }}>
          {(['table', 'schema', ...(planData ? ['plan'] : [])] as const).map(tab => (
            <span key={tab} onClick={() => setResultTab(tab as any)}
              style={{
                fontSize: 12, fontWeight: resultTab === tab ? 600 : 500,
                color: resultTab === tab ? 'var(--ws-text)' : 'var(--ws-text-tertiary)',
                cursor: 'pointer', padding: '4px 10px',
                borderBottom: resultTab === tab ? '2px solid #2d72d2' : '2px solid transparent',
              }}>
              {tab === 'table' ? 'Result Table' : tab === 'schema' ? 'Schema' : 'Plan'}
            </span>
          ))}

          <div style={{ flex: 1 }} />

          {/* Schema info */}
          {schemaInfo && resultTab === 'table' && (
            <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary)' }}>{schemaInfo}</span>
          )}

          {/* Dataset name (editable only when creating from scratch) */}
          {isCreating ? (
            <>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Dataset name…"
                style={{
                  padding: '2px 8px', border: '1px solid var(--ws-border)',
                  borderRadius: 3, background: 'var(--ws-input-bg)',
                  color: 'var(--ws-text)', fontSize: 11.5, fontWeight: 600,
                  fontFamily: 'inherit', width: 140,
                }}
              />
              <button onClick={onCancelCreate}
                style={{
                  padding: '3px 8px', borderRadius: 3,
                  border: '1px solid var(--ws-border)', background: 'transparent',
                  color: 'var(--ws-text-tertiary)', fontSize: 11, fontWeight: 500,
                  cursor: 'pointer', fontFamily: 'inherit',
                }}>
                Cancel
              </button>
            </>
          ) : name && (
            <span style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>{name}</span>
          )}
        </div>

        {/* Results body */}
        <div style={{ flex: 1, overflow: 'auto' }}>
          {resultError ? (
            <div style={{
              padding: '12px 16px', margin: '8px 12px', borderRadius: 6,
              background: 'rgba(205,66,70,0.06)', border: '1px solid rgba(205,66,70,0.15)',
              color: '#cd4246', fontSize: 12, fontFamily: "'SF Mono', monospace",
              whiteSpace: 'pre-wrap', lineHeight: 1.5,
            }}>
              {resultError}
            </div>
          ) : resultTab === 'plan' && planData ? (
            /* Plan tab */
            <div style={{ padding: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <span style={{
                  fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.5px',
                  padding: '2px 8px', borderRadius: 3,
                  background: planType === 'profile' ? 'rgba(35,133,81,0.1)' : 'rgba(45,114,210,0.1)',
                  color: planType === 'profile' ? '#238551' : '#2d72d2',
                }}>
                  {planType}
                </span>
              </div>
              <PlanTree node={planData} />
            </div>
          ) : resultTab === 'schema' && resultColumns.length > 0 ? (
            /* Schema tab — base types come from the shared closed list used
               everywhere else (Datasets tab, Model Manager, Row Editor). */
            <table className={styles.previewTable}>
              <thead>
                <tr>
                  <th className={styles.previewTh}>#</th>
                  <th className={styles.previewTh}>Column</th>
                  <th className={styles.previewTh}>Type</th>
                </tr>
              </thead>
              <tbody>
                {resultColumns.map((col, i) => {
                  const canonical = columnTypeMap.get(col) || 'String';
                  return (
                    <tr key={col} className={styles.previewTr}>
                      <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 40 }}>{i + 1}</td>
                      <td className={styles.previewTd} style={{ fontWeight: 600 }}>{col}</td>
                      <td className={styles.previewTd}>
                        <TypeBadge type={canonical} compact={false} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : resultRows.length > 0 ? (
            /* Result table */
            <table className={styles.previewTable}>
              <thead>
                <tr>
                  <th className={styles.previewTh}>#</th>
                  {resultColumns.map(col => {
                    const canonical = columnTypeMap.get(col) || 'String';
                    return (
                      <th key={col} className={styles.previewTh}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: 6,
                        }}>
                          <TypeBadge type={canonical} />
                          {col}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {resultRows.slice(0, 500).map((row, i) => {
                  // Keyset pagination: prefer the authoritative `_row_index`
                  // attached by the fetcher (stable across page moves, matches
                  // the dataset's source-of-truth ordinal). Fall back to the
                  // offset arithmetic only for rows produced locally by the
                  // SQL/Cypher editor where no index exists.
                  const rowIndex = typeof row._row_index === 'number' ? row._row_index : null;
                  const globalRowNum = rowIndex != null
                    ? rowIndex + 1
                    : previewPagination
                      ? previewPagination.page * previewPagination.pageSize + i + 1
                      : i + 1;
                  return (
                  <tr key={rowIndex ?? i} className={styles.previewTr}>
                    <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 40 }}>{globalRowNum}</td>
                    {resultColumns.map(col => {
                      const val = row[col];
                      const display = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
                      return (
                        <td key={col} className={styles.previewTd} style={{ whiteSpace: 'nowrap', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: "'SF Mono', monospace", fontSize: 12 }}>
                          {display.length > 50 ? display.slice(0, 47) + '…' : display}
                        </td>
                      );
                    })}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          ) : isRunning ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-tertiary)' }}>
              <div style={{ width: 14, height: 14, border: '2px solid rgba(45,114,210,0.2)', borderTopColor: '#2d72d2', borderRadius: '50%', animation: 'depSpin 0.7s linear infinite' }} />
              Executing query…
            </div>
          ) : previewLoading ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-tertiary)' }}>
              <div className={styles.spinner} /> Loading preview…
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 40, gap: 6, color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text-tertiary)' }}>
                {dataset?.type === 'reference' ? 'Click Run to load data' : 'Write a query and click Run'}
              </div>
              <div style={{ fontSize: 12 }}>
                {language === 'sql'
                  ? 'Query your datasets by name, e.g. SELECT * FROM "sales_transactions" LIMIT 50'
                  : 'Query your Twin graph, e.g. MATCH (n) RETURN labels(n), count(n)'}
              </div>
              <div style={{ fontSize: 11, color: 'var(--ws-text-quaternary)', marginTop: 4 }}>
                Ctrl+Enter to run · Ctrl+Shift+E to explain (Cypher)
              </div>
            </div>
          )}
        </div>

        {/* ─── Rows footer ─── */}
        {/*
          Two flavors:
          • Paginated (Camino Z) — when previewPagination is provided by the
            parent (DashboardBuilder), render the shared PaginationFooter so
            this surface matches every other dataset preview in the workspace.
          • Legacy — query results executed locally still use the simple
            "Showing X of Y rows · Tms" line because they're not server-paged.
        */}
        {previewPagination && resultRows.length > 0 ? (
          <PaginationFooter {...previewPagination} />
        ) : resultRows.length > 0 && (
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '5px 14px', fontSize: 11, color: 'var(--ws-text-quaternary)',
            borderTop: '1px solid var(--ws-border-subtle)', flexShrink: 0,
          }}>
            <span>
              Showing {Math.min(resultRows.length, 500)} of {resultRows.length} rows
              {resultTime > 0 && ` · ${resultTime}ms`}
            </span>
            {dataset?.lastExecutedAt && (
              <span>Last run: {new Date(dataset.lastExecutedAt).toLocaleTimeString()}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
