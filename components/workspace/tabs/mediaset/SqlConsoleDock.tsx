'use client';

// components/workspace/tabs/mediaset/SqlConsoleDock.tsx
// Bottom-docked SQL console for the dataset view — a persistent collapsible
// bar that expands into a Monaco SQL editor + results pane. Same behavior
// as before this pass (execute/text2sql fetches, error markers,
// autocomplete, draggable split, slide animation) — only the chrome moved
// to Carbon (ContentSwitcher for SQL/AI mode, Button for Run/Generate,
// IconButton for the collapse chevron, a token-styled results table).

import { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useDarkMode } from '@/context/DarkModeContext';
import { Button, ContentSwitcher, Switch, IconButton, Tag } from '@carbon/react';
import { ChevronDown, ChevronUp, Play, MagicWand, DataBase } from '@carbon/icons-react';
import styles from './dataAssetView.module.css';

const MonacoEditor_ = dynamic(() => import('@monaco-editor/react'), { ssr: false });

const RES_ROWNUM_W = 40;
const RES_COL_W = 150;
const DOCK_BODY_H = 320;

interface Column { name: string; type: string }
interface SqlResult { columns: string[]; rows: Record<string, any>[]; time: number; error?: string }

interface SqlConsoleDockProps {
  datasetName: string;
  qualifiedName?: string;
  columns: Column[];
  userId: string;
  open: boolean;
  onToggle: () => void;
}

