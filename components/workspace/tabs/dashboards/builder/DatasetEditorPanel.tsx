// components/workspace/tabs/dashboards/builder/DatasetEditorPanel.tsx
/**
 * DatasetEditorPanel — The right panel of the Data tab
 *
 * Layout (top to bottom):
 *   ┌──────────────────────────────────────────────┐
 *   │  Toolbar: dataset name, SQL/Cypher toggle,   │
 *   │  Run button, ⌘↵, + Add parameter, ✎ Edit    │
 *   ├──────────────────────────────────────────────┤
 *   │  Monaco editor (SQL or Cypher)               │
 *   │  Resizable — drag handle below               │
 *   ├══════════════════════════════════════════════│ ← resize handle
 *   │  Result Table / Schema tabs                  │
 *   │  "10 fields and 1 measure" info line         │
 *   │  Scrollable data table                       │
 *   └──────────────────────────────────────────────┘
 *
 * When no dataset is selected or no sources attached → shows empty state.
 * When a reference dataset is selected (not query-based) → shows preview
 *   table only (no editor), same as current behavior.
 * When a query dataset is selected or "+ Create from SQL" → shows full
 *   editor + results layout like Databricks.
 *
 * Reuses Catppuccin Mocha themes and Cypher tokenizer from SqlEditorTab.
 */

'use client';

