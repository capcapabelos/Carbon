// components/workspace/tabs/twin/query/TwinQueryPanel.tsx
// ══════════════════════════════════════════════════════════════════
// Twin Cypher Console v2 — Self-contained graph visualization
//
// Split-pane: Monaco editor (left) + Results (right)
// Results toggle between:
//   - Graph mode: mini NVL canvas renders nodes/edges in the results
//     pane itself (NOT on the main Twin canvas). Click to inspect,
//     double-click to "query from here."
//   - Table mode: classic rows/columns for aggregations.
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import css from './TwinQueryPanel.module.css';

// ── Label colors (subset of Twin's PASTEL) ──
const LABEL_COLORS: Record<string, string> = {
  User: '#8b9dc3', ObjectType: '#8ecda2', Net: '#f0c987',
  Object: '#f0a888', Segment: '#b8a9e8', Property: '#c4b5fd',
  Anomaly: '#f0a0a8', LinkPattern: '#7ecce6', CrossBridge: '#f0a0d0',
};
function labelColor(l: string) { return LABEL_COLORS[l] || '#a8b8c8'; }

// ── Types ──

export interface CypherResult {
  columns: string[];
  rows: Record<string, any>[];
  rowCount: number;
  executionTimeMs: number;
  error?: string;
  /** Nodes/edges extracted from RETURN — for graph rendering */
  graphData?: {
    nodes: Array<{ id: string; label: string; properties: Record<string, any> }>;
    edges: Array<{ id: string; from: string; to: string; type: string }>;
  };
}

type ResultView = 'graph' | 'table';

interface QueryTemplate {
  name: string;
  description: string;
  cypher: string;
}

export interface TwinQueryPanelProps {
  /** Height in px — controlled by parent (TwinTab) via resize */
  height: number;
  onResize: (deltaY: number) => void;
  onClose: () => void;
  /** When graph results arrive, parent can render them on canvas */
  onGraphResult?: (data: CypherResult['graphData']) => void;
  /** Currently selected node in the Twin canvas — pre-fills templates */
  selectedNodeId?: string | null;
  selectedNodeName?: string | null;
  /** Dark mode flag */
  isDark: boolean;
}

// ── Query Templates ──

const TEMPLATES: QueryTemplate[] = [
  {
    name: 'Neighbors (1-hop)',
    description: 'All nodes connected to a specific node',
    cypher: `MATCH (n {id: '$NODE_ID'})-[r]-(neighbor)\nRETURN n, r, neighbor\nLIMIT 50`,
  },
  {
    name: 'Neighbors (2-hop)',
    description: 'Extended neighborhood at depth 2',
    cypher: `MATCH path = (n {id: '$NODE_ID'})-[*1..2]-(end)\nRETURN path\nLIMIT 100`,
  },
  {
    name: 'Shortest path',
    description: 'Find the shortest path between two nodes',
    cypher: `MATCH path = shortestPath(\n  (a {name: 'Node A'})-[*]-(b {name: 'Node B'})\n)\nRETURN path`,
  },
  {
    name: 'Degree distribution',
    description: 'Top nodes by connection count',
    cypher: `MATCH (o:Object)-[r]-()\nRETURN o.name AS name, count(r) AS degree\nORDER BY degree DESC\nLIMIT 30`,
  },
  {
    name: 'Orphan nodes',
    description: 'Objects with zero connections',
    cypher: `MATCH (o:Object)\nWHERE NOT (o)-[:LINKED_TO]-()\nRETURN o.name, o.objectTypeId\nLIMIT 50`,
  },
  {
    name: 'Cross-type links',
    description: 'Link distribution between object types',
    cypher: `MATCH (a:Object)-[:LINKED_TO]->(b:Object)\nMATCH (a)-[:INSTANCE_OF]->(ta:ObjectType)\nMATCH (b)-[:INSTANCE_OF]->(tb:ObjectType)\nRETURN ta.name AS source, tb.name AS target, count(*) AS links\nORDER BY links DESC`,
  },
  {
    name: 'Type instance count',
    description: 'How many objects per type',
    cypher: `MATCH (o:Object)-[:INSTANCE_OF]->(t:ObjectType)\nRETURN t.name AS type, count(o) AS count\nORDER BY count DESC`,
  },
];

// ── Monaco setup (reuse Cypher language + Catppuccin theme from SqlEditor) ──

