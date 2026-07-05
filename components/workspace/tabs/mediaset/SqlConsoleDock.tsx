'use client';

// components/workspace/tabs/mediaset/SqlConsoleDock.tsx
// Bottom-docked SQL console for the dataset view — a persistent collapsible bar
// (a touch thinner than the 50px app top bar) that expands into a Monaco SQL
// editor + results pane. The editor, pgsql themes, Ctrl/⌘+Enter run action,
// error markers and execution are calqued from the Datasets tab; the query is
// seeded against THIS view's backing dataset and autocompletes its columns.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import type { OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

const MonacoEditor_ = dynamic(() => import('@monaco-editor/react'), { ssr: false });

const MONO = "'Source Code Pro', 'SF Mono', Menlo, Consolas, monospace";
// Fixed result-grid widths: a narrow gutter for the row_index column the CTE
// prepends, and a fixed (deliberately narrow) default for every data column.
const RES_ROWNUM_W = 40;
const RES_COL_W = 150;
// The view-wide perfilado hairline — `--ws-text-tertiary` at ~60% opacity,
// matching the cell-content inspector + the rest of the dataset view.
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;
// Expand/collapse easing — calqued from the cell-content inspector's slide so
// the dock opens and closes with exactly the same motion (height + opacity).
const PANE_EASE = 'cubic-bezier(0.25, 0.1, 0.25, 1)';
const DOCK_BODY_H = 320;

interface Column { name: string; type: string }
interface SqlResult { columns: string[]; rows: Record<string, any>[]; time: number; error?: string }

interface Props {
  /** Backing dataset name — seeded into the FROM clause + autocomplete. */
  datasetName: string;
  /** Nombre cualificado del Warehouse (catalog.schema.tabla). Cuando se abre desde el
   *  Warehouse, la query por defecto y el autocompletado usan este identificador en
   *  vez del pelado — resuelve igual en /api/sql-editor/execute (W1.5 name-resolution). */
  qualifiedName?: string;
  /** This dataset's columns — fed to the editor's autocomplete. */
  columns: Column[];
  userId: string;
  open: boolean;
  onToggle: () => void;
}