import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import Editor, { Monaco, OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useDarkMode } from '@/context/DarkModeContext';
import styles from '../dashboards.module.css';
import type { DashboardDataset, DatasetColumn } from './types';
import { inferRole, uid } from './types';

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
      { token: '', foreground: 'cdd6f4' },
      { token: 'comment', foreground: '6c7086', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'operator.sql', foreground: '89dceb' },
      { token: 'string', foreground: 'a6e3a1' },
      { token: 'string.sql', foreground: 'a6e3a1' },
      { token: 'number', foreground: 'fab387' },
      { token: 'predefined.sql', foreground: '89b4fa' },
      { token: 'type', foreground: 'f9e2af' },
      { token: 'identifier', foreground: 'cdd6f4' },
      { token: 'delimiter', foreground: '9399b2' },
      { token: 'keyword.cypher', foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'type.cypher', foreground: '89b4fa' },
      { token: 'string.cypher', foreground: 'a6e3a1' },
      { token: 'number.cypher', foreground: 'fab387' },
      { token: 'delimiter.cypher', foreground: '9399b2' },
      { token: 'variable.cypher', foreground: 'f38ba8' },
      { token: 'comment.cypher', foreground: '6c7086', fontStyle: 'italic' },
    ],
    colors: {
      'editor.background': '#1e1e2e',
      'editor.foreground': '#cdd6f4',
      'editorLineNumber.foreground': '#45475a',
      'editorLineNumber.activeForeground': '#a6adc8',
      'editor.selectionBackground': '#45475a80',
      'editor.lineHighlightBackground': '#31324420',
      'editorCursor.foreground': '#f5e0dc',
      'editorSuggestWidget.background': '#181825',
      'editorSuggestWidget.border': '#313244',
      'editorSuggestWidget.selectedBackground': '#31324480',
      'editorSuggestWidget.highlightForeground': '#89b4fa',
    },
  });

  monaco.editor.defineTheme('storely-light', {
    base: 'vs', inherit: true,
    rules: [
      { token: '', foreground: '1c2127' },
      { token: 'comment', foreground: '8a9ba8', fontStyle: 'italic' },
      { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'operator.sql', foreground: '0891b2' },
      { token: 'string', foreground: '059669' },
      { token: 'string.sql', foreground: '059669' },
      { token: 'number', foreground: 'ea580c' },
      { token: 'predefined.sql', foreground: '2563eb' },
      { token: 'keyword.cypher', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'type.cypher', foreground: '2563eb' },
      { token: 'string.cypher', foreground: '059669' },
      { token: 'number.cypher', foreground: 'ea580c' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#1c2127',
      'editorLineNumber.foreground': '#c5cbd3',
      'editor.selectionBackground': '#2d72d230',
      'editor.lineHighlightBackground': '#f5f7fa',
      'editorSuggestWidget.background': '#ffffff',
      'editorSuggestWidget.border': '#e1e5ea',
      'editorSuggestWidget.selectedBackground': '#f0f5ff',
    },
  });

  // Register Cypher language
  const langs = monaco.languages.getLanguages();
  if (!langs.some((l: { id: string }) => l.id === 'cypher')) {
    monaco.languages.register({ id: 'cypher' });
    monaco.languages.setMonarchTokensProvider('cypher', {
      keywords: [
        'MATCH','OPTIONAL','WHERE','RETURN','WITH','ORDER','BY','SKIP','LIMIT',
        'CREATE','MERGE','DELETE','DETACH','SET','REMOVE','FOREACH','UNWIND',
        'UNION','ALL','CALL','YIELD','AS','AND','OR','NOT','IN','IS','NULL',
        'TRUE','FALSE','CASE','WHEN','THEN','ELSE','END','DISTINCT','COUNT',
        'COLLECT','NODES','RELATIONSHIPS','TYPE','LABELS','PROPERTIES',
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
// COMPONENT
// ============================================================================

export default function DatasetEditorPanel({
  dataset, isCreating, userId,
  onSaveDataset, onCancelCreate,
  previewRows, previewColumns, previewTotalRows, previewLoading,
}: Props) {
  const { darkMode } = useDarkMode();
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);

  // ── Determine if we show the editor (query datasets + creating) or just preview (reference datasets) ──
  const isQueryMode = isCreating || (dataset?.type === 'query');

  // ── Editor state ──
  const [name, setName] = useState(dataset?.name || '');
  const [language, setLanguage] = useState<'sql' | 'cypher'>(dataset?.queryLanguage || 'sql');
  const [query, setQuery] = useState(dataset?.query || '');
  const [isRunning, setIsRunning] = useState(false);
  const [resultColumns, setResultColumns] = useState<string[]>([]);
  const [resultRows, setResultRows] = useState<Record<string, any>[]>([]);
  const [resultError, setResultError] = useState<string | null>(null);
  const [resultTime, setResultTime] = useState(0);
  const [resultTab, setResultTab] = useState<'table' | 'schema'>('table');

  // ── Resize handle (editor ↔ results) ──
  const [editorHeight, setEditorHeight] = useState<number | null>(null);
  const resizing = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizing.current = true;
    const startY = e.clientY;
    const startH = editorHeight || (containerRef.current ? containerRef.current.clientHeight * 0.45 : 200);

    const onMove = (ev: MouseEvent) => {
      if (!resizing.current) return;
      const delta = ev.clientY - startY;
      setEditorHeight(Math.max(80, Math.min(startH + delta, 600)));
    };
    const onUp = () => { resizing.current = false; window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, [editorHeight]);

  // ── Sync state when dataset changes ──
  useEffect(() => {
    if (dataset) {
      setName(dataset.name || '');
      setLanguage(dataset.queryLanguage || 'sql');
      setQuery(dataset.query || '');
      // Load cached results if available
      if (dataset.cachedPreviewRows?.length) {
        setResultRows(dataset.cachedPreviewRows);
        setResultColumns(Object.keys(dataset.cachedPreviewRows[0] || {}));
        setResultError(null);
      } else {
        setResultRows([]);
        setResultColumns([]);
      }
    } else if (isCreating) {
      setName('');
      setQuery('');
      setResultRows([]);
      setResultColumns([]);
      setResultError(null);
    }
  }, [dataset?.id, isCreating]);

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

    editor.focus();
  }, [darkMode]);

  useEffect(() => {
    if (monacoRef.current) monacoRef.current.editor.setTheme(darkMode ? 'storely-dark' : 'storely-light');
  }, [darkMode]);

  useEffect(() => {
    if (editorRef.current && monacoRef.current) {
      const model = editorRef.current.getModel();
      if (model) monacoRef.current.editor.setModelLanguage(model, language === 'cypher' ? 'cypher' : 'pgsql');
    }
  }, [language]);

  // ── Execute query ──
  const handleRun = useCallback(async () => {
    if (!query.trim() || isRunning) return;
    setIsRunning(true);
    setResultError(null);
    setResultRows([]);
    setResultColumns([]);
    const start = Date.now();

    try {
      if (language === 'cypher') {
        const resp = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, action: 'query', cypher: query.trim() }),
        });
        const data = await resp.json();
        if (!resp.ok || data.error) { setResultError(data.error || 'Cypher execution failed'); return; }
        const records = data.results || data.records || [];
        const rows = records.map((r: any) => {
          if (r.properties) return r.properties;
          const flat: Record<string, any> = {};
          for (const [k, v] of Object.entries(r)) {
            if (v && typeof v === 'object' && 'properties' in (v as any)) {
              Object.entries((v as any).properties).forEach(([pk, pv]) => { flat[`${k}.${pk}`] = pv; });
            } else { flat[k] = v; }
          }
          return flat;
        });
        setResultColumns(rows.length > 0 ? Object.keys(rows[0]) : []);
        setResultRows(rows);
        setResultTime(Date.now() - start);
      } else {
        const resp = await fetch('/api/sql-editor/execute', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, query: query.trim(), mode: 'internal' }),
        });
        const data = await resp.json();
        if (!data.success) { setResultError(data.error || 'Execution failed'); setResultTime(data.executionTimeMs || Date.now() - start); return; }
        const rows = data.data || [];
        setResultColumns(rows.length > 0 ? Object.keys(rows[0]) : []);
        setResultRows(rows);
        setResultTime(data.executionTimeMs || Date.now() - start);
      }
    } catch (err: any) {
      setResultError(err.message);
      setResultTime(Date.now() - start);
    } finally {
      setIsRunning(false);
    }
  }, [query, language, userId, isRunning]);

  // ── Save dataset (infer schema from results) ──
  const handleSave = useCallback(() => {
    if (!name.trim() || resultRows.length === 0) return;

    const resultSchema: DatasetColumn[] = resultColumns.map(col => {
      const sample = resultRows.find(r => r[col] != null)?.[col];
      let type = 'text';
      if (typeof sample === 'number') type = Number.isInteger(sample) ? 'bigint' : 'numeric';
      else if (typeof sample === 'boolean') type = 'boolean';
      else if (typeof sample === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sample)) type = 'timestamp';
      return { name: col, type, displayName: col, role: inferRole(type) };
    });

    // Count measures vs dimensions for the info line
    const measures = resultSchema.filter(c => c.role === 'measure').length;
    const dimensions = resultSchema.filter(c => c.role !== 'measure').length;

    const saved: DashboardDataset = {
      id: dataset?.id || uid('qds'),
      name: name.trim(),
      type: 'query',
      queryLanguage: language,
      query: query.trim(),
      queryStatus: 'success',
      resultSchema,
      resultRowCount: resultRows.length,
      lastExecutedAt: new Date().toISOString(),
      cachedPreviewRows: resultRows.slice(0, 50),
    };

    onSaveDataset(saved);
  }, [name, language, query, resultColumns, resultRows, dataset, onSaveDataset]);

  const canSave = name.trim().length > 0 && resultRows.length > 0 && !resultError;

  // ── Schema info line ──
  const schemaInfo = useMemo(() => {
    if (!resultColumns.length && !previewColumns?.length) return '';
    const cols = resultColumns.length || previewColumns?.length || 0;
    // Count numeric columns as measures
    const measureCount = (resultRows.length > 0 ? resultColumns : (previewColumns || []).map(c => c.name))
      .filter(col => {
        const sample = (resultRows.length > 0 ? resultRows : previewRows || []).find(r => r[col] != null)?.[col];
        return typeof sample === 'number';
      }).length;
    const fieldCount = cols - measureCount;
    return `This dataset contains ${fieldCount} field${fieldCount !== 1 ? 's' : ''} and ${measureCount} measure${measureCount !== 1 ? 's' : ''}. Results table displaying fields only.`;
  }, [resultColumns, resultRows, previewColumns, previewRows]);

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
  // RENDER: Reference dataset (no editor, just preview table)
  // ════════════════════════════════════════════════════════════════

  if (dataset && dataset.type === 'reference' && !isCreating) {
    const rows = previewRows || [];
    const cols = previewColumns || [];
    const total = previewTotalRows || rows.length;

    return (
      <div className={styles.dataPreview}>
        <div className={styles.dataPreviewTable}>
          {/* Header bar */}
          <div className={styles.dataPreviewToolbar}>
            <span className={styles.dataPreviewName}>{dataset.name}</span>
            <span className={styles.dataPreviewMeta}>
              {total > 0 ? `${total.toLocaleString()} rows` : '—'} · {cols.length} columns
            </span>
            <div className={styles.builderToolbarSpacer} />
            <div className={styles.dataPreviewTabRow}>
              <span className={styles.dataPreviewTabActive}>Result Table</span>
              <span className={styles.dataPreviewTabInactive}>Schema</span>
            </div>
          </div>
          {/* Table */}
          <div className={styles.dataPreviewScroll}>
            {previewLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-tertiary)' }}>
                <div className={styles.spinner} /> Loading preview…
              </div>
            ) : rows.length > 0 ? (
              <table className={styles.previewTable}>
                <thead>
                  <tr>
                    <th className={styles.previewTh}>#</th>
                    {cols.map(col => (
                      <th key={col.name} className={styles.previewTh}>
                        <div>{col.name}</div>
                        <div style={{ fontSize: 9, fontWeight: 500, color: 'var(--ws-text-quaternary)', textTransform: 'uppercase', marginTop: 1 }}>{col.type}</div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, i) => (
                    <tr key={i} className={styles.previewTr}>
                      <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 40 }}>{i + 1}</td>
                      {cols.map(col => {
                        const val = row[col.name] ?? row[col.name.toLowerCase()];
                        const display = val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val);
                        return <td key={col.name} className={styles.previewTd} style={{ whiteSpace: 'nowrap', maxWidth: 300, overflow: 'hidden', textOverflow: 'ellipsis' }}>{display.length > 50 ? display.slice(0, 47) + '…' : display}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className={styles.dataPreviewEmpty}>
                <div className={styles.dataPreviewEmptyTitle}>No preview data</div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ════════════════════════════════════════════════════════════════
  // RENDER: Query dataset — Editor on top, Results below
  //         (Databricks layout)
  // ════════════════════════════════════════════════════════════════

  return (
    <div className={styles.dataPreview} ref={containerRef} style={{ display: 'flex', flexDirection: 'column' }}>

      {/* ── Toolbar ── */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px',
        background: 'var(--ws-bg-elevated)', borderBottom: '1px solid var(--ws-border-subtle)',
        flexShrink: 0, minHeight: 40,
      }}>
        {/* Run button */}
        <button onClick={handleRun} disabled={isRunning || !query.trim()}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '5px 16px', border: 'none', borderRadius: 5,
            background: '#2d72d2', color: '#fff', fontSize: 12, fontWeight: 700,
            cursor: isRunning || !query.trim() ? 'not-allowed' : 'pointer',
            fontFamily: 'inherit', opacity: isRunning || !query.trim() ? 0.5 : 1,
          }}>
          {isRunning ? (
            <><div style={{ width: 12, height: 12, border: '2px solid rgba(255,255,255,0.3)', borderTopColor: '#fff', borderRadius: '50%', animation: 'depSpin 0.7s linear infinite' }} /> Running…</>
          ) : (
            <><svg width="10" height="10" viewBox="0 0 12 12" fill="#fff"><path d="M2 1l9 5-9 5z" /></svg> Run</>
          )}
        </button>
        <style>{`@keyframes depSpin { to { transform: rotate(360deg); } }`}</style>

        {/* Last run time */}
        {resultTime > 0 && !isRunning && (
          <span style={{ fontSize: 11, color: 'var(--ws-text-quaternary)' }}>{resultTime}ms</span>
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
                padding: '3px 12px', border: 'none', borderRadius: 4,
                background: language === lang ? 'rgba(45,114,210,.12)' : 'transparent',
                color: language === lang ? '#2d72d2' : 'var(--ws-text-tertiary)',
                fontSize: 11.5, fontWeight: language === lang ? 600 : 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
              {lang === 'sql' ? 'SQL' : 'Cypher'}
            </button>
          ))}
        </div>

        {/* Edit toggle (for existing query datasets) */}
        {dataset?.type === 'query' && (
          <span style={{ fontSize: 11, color: '#2d72d2', cursor: 'pointer', fontWeight: 500 }}>
            <svg width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="#2d72d2" strokeWidth="1.3" style={{ marginRight: 3, verticalAlign: -1 }}><path d="M8.5 1.5l2 2-7 7H1.5v-2z" /></svg>
            Edit
          </span>
        )}
      </div>

      {/* ── Monaco Editor ── */}
      <div style={{ height: editorHeight || '45%', minHeight: 80, flexShrink: 0, overflow: 'hidden' }}>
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
          }}
        />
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
          flexShrink: 0, gap: 8,
        }}>
          <span onClick={() => setResultTab('table')}
            style={{ fontSize: 12, fontWeight: resultTab === 'table' ? 600 : 500, color: resultTab === 'table' ? 'var(--ws-text)' : 'var(--ws-text-tertiary)', cursor: 'pointer', paddingBottom: 2, borderBottom: resultTab === 'table' ? '2px solid #2d72d2' : '2px solid transparent' }}>
            Result Table
          </span>
          <span onClick={() => setResultTab('schema')}
            style={{ fontSize: 12, fontWeight: resultTab === 'schema' ? 600 : 500, color: resultTab === 'schema' ? 'var(--ws-text)' : 'var(--ws-text-tertiary)', cursor: 'pointer', paddingBottom: 2, borderBottom: resultTab === 'schema' ? '2px solid #2d72d2' : '2px solid transparent' }}>
            Schema
          </span>

          <div style={{ flex: 1 }} />

          {/* Dataset name input (for new datasets) */}
          {isCreating && (
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder="Dataset name…"
              style={{
                padding: '3px 8px', border: '1px solid var(--ws-border)',
                borderRadius: 3, background: 'var(--ws-input-bg)',
                color: 'var(--ws-text)', fontSize: 12, fontWeight: 600,
                fontFamily: 'inherit', width: 160,
              }}
            />
          )}

          {/* Save button */}
          {isQueryMode && (
            <button onClick={handleSave} disabled={!canSave}
              style={{
                padding: '3px 14px', borderRadius: 3,
                border: '1px solid #2d72d2', background: canSave ? '#2d72d2' : 'transparent',
                color: canSave ? '#fff' : 'var(--ws-text-quaternary)',
                fontSize: 11.5, fontWeight: 600, cursor: canSave ? 'pointer' : 'not-allowed',
                fontFamily: 'inherit',
              }}>
              {dataset?.id ? 'Update' : 'Save as dataset'}
            </button>
          )}

          {isCreating && (
            <button onClick={onCancelCreate}
              style={{
                padding: '3px 10px', borderRadius: 3,
                border: '1px solid var(--ws-border)', background: 'transparent',
                color: 'var(--ws-text-tertiary)', fontSize: 11.5, fontWeight: 500,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
              Cancel
            </button>
          )}
        </div>

        {/* Schema info line */}
        {schemaInfo && resultTab === 'table' && (
          <div style={{ padding: '6px 14px', fontSize: 11.5, color: 'var(--ws-text-tertiary)', borderBottom: '1px solid var(--ws-border-subtle)', flexShrink: 0 }}>
            {schemaInfo}
          </div>
        )}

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
          ) : resultTab === 'schema' && resultColumns.length > 0 ? (
            /* Schema tab */
            <table className={styles.previewTable}>
              <thead>
                <tr>
                  <th className={styles.previewTh}>#</th>
                  <th className={styles.previewTh}>Column</th>
                  <th className={styles.previewTh}>Type</th>
                  <th className={styles.previewTh}>Role</th>
                </tr>
              </thead>
              <tbody>
                {resultColumns.map((col, i) => {
                  const sample = resultRows.find(r => r[col] != null)?.[col];
                  let type = 'STRING';
                  if (typeof sample === 'number') type = Number.isInteger(sample) ? 'INTEGER' : 'NUMERIC';
                  else if (typeof sample === 'boolean') type = 'BOOLEAN';
                  else if (typeof sample === 'string' && /^\d{4}-\d{2}-\d{2}/.test(sample)) type = 'DATETIME';
                  const role = inferRole(type);
                  const roleIcon = role === 'measure' ? '📐' : role === 'temporal' ? '📅' : '🏷️';
                  return (
                    <tr key={col} className={styles.previewTr}>
                      <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 40 }}>{i + 1}</td>
                      <td className={styles.previewTd} style={{ fontWeight: 600 }}>{col}</td>
                      <td className={styles.previewTd} style={{ fontFamily: "'SF Mono', monospace", fontSize: 11, textTransform: 'uppercase', color: 'var(--ws-text-tertiary)' }}>{type}</td>
                      <td className={styles.previewTd}><span style={{ fontSize: 11 }}>{roleIcon} {role}</span></td>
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
                    const sample = resultRows.find(r => r[col] != null)?.[col];
                    const isNum = typeof sample === 'number';
                    const roleIcon = isNum ? '📐' : '🏷️';
                    return (
                      <th key={col} className={styles.previewTh}>
                        <span style={{ marginRight: 4, fontSize: 10 }}>{roleIcon}</span>
                        {col}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {resultRows.slice(0, 200).map((row, i) => (
                  <tr key={i} className={styles.previewTr}>
                    <td className={styles.previewTd} style={{ color: 'var(--ws-text-quaternary)', textAlign: 'center', width: 40 }}>{i + 1}</td>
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
                ))}
              </tbody>
            </table>
          ) : !isRunning ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 40, gap: 6, color: 'var(--ws-text-quaternary)', textAlign: 'center' }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ws-text-tertiary)' }}>
                Write a query and click Run
              </div>
              <div style={{ fontSize: 12 }}>
                {language === 'sql'
                  ? 'Query your datasets by name, e.g. SELECT * FROM "sales_transactions" LIMIT 50'
                  : 'Query your Twin graph, e.g. MATCH (n) RETURN labels(n), count(n)'}
              </div>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 48, gap: 10, color: 'var(--ws-text-tertiary)' }}>
              <div className={styles.spinner} /> Executing query…
            </div>
          )}
        </div>

        {/* Rows count footer */}
        {resultRows.length > 0 && (
          <div style={{ padding: '6px 14px', fontSize: 11, color: 'var(--ws-text-quaternary)', borderTop: '1px solid var(--ws-border-subtle)', flexShrink: 0 }}>
            Showing {Math.min(resultRows.length, 200)} of {resultRows.length} rows
          </div>
        )}
      </div>
    </div>
  );
}