export default function SqlConsoleDock({ datasetName, qualifiedName, columns, userId, open, onToggle }: SqlConsoleDockProps) {
  const { darkMode } = useDarkMode();
  const [sqlQuery, setSqlQuery] = useState('');
  const [sqlRunning, setSqlRunning] = useState(false);
  const [sqlResult, setSqlResult] = useState<SqlResult | null>(null);
  const [mode, setMode] = useState<'sql' | 'ai'>('sql');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiConfidence, setAiConfidence] = useState<string | null>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runSqlRef = useRef<() => void>(() => {});

  const [editorPct, setEditorPct] = useState(56);
  const [dragging, setDragging] = useState(false);
  const [dividerHover, setDividerHover] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: MouseEvent) => {
      if (!splitRef.current) return;
      const rect = splitRef.current.getBoundingClientRect();
      setEditorPct(Math.max(20, Math.min(80, ((e.clientX - rect.left) / rect.width) * 100)));
    };
    const onUp = () => setDragging(false);
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
    };
  }, [dragging]);

  const [bodyMounted, setBodyMounted] = useState(open);
  const [bodyOpen, setBodyOpen] = useState(open);
  useEffect(() => {
    if (open) {
      setBodyMounted(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setBodyOpen(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setBodyOpen(false);
    const tm = setTimeout(() => setBodyMounted(false), 300);
    return () => clearTimeout(tm);
  }, [open]);

  useEffect(() => {
    setSqlQuery(`SELECT *\nFROM "${qualifiedName || datasetName}"\nLIMIT 100;`);
    setSqlResult(null);
  }, [datasetName, qualifiedName]);

  useEffect(() => { if (monacoRef.current) monacoRef.current.editor.setTheme(darkMode ? 'ds-dark' : 'ds-light'); }, [darkMode]);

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

  const clearErrorMarkers = useCallback(() => {
    if (!editorRef.current || !monacoRef.current) return;
    const model = editorRef.current.getModel();
    if (model) monacoRef.current.editor.setModelMarkers(model, 'sql-error', []);
  }, []);

  const runSql = useCallback(async () => {
    const q = editorRef.current?.getValue()?.trim() || sqlQuery.trim();
    if (!q || sqlRunning) return;
    setSqlRunning(true);
    setSqlResult(null);
    clearErrorMarkers();
    abortRef.current = new AbortController();
    const t0 = Date.now();
    try {
      const res = await fetch('/api/sql-editor/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
        const rows = data.data || [];
        setSqlResult({ columns: rows.length ? Object.keys(rows[0]) : [], rows, time });
      }
    } catch (err: any) {
      if (err.name !== 'AbortError') {
        setErrorMarkers(err.message);
        setSqlResult({ columns: [], rows: [], time: Date.now() - t0, error: err.message });
      }
    } finally {
      setSqlRunning(false);
      abortRef.current = null;
    }
  }, [userId, sqlQuery, sqlRunning, clearErrorMarkers, setErrorMarkers]);

  const handleAiGenerate = useCallback(async () => {
    const q = (editorRef.current?.getValue() || sqlQuery).trim();
    if (!q || aiLoading) return;
    setAiLoading(true);
    setAiExplanation(null);
    setAiConfidence(null);
    try {
      const res = await fetch('/api/sql-editor/text2sql', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, question: q, datasetName, columns }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setSqlResult({ columns: [], rows: [], time: 0, error: data.error || 'AI generation failed' });
        return;
      }
      setSqlQuery(data.sql);
      editorRef.current?.setValue(data.sql);
      setAiExplanation(data.explanation || null);
      setAiConfidence(data.confidence || null);
      setMode('sql');
    } catch (e: any) {
      setSqlResult({ columns: [], rows: [], time: 0, error: e?.message || 'Network error' });
    } finally {
      setAiLoading(false);
    }
  }, [userId, datasetName, columns, sqlQuery, aiLoading]);

  const switchMode = useCallback((next: 'sql' | 'ai') => {
    setMode((cur) => {
      if (cur === next) return cur;
      setAiExplanation(null);
      setAiConfidence(null);
      if (next === 'ai') {
        setSqlQuery('');
        editorRef.current?.setValue('');
        editorRef.current?.focus();
      }
      return next;
    });
  }, []);

  const handleUnifiedRun = useCallback(() => {
    if (mode === 'ai') handleAiGenerate();
    else runSql();
  }, [mode, handleAiGenerate, runSql]);
  useEffect(() => { runSqlRef.current = handleUnifiedRun; }, [handleUnifiedRun]);

  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    editor.addAction({ id: 'run-sql', label: 'Run Query', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], run: () => runSqlRef.current() });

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

    // C1 · `pgsql` → `sql`: el motor es Spark SQL (ANSI) y el resaltado de Postgres
    // pintaba `"col"` como identificador cuando en Spark es un literal. Ver la nota
    // larga en `editor-carbon/CarbonSqlEditor.tsx`.
    const completion = monaco.languages.registerCompletionItemProvider('sql', {
      provideCompletionItems: (model: any, position: any) => {
        const word = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        const suggestions: any[] = [
          { label: qualifiedName || datasetName, kind: monaco.languages.CompletionItemKind.Struct, insertText: `"${qualifiedName || datasetName}"`, range, detail: 'dataset', sortText: '0_' + (qualifiedName || datasetName) },
          ...columns.map((col) => ({ label: col.name, kind: monaco.languages.CompletionItemKind.Field, insertText: col.name, range, detail: `${col.type} — ${datasetName}`, sortText: '1_' + col.name })),
        ];
        return { suggestions };
      },
    });
    editor.onDidDispose(() => { completion.dispose(); editorRef.current = null; });

    const model = editor.getModel();
    if (model) monaco.editor.setModelMarkers(model, 'sql-error', []);
  }, [darkMode, datasetName, qualifiedName, columns]);

  return (
    <div className={styles.sqlDock}>
      <button type="button" onClick={onToggle} className={styles.sqlDockHeader}>
        <DataBase size={15} />
        <span className={styles.sqlDockTitle}>SQL console</span>
        {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
      </button>

      {bodyMounted && (
        <div className={styles.sqlDockBody} style={{ height: bodyOpen ? DOCK_BODY_H : 0, opacity: bodyOpen ? 1 : 0 }}>
          <div ref={splitRef} className={styles.sqlDockSplit} style={{ height: DOCK_BODY_H }}>
            <div className={styles.sqlEditorCol} style={{ flexBasis: `${editorPct}%` }}>
              <div className={styles.sqlEditorToolbar}>
                <ContentSwitcher
                  size="sm"
                  selectedIndex={mode === 'sql' ? 0 : 1}
                  onChange={({ index }) => switchMode(index === 0 ? 'sql' : 'ai')}
                  className={styles.sqlModeSwitcher}
                >
                  <Switch name="sql" text="SQL" />
                  <Switch name="ai" text="AI" />
                </ContentSwitcher>
                <span className={styles.gridHeaderSpacer} />
                {mode === 'ai' ? (
                  <Button kind="tertiary" size="sm" renderIcon={MagicWand} disabled={aiLoading} onClick={handleAiGenerate}>
                    {aiLoading ? 'Generating…' : 'Generate'}
                  </Button>
                ) : (
                  <Button kind="primary" size="sm" renderIcon={Play} disabled={sqlRunning} onClick={runSql}>
                    {sqlRunning ? 'Running…' : 'Run'}
                  </Button>
                )}
              </div>
              {(mode === 'ai' || aiExplanation) && (
                <div className={styles.sqlAiBanner}>
                  <MagicWand size={12} className={styles.sqlAiIcon} />
                  {aiExplanation ? (
                    <>
                      <span className={styles.sqlAiExplanation} title={aiExplanation}>{aiExplanation}</span>
                      {aiConfidence && (
                        <Tag size="sm" type={aiConfidence === 'high' ? 'green' : aiConfidence === 'low' ? 'red' : 'purple'}>
                          {aiConfidence}
                        </Tag>
                      )}
                    </>
                  ) : (
                    <span className={styles.sqlAiPlaceholder}>Describe what you want in plain language, then Generate.</span>
                  )}
                </div>
              )}
              <div className={styles.sqlEditorWrap}>
                <MonacoEditor_
                  height="100%"
                  language={mode === 'ai' ? 'plaintext' : 'sql'}
                  theme={darkMode ? 'ds-dark' : 'ds-light'}
                  value={sqlQuery}
                  onChange={(v) => setSqlQuery(v || '')}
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
            </div>

            <div
              onMouseDown={() => setDragging(true)}
              onMouseEnter={() => setDividerHover(true)}
              onMouseLeave={() => setDividerHover(false)}
              className={styles.sqlDivider}
            >
              <div className={`${styles.sqlDividerBar} ${dividerHover || dragging ? styles.sqlDividerBarActive : ''}`} />
            </div>

            <div className={styles.sqlResultsCol}>
              {!sqlResult ? (
                <div className={styles.sqlResultsEmpty}>
                  <DataBase size={30} className={styles.sqlResultsEmptyIcon} />
                  <div className={styles.sqlResultsEmptyTitle}>Results</div>
                  <div>Run a SQL query to see a preview of the results.</div>
                </div>
              ) : sqlResult.error ? (
                <div className={styles.sqlResultsError}>{sqlResult.error}</div>
              ) : (
                <>
                  <div className={styles.sqlResultsScrollOuter}>
                    <div className={styles.sqlResultsScroll}>
                      {(() => {
                        const isRownum = (c: string) => c === 'row_index';
                        const colW = (c: string) => (isRownum(c) ? RES_ROWNUM_W : RES_COL_W);
                        const tableW = sqlResult.columns.reduce((s, c) => s + colW(c), 0);
                        return (
                          <table className={styles.sqlResultsTable} style={{ width: tableW }}>
                            <colgroup>
                              {sqlResult.columns.map((c) => <col key={c} style={{ width: colW(c) }} />)}
                            </colgroup>
                            <thead>
                              <tr>
                                {sqlResult.columns.map((c) => (
                                  <th key={c} className={isRownum(c) ? styles.sqlResRownumHeader : undefined}>{isRownum(c) ? '' : c}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {sqlResult.rows.map((r, i) => (
                                <tr key={i}>
                                  {sqlResult.columns.map((c) => (
                                    <td key={c} className={isRownum(c) ? styles.sqlResRownumCell : undefined} title={r[c] == null ? '' : String(r[c])}>
                                      {r[c] == null ? '' : String(r[c])}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        );
                      })()}
                    </div>
                  </div>
                  <div className={styles.sqlResultsFooter}>
                    {sqlResult.rows.length} {sqlResult.rows.length === 1 ? 'row' : 'rows'} · {sqlResult.time}ms
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