function setupMonaco(monaco: Monaco) {
  // Theme
  if (!monaco.editor.getModels().length || true) {
    monaco.editor.defineTheme('twin-cypher-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: '', foreground: 'cdd6f4' },
        { token: 'comment.cypher', foreground: '6c7086', fontStyle: 'italic' },
        { token: 'keyword.cypher', foreground: 'cba6f7', fontStyle: 'bold' },
        { token: 'type.cypher', foreground: '89b4fa' },
        { token: 'string.cypher', foreground: 'a6e3a1' },
        { token: 'number.cypher', foreground: 'fab387' },
        { token: 'delimiter.cypher', foreground: '9399b2' },
        { token: 'variable.cypher', foreground: 'f38ba8' },
      ],
      colors: {
        'editor.background': '#181825',
        'editor.foreground': '#cdd6f4',
        'editorLineNumber.foreground': '#45475a',
        'editorLineNumber.activeForeground': '#a6adc8',
        'editor.selectionBackground': '#45475a80',
        'editor.lineHighlightBackground': '#31324420',
        'editorCursor.foreground': '#f5e0dc',
        'editorSuggestWidget.background': '#11111b',
        'editorSuggestWidget.border': '#313244',
        'editorSuggestWidget.selectedBackground': '#31324480',
        'editorSuggestWidget.highlightForeground': '#89b4fa',
      },
    });

    monaco.editor.defineTheme('twin-cypher-light', {
      base: 'vs',
      inherit: true,
      rules: [
        { token: '', foreground: '1c2127' },
        { token: 'comment.cypher', foreground: '8a9ba8', fontStyle: 'italic' },
        { token: 'keyword.cypher', foreground: '7c3aed', fontStyle: 'bold' },
        { token: 'type.cypher', foreground: '2563eb' },
        { token: 'string.cypher', foreground: '059669' },
        { token: 'number.cypher', foreground: 'ea580c' },
        { token: 'delimiter.cypher', foreground: '5c7080' },
        { token: 'variable.cypher', foreground: 'e11d48' },
      ],
      colors: {
        'editor.background': '#f7f8fa',
        'editor.foreground': '#1c2127',
        'editorLineNumber.foreground': '#c5cbd3',
        'editorLineNumber.activeForeground': '#5c7080',
        'editor.selectionBackground': '#2d72d230',
        'editor.lineHighlightBackground': '#f0f2f5',
        'editorCursor.foreground': '#1c2127',
        'editorSuggestWidget.background': '#ffffff',
        'editorSuggestWidget.border': '#e1e5ea',
      },
    });
  }

  // Cypher language (idempotent)
  const langs = monaco.languages.getLanguages();
  if (!langs.some((l: { id: string }) => l.id === 'cypher')) {
    monaco.languages.register({ id: 'cypher' });
    monaco.languages.setMonarchTokensProvider('cypher', {
      keywords: [
        'MATCH', 'OPTIONAL', 'WHERE', 'RETURN', 'WITH', 'ORDER', 'BY',
        'SKIP', 'LIMIT', 'CREATE', 'MERGE', 'DELETE', 'DETACH', 'SET',
        'REMOVE', 'FOREACH', 'UNWIND', 'UNION', 'ALL', 'CALL', 'YIELD',
        'AS', 'AND', 'OR', 'NOT', 'XOR', 'IN', 'IS', 'NULL', 'TRUE',
        'FALSE', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'DISTINCT',
        'ASC', 'DESC', 'ON', 'EXISTS', 'COUNT', 'COLLECT', 'NODES',
        'RELATIONSHIPS', 'TYPE', 'LABELS', 'PROPERTIES', 'STARTS',
        'ENDS', 'CONTAINS', 'EXPLAIN', 'PROFILE',
      ],
      typeKeywords: ['String', 'Integer', 'Float', 'Boolean', 'Node', 'Relationship', 'Path', 'Map', 'List'],
      operators: ['=', '<>', '<', '<=', '>', '>=', '+', '-', '*', '/', '%', '^', '=~', '.', ':', '|'],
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
          [/[a-zA-Z_]\w*/, {
            cases: {
              '@keywords': 'keyword.cypher',
              '@typeKeywords': 'type.cypher',
              '@default': 'identifier',
            },
          }],
          [/[{}()\[\]]/, 'delimiter.cypher'],
          [/@symbols/, 'delimiter.cypher'],
        ],
        comment: [
          [/[^/*]+/, 'comment.cypher'],
          [/\*\//, 'comment.cypher', '@pop'],
          [/[/*]/, 'comment.cypher'],
        ],
      },
    } as any);
  }
}

// ── Default query ──

const DEFAULT_QUERY = `// Explore your digital twin with Cypher
// Press ⌘+Enter to run

MATCH (t:ObjectType)
RETURN t.name AS type, t.objectCount AS count
ORDER BY count DESC`;

// ══════════════════════════════════════════════════════════════════
// COMPONENT
// ══════════════════════════════════════════════════════════════════

export default function TwinQueryPanel({
  height,
  onResize,
  onClose,
  onGraphResult,
  selectedNodeId,
  selectedNodeName,
  isDark,
}: TwinQueryPanelProps) {
  const [query, setQuery] = useState(DEFAULT_QUERY);
  const [result, setResult] = useState<CypherResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [resultView, setResultView] = useState<ResultView>('table');
  const [showTemplates, setShowTemplates] = useState(false);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const templateRef = useRef<HTMLDivElement>(null);

  // ── Close template menu on outside click ──
  useEffect(() => {
    if (!showTemplates) return;
    const handler = (e: MouseEvent) => {
      if (templateRef.current && !templateRef.current.contains(e.target as Node)) {
        setShowTemplates(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showTemplates]);

  // ── Editor mount ──
  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;

    // ⌘+Enter → Run
    editor.addAction({
      id: 'twin-run-query',
      label: 'Run Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      run: () => handleRun(),
    });

    editor.focus();
  }, []);

  // ── Run query (placeholder — logic added in Phase 2) ──
  const handleRun = useCallback(async () => {
    const q = query.trim();
    if (!q || isRunning) return;

    setIsRunning(true);
    setResult(null);

    try {
      // TODO: Phase 2 — call /api/model/twin with action: 'cypher-query'
      // For now, show a placeholder result
      const t0 = Date.now();

      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cypher-query', query: q }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: Date.now() - t0, error: err.error || err.message || 'Query failed' });
        return;
      }

      const data = await res.json();
      const elapsed = Date.now() - t0;

      setResult({
        columns: data.columns || [],
        rows: data.rows || [],
        rowCount: data.rowCount ?? (data.rows?.length || 0),
        executionTimeMs: data.executionTimeMs ?? elapsed,
        error: data.error,
        graphData: data.graphData,
      });

      // Auto-switch to graph view if graph data returned
      if (data.graphData && data.graphData.nodes?.length > 0) {
        setResultView('graph');
      }
    } catch (err: any) {
      setResult({
        columns: [], rows: [], rowCount: 0, executionTimeMs: 0,
        error: err.message || 'Network error',
      });
    } finally {
      setIsRunning(false);
    }
  }, [query, isRunning, onGraphResult]);

  // ── Insert template ──
  const insertTemplate = useCallback((tmpl: QueryTemplate) => {
    let cypher = tmpl.cypher;
    if (selectedNodeId) {
      cypher = cypher.replace(/\$NODE_ID/g, selectedNodeId);
    }
    if (selectedNodeName) {
      cypher = cypher.replace(/Node A/g, selectedNodeName);
    }
    setQuery(cypher);
    setShowTemplates(false);

    // Update Monaco editor value
    const editor = editorRef.current;
    if (editor) {
      editor.setValue(cypher);
      editor.focus();
    }
  }, [selectedNodeId, selectedNodeName]);

  // ── Resize handling ──
  const resizeStartY = useRef<number | null>(null);
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizeStartY.current = e.clientY;

    const handleMove = (ev: MouseEvent) => {
      if (resizeStartY.current === null) return;
      const delta = resizeStartY.current - ev.clientY;
      resizeStartY.current = ev.clientY;
      onResize(delta);
    };
    const handleUp = () => {
      resizeStartY.current = null;
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleUp);
    };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
  }, [onResize]);

  // ── Graph data summary ──
  const graphSummary = result?.graphData
    ? `${result.graphData.nodes.length} nodes, ${result.graphData.edges.length} edges`
    : null;

  return (
    <div className={css.panel} style={{ height }}>
      {/* Resize handle */}
      <div className={css.resizeHandle} onMouseDown={handleResizeStart} />

      {/* Header */}
      <div className={css.header}>
        <div className={css.title}>
          <svg className={css.titleIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="4 17 10 11 4 5" />
            <line x1="12" y1="19" x2="20" y2="19" />
          </svg>
          Cypher
        </div>

        {/* Result view tabs */}
        <div className={css.tabs}>
          <button
            className={`${css.tab} ${resultView === 'table' ? css.tabActive : ''}`}
            onClick={() => setResultView('table')}
          >
            Table
          </button>
          <button
            className={`${css.tab} ${resultView === 'graph' ? css.tabActive : ''}`}
            onClick={() => setResultView('graph')}
          >
            Graph
          </button>
        </div>

        {/* Templates */}
        <div style={{ position: 'relative' }} ref={templateRef}>
          <button className={css.templateBtn} onClick={() => setShowTemplates(p => !p)}>
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="2" y="2" width="12" height="12" rx="2" />
              <path d="M5 6h6M5 8h4M5 10h5" />
            </svg>
            Templates
          </button>
          {showTemplates && (
            <div className={css.templateMenu}>
              {TEMPLATES.map(t => (
                <div key={t.name} className={css.templateItem} onClick={() => insertTemplate(t)}>
                  <span className={css.templateName}>{t.name}</span>
                  <span className={css.templateDesc}>{t.description}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right side */}
        <div className={css.headerRight}>
          {result && !result.error && (
            <span className={css.stats}>
              {result.rowCount} rows · {result.executionTimeMs}ms
            </span>
          )}

          <span className={css.shortcut}>⌘↵</span>

          <button
            className={`${css.runBtn} ${isRunning ? css.runBtnDisabled : ''}`}
            onClick={handleRun}
            disabled={isRunning}
          >
            {isRunning ? (
              <div className={css.spinner} />
            ) : (
              <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor">
                <path d="M4 2l10 6-10 6z" />
              </svg>
            )}
            Run
          </button>

          <button className={css.closeBtn} onClick={onClose} title="Close console">×</button>
        </div>
      </div>

      {/* Body: Editor + Results */}
      <div className={css.body}>
        {/* Editor */}
        <div className={css.editorPane}>
          <div className={css.editorBody}>
            <Editor
              theme={isDark ? 'twin-cypher-dark' : 'twin-cypher-light'}
              defaultLanguage="cypher"
              value={query}
              onChange={(v) => setQuery(v || '')}
              onMount={handleEditorMount}
              beforeMount={setupMonaco}
              loading={
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 6, color: '#6c7086', fontSize: 12 }}>
                  <div className={css.spinner} /> Loading…
                </div>
              }
              options={{
                tabSize: 2,
                fontSize: 13,
                fontFamily: "'SF Mono', 'Fira Code', 'JetBrains Mono', monospace",
                minimap: { enabled: false },
                wordWrap: 'on',
                lineNumbers: 'on',
                lineDecorationsWidth: 0,
                padding: { top: 6, bottom: 6 },
                scrollBeyondLastLine: false,
                automaticLayout: true,
                glyphMargin: false,
                folding: false,
                renderLineHighlight: 'line',
                overviewRulerBorder: false,
                scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6 },
              }}
            />
          </div>
        </div>

        {/* Results */}
        <div className={css.resultsPane}>
          <div className={css.resultsHeader}>
            <span className={css.resultsTitle}>
              {resultView === 'graph' ? 'Graph' : 'Results'}
            </span>
            {resultView === 'graph' && result?.graphData && (
              <span className={css.stats}>
                {result.graphData.nodes.length} nodes · {result.graphData.edges.length} edges
              </span>
            )}
          </div>
          <div className={`${css.resultsBody} ${resultView === 'graph' ? css.resultsBodyGraph : css.resultsBodyTable}`}>
            {/* ═══════════════════════════════════════════════════
                GRAPH VIEW — Mini NVL canvas in results pane
                ═══════════════════════════════════════════════════ */}
            {resultView === 'graph' && (
              <>
                {!result && !isRunning && (
                  <div className={css.empty}>
                    <svg className={css.emptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" />
                      <path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" />
                    </svg>
                    <div className={css.emptyTitle}>Graph results appear here</div>
                    <div className={css.emptyDesc}>RETURN nodes and relationships to see them visualized</div>
                  </div>
                )}
                {isRunning && (
                  <div className={css.empty}>
                    <div className={css.spinner} />
                    <div style={{ color: '#6c7086', fontSize: 11 }}>Executing…</div>
                  </div>
                )}
                {result?.error && <div className={css.error}>{result.error}</div>}
                {result?.graphData && result.graphData.nodes.length > 0 && (
                  <GraphResultCanvas
                    graphData={result.graphData}
                    isDark={isDark}
                    onQueryFromNode={(nodeId, nodeName) => {
                      const q = `MATCH (n {id: '${nodeId}'})-[r]-(neighbor)\nRETURN n, r, neighbor\nLIMIT 50`;
                      setQuery(q);
                      if (editorRef.current) {
                        editorRef.current.setValue(q);
                        editorRef.current.focus();
                      }
                    }}
                  />
                )}
                {result && !result.error && (!result.graphData || result.graphData.nodes.length === 0) && (
                  <div className={css.empty}>
                    <div className={css.emptyTitle}>No graph data</div>
                    <div className={css.emptyDesc}>This query returned tabular data only. Switch to Table view.</div>
                  </div>
                )}
              </>
            )}

            {/* Table view */}
            {resultView === 'table' && (
              <>
                {!result && !isRunning && (
                  <div className={css.empty}>
                    <svg className={css.emptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
                    </svg>
                    <div className={css.emptyTitle}>Query your digital twin</div>
                    <div className={css.emptyDesc}>Write Cypher and press ⌘+Enter</div>
                  </div>
                )}

                {isRunning && (
                  <div className={css.empty}>
                    <div className={css.spinner} />
                    <div style={{ color: '#6c7086', fontSize: 11 }}>Executing…</div>
                  </div>
                )}

                {result?.error && <div className={css.error}>{result.error}</div>}

                {result && !result.error && result.rows.length === 0 && (
                  <div className={css.success}>Query executed. No rows returned.</div>
                )}

                {result && !result.error && result.rows.length > 0 && (
                  <table className={css.table}>
                    <thead>
                      <tr>
                        <th style={{ width: 32, textAlign: 'center', color: '#45475a' }}>#</th>
                        {result.columns.map(col => <th key={col}>{col}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.map((row, i) => (
                        <tr key={i}>
                          <td style={{ textAlign: 'center', color: '#45475a' }}>{i + 1}</td>
                          {result.columns.map(col => (
                            <td key={col} title={row[col] != null ? String(row[col]) : ''}>
                              {row[col] != null
                                ? (typeof row[col] === 'object' ? JSON.stringify(row[col]) : String(row[col]))
                                : <span style={{ color: '#45475a', fontStyle: 'italic' }}>NULL</span>
                              }
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════
// GRAPH RESULT CANVAS — Self-contained mini NVL renderer
//
// Renders query results as an interactive graph inside the results
// pane. Isolated from the main Twin canvas. Click a node to inspect
// its properties; double-click to "query from here."
// ══════════════════════════════════════════════════════════════════

function GraphResultCanvas({ graphData, isDark, onQueryFromNode }: {
  graphData: NonNullable<CypherResult['graphData']>;
  isDark: boolean;
  onQueryFromNode: (nodeId: string, nodeName: string) => void;
}) {
  const nvlRef = useRef<NVLClass>(null);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);

  // ── Convert graphData to NVL format ──
  const nvlNodes = useMemo<NvlNode[]>(() =>
    graphData.nodes.map(n => ({
      id: n.id,
      caption: n.properties.name || n.properties.displayName || n.label,
      color: labelColor(n.label),
      size: n.label === 'ObjectType' ? 35 : 25,
      pinned: false,
    })),
  [graphData.nodes]);

  const nvlRels = useMemo<NvlRelationship[]>(() =>
    graphData.edges.map(e => ({
      id: e.id,
      from: e.from,
      to: e.to,
      color: isDark ? 'rgba(160,170,185,0.35)' : 'rgba(100,110,125,0.3)',
      width: 1.2,
      caption: e.type === 'LINKED_TO' ? ((e as any).properties?.linkTypeName || '') : e.type,
    })),
  [graphData.edges, isDark]);

  // ── NVL config — zoom/pan enabled ──
  const nvlOptions = useMemo(() => ({
    initialZoom: 0.85,
    minZoom: 0.05,
    maxZoom: 6,
    renderer: (nvlNodes.length > 200 ? 'webgl' : 'canvas') as 'canvas' | 'webgl',
    allowDynamicMinZoom: true,
    disableTelemetry: true,
    panOnDrag: true,
    scrollToZoom: true,
  }), [nvlNodes.length]);

  const nvlCallbacks = useMemo(() => ({
    onLayoutDone: () => {
      if (nvlRef.current && nvlNodes.length > 0) {
        setTimeout(() => nvlRef.current?.fit(nvlNodes.map(n => n.id)), 400);
      }
    },
    onError: () => {},
  }), [nvlNodes]);

  const mouseCallbacks = useMemo<MouseEventCallbacks>(() => ({
    onNodeClick: (n: NvlNode) => { setInspectedId(prev => prev === n.id ? null : n.id); setCtxMenu(null); },
    onCanvasClick: () => { setInspectedId(null); setCtxMenu(null); },
    onNodeDoubleClick: (n: NvlNode) => {
      const node = graphData.nodes.find(gn => gn.id === n.id);
      if (node) onQueryFromNode(node.id, node.properties.name || node.label);
    },
    onNodeRightClick: (n: NvlNode, _: any, e: MouseEvent) => {
      e.preventDefault();
      setCtxMenu({ nodeId: n.id, x: e.clientX, y: e.clientY });
    },
    onCanvasRightClick: () => setCtxMenu(null),
    onPan: true,
    onMultiSelect: true,
  }), [graphData.nodes, onQueryFromNode]);

  // Close context menu on outside click
  useEffect(() => {
    if (!ctxMenu) return;
    const handler = () => setCtxMenu(null);
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [ctxMenu]);

  // ── Context menu node data ──
  const ctxNode = ctxMenu ? graphData.nodes.find(n => n.id === ctxMenu.nodeId) : null;
  const ctxNodeEdges = ctxMenu
    ? graphData.edges.filter(e => e.from === ctxMenu.nodeId || e.to === ctxMenu.nodeId)
    : [];

  // ── Inspected node data ──
  const inspectedNode = inspectedId ? graphData.nodes.find(n => n.id === inspectedId) : null;
  const inspectedEdges = inspectedId
    ? graphData.edges.filter(e => e.from === inspectedId || e.to === inspectedId)
    : [];

  // ── Actions ──
  const handleFit = useCallback(() => {
    if (nvlRef.current && nvlNodes.length > 0) nvlRef.current.fit(nvlNodes.map(n => n.id));
  }, [nvlNodes]);

  const handleFitNode = useCallback((nodeId: string) => {
    const neighborIds = graphData.edges
      .filter(e => e.from === nodeId || e.to === nodeId)
      .map(e => e.from === nodeId ? e.to : e.from);
    nvlRef.current?.fit([nodeId, ...neighborIds]);
  }, [graphData.edges]);

  return (
    <div className={css.graphCanvas}>
      {/* NVL mini canvas */}
      <div className={css.graphCanvasInner}>
        <InteractiveNvlWrapper
          ref={nvlRef}
          nodes={nvlNodes}
          rels={nvlRels}
          layout="forceDirected"
          nvlOptions={nvlOptions}
          nvlCallbacks={nvlCallbacks}
          mouseEventCallbacks={mouseCallbacks}
        />
      </div>

      {/* ── Context menu (right-click) — matches Twin's TwinNodeMenu style ── */}
      {ctxMenu && ctxNode && (
        <div
          className={css.ctxMenu}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={e => e.stopPropagation()}
        >
          {/* Expand: query neighbors and add to results */}
          <button className={css.ctxMenuItem} onClick={() => {
            onQueryFromNode(ctxNode.id, ctxNode.properties.name || ctxNode.label);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
            </svg>
            Expand selected
          </button>

          {/* Dismiss: remove from view */}
          <button className={css.ctxMenuItem} onClick={() => {
            // Remove node from NVL canvas visually
            nvlRef.current?.removeNodesWithIds([ctxMenu.nodeId]);
            setCtxMenu(null);
            setInspectedId(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            Dismiss selected
          </button>

          {/* Pin/Unpin */}
          <button className={css.ctxMenuItem} onClick={() => {
            nvlRef.current?.unPinNode([ctxMenu.nodeId]);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 17v5M9.5 14.4l-5 5M14.5 14.4l5 5" />
              <path d="M6 11a6 6 0 0112 0c0 3-3 5-6 8-3-3-6-5-6-8z" />
            </svg>
            Unpin selected
          </button>

          <div className={css.ctxMenuSep} />

          {/* Explore graph: fit neighborhood */}
          <button className={css.ctxMenuItem} onClick={() => {
            handleFitNode(ctxMenu.nodeId);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" />
              <path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" />
            </svg>
            Explore graph
          </button>

          {/* Show all relationships */}
          <button className={css.ctxMenuItem} onClick={() => {
            setInspectedId(ctxMenu.nodeId);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
              <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
            </svg>
            Show all relationships
          </button>

          {/* Separator + relationships preview */}
          {ctxNodeEdges.length > 0 && (
            <>
              <div className={css.ctxMenuSep} />
              <div className={css.ctxMenuSection}>
                {ctxNodeEdges.length} relationship{ctxNodeEdges.length !== 1 ? 's' : ''}
              </div>
              {ctxNodeEdges.slice(0, 5).map((e, i) => {
                const isOut = e.from === ctxMenu.nodeId;
                const otherId = isOut ? e.to : e.from;
                const other = graphData.nodes.find(n => n.id === otherId);
                return (
                  <div key={i} className={css.ctxMenuRel}>
                    <span style={{ color: '#6c7086' }}>{isOut ? '→' : '←'}</span>
                    <span className={css.ctxMenuRelType}>{e.type === 'LINKED_TO' ? ((e as any).properties?.linkTypeName || 'LINKED_TO') : e.type}</span>
                    <span className={css.ctxMenuRelTarget}>{other?.properties.name || otherId.slice(0, 8)}</span>
                  </div>
                );
              })}
              {ctxNodeEdges.length > 5 && (
                <div className={css.ctxMenuRel} style={{ color: '#45475a' }}>+{ctxNodeEdges.length - 5} more</div>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Node inspector overlay ── */}
      {inspectedNode && !ctxMenu && (
        <div className={css.nodeInspector}>
          <div className={css.nodeInspectorHeader}>
            <div className={css.nodeInspectorDot} style={{ background: labelColor(inspectedNode.label) }} />
            <span className={css.nodeInspectorName}>
              {inspectedNode.properties.name || inspectedNode.properties.displayName || inspectedNode.id}
            </span>
            <span
              className={css.nodeInspectorLabel}
              style={{
                background: `${labelColor(inspectedNode.label)}18`,
                color: labelColor(inspectedNode.label),
                border: `1px solid ${labelColor(inspectedNode.label)}40`,
              }}
            >
              :{inspectedNode.label}
            </span>
            <button className={css.nodeInspectorClose} onClick={() => setInspectedId(null)}>×</button>
          </div>
          <div className={css.nodeInspectorBody}>
            {Object.entries(inspectedNode.properties)
              .filter(([k]) => !['id', 'userId', 'syncGen', 'lastSyncAt', 'createdAt'].includes(k))
              .slice(0, 12)
              .map(([k, v]) => (
                <div key={k} className={css.nodeInspectorRow}>
                  <span className={css.nodeInspectorKey}>{k}</span>
                  <span className={css.nodeInspectorVal} title={String(v)}>
                    {v != null ? (typeof v === 'object' ? JSON.stringify(v) : String(v)) : '—'}
                  </span>
                </div>
              ))
            }
            {inspectedEdges.length > 0 && (
              <div className={css.nodeInspectorRow} style={{ borderTop: '1px solid var(--ws-border-strong, #313244)', marginTop: 4, paddingTop: 4 }}>
                <span className={css.nodeInspectorKey}>edges</span>
                <span className={css.nodeInspectorVal}>{inspectedEdges.length} connections</span>
              </div>
            )}
          </div>
          <div className={css.nodeInspectorAction}>
            <button
              className={css.nodeInspectorActionBtn}
              onClick={() => onQueryFromNode(inspectedNode.id, inspectedNode.properties.name || inspectedNode.label)}
            >
              Explore from here →
            </button>
            <button
              className={css.nodeInspectorActionBtn}
              onClick={() => handleFitNode(inspectedNode.id)}
            >
              Focus
            </button>
          </div>
        </div>
      )}

      {/* ── Stats bar with fit button ── */}
      <div className={css.graphStatsBar}>
        <button className={css.graphFitBtn} onClick={handleFit} title="Fit all">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" /></svg>
        </button>
        <span><span className={css.graphStatLabel}>Nodes </span><span className={css.graphStatValue}>{graphData.nodes.length}</span></span>
        <span><span className={css.graphStatLabel}>Edges </span><span className={css.graphStatValue}>{graphData.edges.length}</span></span>
        <span style={{ marginLeft: 'auto', opacity: 0.6 }}>Scroll to zoom · Drag to pan · Right-click for options</span>
      </div>
    </div>
  );
}