export default function SqlConsoleDock({ datasetName, qualifiedName, columns, userId, open, onToggle }: Props) {
  const { darkMode } = useDarkMode();
  const [sqlQuery, setSqlQuery] = useState('');
  const [sqlRunning, setSqlRunning] = useState(false);
  const [sqlResult, setSqlResult] = useState<SqlResult | null>(null);
  // Editor modes: 'sql' (raw — supports the full SELECT/WHERE/JOIN spectrum via
  // the execute endpoint) and 'ai' (natural language → SQL, Graph-Designer pattern).
  const [mode, setMode] = useState<'sql' | 'ai'>('sql');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiConfidence, setAiConfidence] = useState<string | null>(null);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<any>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runSqlRef = useRef<() => void>(() => {});

  // Draggable input/output split — editor width as a % of the dock; the rest
  // goes to the results pane. The divider drags both ways within [20%, 80%].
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

  // Slide animation for the dock body — mirrors the cell-content inspector
  // exactly. `bodyMounted` keeps the editor + results mounted through the exit
  // so the collapse animates (and so Monaco still disposes on full collapse);
  // `bodyOpen` drives the height/opacity transition.
  const [bodyMounted, setBodyMounted] = useState(open);
  const [bodyOpen, setBodyOpen] = useState(open);
  useEffect(() => {
    if (open) {
      setBodyMounted(true);
      // Double rAF: paint the collapsed (height 0) state once before flipping
      // to open, otherwise the entry transition is skipped.
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setBodyOpen(true)); });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setBodyOpen(false);
    const tm = setTimeout(() => setBodyMounted(false), 300);
    return () => clearTimeout(tm);
  }, [open]);

  // Seed (and reset) the query whenever the view's dataset changes.
  useEffect(() => {
    setSqlQuery(`SELECT *\nFROM "${qualifiedName || datasetName}"\nLIMIT 100;`);
    setSqlResult(null);
  }, [datasetName, qualifiedName]);

  // Keep Monaco's theme in sync with the workspace theme.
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

  // Natural language → SQL. Reads the question from the editor, asks the
  // text2sql endpoint (scoped to this dataset's schema), drops the generated
  // SQL back into the editor and flips to SQL mode — ready to run.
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

  // Unified run: AI mode generates, SQL mode executes — drives both the
  // toolbar button and the Monaco Ctrl/⌘+Enter action.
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

    // Autocomplete: this view's dataset + its columns. Disposed when the editor
    // unmounts (the dock collapses) so providers don't pile up across toggles.
    const completion = monaco.languages.registerCompletionItemProvider('pgsql', {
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

  const runBtn: React.CSSProperties = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, height: 32, padding: '0 18px',
    borderRadius: 4, border: 'none', background: sqlRunning ? '#5a8fd6' : '#2d72d2', color: '#fff',
    fontSize: 13, fontWeight: 600, cursor: sqlRunning ? 'default' : 'pointer', fontFamily: 'inherit', letterSpacing: '0.01em',
  };

  return (
    <div style={{ flexShrink: 0, borderTop: LINE, background: 'var(--ws-bg)', display: 'flex', flexDirection: 'column' }}>
      {/* Elegant thin scrollbar (both axes) for the results pane — the global
          rule only sizes the vertical bar, leaving a chunky default horizontal one. */}
      <style>{`
        .sqlResScroll { scrollbar-width: thin; scrollbar-color: rgba(120,130,140,0.45) transparent; scroll-behavior: smooth; }
        .sqlResScroll::-webkit-scrollbar { width: 11px; height: 11px; }
        .sqlResScroll::-webkit-scrollbar-track { background: transparent; }
        .sqlResScroll::-webkit-scrollbar-thumb { background: rgba(120,130,140,0.4); border-radius: 8px; border: 3px solid transparent; background-clip: padding-box; }
        .sqlResScroll::-webkit-scrollbar-thumb:hover { background: rgba(120,130,140,0.6); border-radius: 8px; border: 3px solid transparent; background-clip: padding-box; }
        .sqlResScroll::-webkit-scrollbar-corner { background: transparent; }
      `}</style>
      {/* Header — 44px, a touch thinner than the 50px top bar */}
      <button
        type="button"
        onClick={onToggle}
        style={{ height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 9, padding: '0 16px 0 20px', border: 'none', background: 'var(--ws-bg)', cursor: 'pointer', width: '100%', textAlign: 'left', fontFamily: 'inherit' }}
      >
        {renderIconByName('console', 15, 'var(--ws-text-secondary)')}
        <span style={{ flex: 1, fontSize: 13.5, fontWeight: 600, color: 'var(--ws-text)' }}>SQL console</span>
        {renderIconByName(open ? 'chevron-down' : 'chevron-up', 15, 'var(--ws-text-secondary)')}
      </button>

      {bodyMounted && (
        <div style={{
          height: bodyOpen ? DOCK_BODY_H : 0,
          opacity: bodyOpen ? 1 : 0,
          overflow: 'hidden',
          transition: `height 0.3s ${PANE_EASE}, opacity 0.24s ${PANE_EASE}`,
        }}>
        <div ref={splitRef} style={{ height: DOCK_BODY_H, display: 'flex', borderTop: LINE, minHeight: 0 }}>
          {/* Editor */}
          <div style={{ flexBasis: `${editorPct}%`, flexGrow: 0, flexShrink: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: LINE, flexShrink: 0 }}>
              {/* SQL ⇄ AI mode switch */}
              <div style={{ display: 'inline-flex', alignItems: 'center', background: 'var(--ws-bg-subtle)', borderRadius: 6, padding: 2, gap: 1 }}>
                {([['sql', 'SQL', 'code'], ['ai', 'AI', 'lightning']] as const).map(([mo, label, icon]) => {
                  const active = mode === mo;
                  return (
                    <button
                      key={mo}
                      type="button"
                      onClick={() => switchMode(mo)}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '4px 11px', border: 'none', borderRadius: 4, background: active ? 'var(--ws-bg-elevated)' : 'transparent', color: active ? 'var(--ws-text)' : 'var(--ws-text-tertiary)', fontSize: 11.5, fontWeight: active ? 600 : 500, cursor: 'pointer', fontFamily: 'inherit', boxShadow: active ? '0 1px 2px rgba(0,0,0,0.07)' : 'none', transition: 'color 0.12s, background 0.12s' }}
                    >
                      {renderIconByName(icon, 12, 'currentColor')} {label}
                    </button>
                  );
                })}
              </div>
              <span style={{ flex: 1 }} />
              {mode === 'ai' ? (
                <button type="button" onClick={handleAiGenerate} disabled={aiLoading} style={{ ...runBtn, background: aiLoading ? '#9179f2aa' : '#9179f2' }}>
                  {renderIconByName('lightning', 13, '#fff')} {aiLoading ? 'Generating…' : 'Generate'}
                </button>
              ) : (
                <button type="button" onClick={runSql} disabled={sqlRunning} style={runBtn}>
                  {renderIconByName('play', 13, '#fff')} {sqlRunning ? 'Running…' : 'Run'}
                </button>
              )}
            </div>
            {(mode === 'ai' || aiExplanation) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '6px 12px', borderBottom: LINE, fontSize: 11.5, color: 'var(--ws-text-secondary)', background: 'var(--ws-bg-subtle)', flexShrink: 0 }}>
                {renderIconByName('lightning', 12, '#9179f2')}
                {aiExplanation ? (
                  <>
                    <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={aiExplanation}>{aiExplanation}</span>
                    {aiConfidence && <span style={{ flexShrink: 0, padding: '1px 7px', borderRadius: 10, fontSize: 10, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.03em', color: aiConfidence === 'high' ? '#238551' : aiConfidence === 'low' ? '#cd4246' : '#bf7326', background: aiConfidence === 'high' ? 'rgba(35,133,81,0.12)' : aiConfidence === 'low' ? 'rgba(205,66,70,0.12)' : 'rgba(191,115,38,0.12)' }}>{aiConfidence}</span>}
                  </>
                ) : (
                  <span style={{ flex: 1, color: 'var(--ws-text-tertiary)' }}>Describe what you want in plain language, then Generate.</span>
                )}
              </div>
            )}
            <div style={{ flex: 1, minHeight: 0 }}>
              <MonacoEditor_
                height="100%"
                language={mode === 'ai' ? 'plaintext' : 'pgsql'}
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

          {/* Draggable divider — widen the input or the output at will */}
          <div
            onMouseDown={() => setDragging(true)}
            onMouseEnter={() => setDividerHover(true)}
            onMouseLeave={() => setDividerHover(false)}
            style={{ width: 7, flexShrink: 0, cursor: 'col-resize', display: 'flex', justifyContent: 'center', background: 'transparent' }}
          >
            <div style={{ width: dividerHover || dragging ? 2 : 1, height: '100%', background: dividerHover || dragging ? '#2d72d2' : HAIRLINE, transition: 'background 0.12s, width 0.12s' }} />
          </div>

          {/* Results */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', background: 'var(--ws-bg)' }}>
            {!sqlResult ? (
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, color: 'var(--ws-text-tertiary)' }}>
                {renderIconByName('database', 30, 'var(--ws-text-quaternary)')}
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--ws-text-secondary)' }}>Results</div>
                <div style={{ fontSize: 12.5 }}>Run a SQL query to see a preview of the results.</div>
              </div>
            ) : sqlResult.error ? (
              <div style={{ flex: 1, overflow: 'auto', padding: 16 }}>
                <div style={{ fontSize: 12.5, fontFamily: MONO, color: '#cd4246', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{sqlResult.error}</div>
              </div>
            ) : (
              <>
                {/* Scroll structure calqued from the Datasets grid: an absolutely
                    positioned scroll layer inside a relative box gives the pane a
                    hard size, so the table (minWidth: max-content) genuinely
                    overflows and the horizontal scrollbar appears. */}
                <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
                  <div className="sqlResScroll" style={{ position: 'absolute', inset: 0, overflowX: 'scroll', overflowY: 'auto' }}>
                    {(() => {
                      const isRownum = (c: string) => c === 'row_index';
                      const colW = (c: string) => (isRownum(c) ? RES_ROWNUM_W : RES_COL_W);
                      const tableW = sqlResult.columns.reduce((s, c) => s + colW(c), 0);
                      return (
                        <table style={{ tableLayout: 'fixed', width: tableW, borderCollapse: 'separate', borderSpacing: 0, fontSize: 12.5, fontFamily: MONO }}>
                          <colgroup>
                            {sqlResult.columns.map((c) => <col key={c} style={{ width: colW(c) }} />)}
                          </colgroup>
                          <thead>
                            <tr>
                              {sqlResult.columns.map((c) => (
                                <th key={c} style={{ position: 'sticky', top: 0, textAlign: isRownum(c) ? 'center' : 'left', padding: '6px 12px', background: '#f6f8fa', borderBottom: '1px solid rgba(0,0,0,0.24)', borderRight: '1px solid rgba(0,0,0,0.24)', fontWeight: 600, color: 'var(--ws-text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{isRownum(c) ? '' : c}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {sqlResult.rows.map((r, i) => (
                              <tr key={i}>
                                {sqlResult.columns.map((c) => (
                                  <td key={c} style={{ padding: isRownum(c) ? '5px 6px' : '5px 12px', borderBottom: '1px solid rgba(0,0,0,0.24)', borderRight: '1px solid rgba(0,0,0,0.24)', background: isRownum(c) ? '#f6f8fa' : '#faf8f3', color: isRownum(c) ? 'var(--ws-text-tertiary)' : 'var(--ws-text)', textAlign: isRownum(c) ? 'center' : 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={r[c] == null ? '' : String(r[c])}>{r[c] == null ? '' : String(r[c])}</td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      );
                    })()}
                  </div>
                </div>
                <div style={{ flexShrink: 0, padding: '6px 14px', borderTop: LINE, fontSize: 11.5, color: 'var(--ws-text-tertiary)', background: 'var(--ws-bg-elevated)' }}>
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
