// components/workspace/tabs/twin/query/TwinQueryPanel.tsx
// ══════════════════════════════════════════════════════════════════
// Twin SQL Workspace v5 — The operational center of the Twin
//
// v4.0 CHANGES (from v3):
// ─────────────────────────────────────────────────────────────────
// ADDED:
//   - 30 categorized templates in 6 categories: Discovery, Spatial,
//     Semantic, Topology, Analytics, Health. Tabbed browser replaces
//     flat dropdown.
//   - Query history: last 30 queries, navigable with ⌘↑/↓ in editor.
//     History panel accessible from toolbar.
//   - Fulltext search templates (CALL db.index.fulltext.queryNodes)
//   - Spatial templates (point.distance, bounding box)
//   - Semantic templates (vector similarity, APOC text distance)
//   - Topology templates (dependency chains, gravitational pull,
//     critical path, co-path discovery)
//   - Health templates (anomaly resonance, segment correlation,
//     data source freshness)
//   - CYPHER 25 prefix support (passthrough to backend)
//
// v3.0 (retained): Autocompletion, real params, export, EXPLAIN/PROFILE.
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import Editor, { type Monaco, type OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import { InteractiveNvlWrapper } from '@neo4j-nvl/react';
import type { default as NVLClass } from '@neo4j-nvl/base';
import type { Node as NvlNode, Relationship as NvlRelationship } from '@neo4j-nvl/base';
import type { MouseEventCallbacks } from '@neo4j-nvl/react';
import type { CategorizedTemplate, QueryTemplate } from './templates/TemplateLibrary';
import CrossTypeJoinBuilder from './CrossTypeJoinBuilder';
import { renderIconByName, resolveColor, createCamoHtmlOverlay } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import css from './TwinQueryPanel.module.css';

// ── Label colors (subset of Twin's PASTEL) ──
const LABEL_COLORS: Record<string, string> = {
  User: '#8b9dc3', ObjectType: '#8ecda2', Net: '#f0c987',
  Object: '#f0a888', Segment: '#b8a9e8', Property: '#c4b5fd',
  Anomaly: '#f0a0a8', LinkPattern: '#7ecce6', CrossBridge: '#f0a0d0',
};
function labelColor(l: string) { return LABEL_COLORS[l] || '#a8b8c8'; }

// ── Types ──

/** Schema metadata for autocompletion */
interface SchemaMeta {
  labels: string[];
  propertyKeys: string[];
  relationshipTypes: string[];
  tables?: Array<{ name: string; columns: Array<{ name: string; type: string }> }>;
  userPropertyColumns?: Array<{ objectTypeName: string; columnName: string; displayName: string; dataType: string }>;
  objectTypeNames?: string[];
}

/** EXPLAIN ANALYZE plan node (PostgreSQL) */
interface PlanNode {
  operatorType: string;
  'Node Type'?: string;
  'Relation Name'?: string;
  'Plan Rows'?: number;
  'Actual Rows'?: number;
  'Total Cost'?: number;
  'Startup Cost'?: number;
  'Actual Total Time'?: number;
  Plans?: PlanNode[];
  // Compatibility
  rows: number | null;
  estRows: number | null;
  children: PlanNode[];
  [key: string]: any;
}

export interface QueryResult {
  columns: string[];
  rows: Record<string, any>[];
  rowCount: number;
  executionTimeMs: number;
  error?: string;
  /** Nodes/edges for graph rendering (auto-detected from SQL results) */
  graphData?: {
    nodes: Array<{ id: string; label: string; displayName?: string; properties: Record<string, any> }>;
    edges: Array<{ id: string; from: string; to: string; caption?: string; color?: string }>;
  };
  /** EXPLAIN ANALYZE plan */
  plan?: PlanNode | null;
  planType?: 'PostgreSQL' | string;
}

type ResultView = 'graph' | 'table';

// ── v10: Column filters & segmentation ──
type FilterOp = 'eq' | 'neq' | 'gt' | 'lt' | 'gte' | 'lte' | 'contains' | 'notNull' | 'isNull';
interface ColumnFilter { op: FilterOp; value: string; }

const FILTER_OP_LABELS: Record<FilterOp, string> = {
  eq: '=', neq: '≠', gt: '>', lt: '<', gte: '≥', lte: '≤',
  contains: 'contains', notNull: 'not null', isNull: 'is null',
};

function matchesFilter(cellValue: any, filter: ColumnFilter): boolean {
  if (filter.op === 'isNull') return cellValue == null;
  if (filter.op === 'notNull') return cellValue != null;
  if (cellValue == null) return false;
  const str = typeof cellValue === 'object' ? JSON.stringify(cellValue) : String(cellValue);
  const num = Number(str);
  const filterNum = Number(filter.value);
  switch (filter.op) {
    case 'eq': return str === filter.value;
    case 'neq': return str !== filter.value;
    case 'contains': return str.toLowerCase().includes(filter.value.toLowerCase());
    case 'gt': return !isNaN(num) && !isNaN(filterNum) && num > filterNum;
    case 'lt': return !isNaN(num) && !isNaN(filterNum) && num < filterNum;
    case 'gte': return !isNaN(num) && !isNaN(filterNum) && num >= filterNum;
    case 'lte': return !isNaN(num) && !isNaN(filterNum) && num <= filterNum;
    default: return true;
  }
}

export interface TwinQueryPanelProps {
  /** Height in px — controlled by parent (TwinTab) via resize */
  height: number;
  onResize: (deltaY: number) => void;
  onClose: () => void;
  /** When graph results arrive, parent can render them on canvas */
  onGraphResult?: (data: QueryResult['graphData']) => void;
  /** When a node is clicked in graph results, select it in the main Twin canvas */
  onNodeSelect?: (nodeId: string | null) => void;
  /** Currently selected node in the Twin canvas — pre-fills templates */
  selectedNodeId?: string | null;
  selectedNodeName?: string | null;
  /** Dark mode flag */
  isDark: boolean;
  /** ObjectType color map from Twin graph — for coloring query result nodes */
  typeColorMap?: Map<string, string>;
  /** ObjectType camo pattern map — for camo overlays on query result nodes */
  typeCamoMap?: Map<string, string>;
  /** Template overlay: controlled by parent (renders at Twin level) */
  showTemplates?: boolean;
  onToggleTemplates?: () => void;
  onCloseTemplates?: () => void;
  /** Ref that parent reads to get insertTemplate function */
  insertTemplateRef?: React.MutableRefObject<((tmpl: QueryTemplate) => void) | null>;
}

// ── Templates are in ./templates/TemplateLibrary.tsx ──

// (Templates data moved to ./templates/TemplateLibrary.tsx)

// ── Monaco setup (PostgreSQL language + Catppuccin theme) ──

/** Shared ref for schema meta — updated after fetch, consumed by completion provider */
let _schemaMeta: SchemaMeta = { labels: [], propertyKeys: [], relationshipTypes: [] };
let _sqlCompletionRegistered = false;

function setupMonaco(monaco: Monaco) {
  // ── Twin SQL themes (Catppuccin palette) ──
  monaco.editor.defineTheme('twin-sql-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'cdd6f4' },
      { token: 'comment', foreground: '6c7086', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
      { token: 'type', foreground: '89b4fa' },
      { token: 'string', foreground: 'a6e3a1' },
      { token: 'string.sql', foreground: 'a6e3a1' },
      { token: 'number', foreground: 'fab387' },
      { token: 'delimiter', foreground: '9399b2' },
      { token: 'predefined', foreground: 'f38ba8' },
      { token: 'operator', foreground: '89dceb' },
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

  monaco.editor.defineTheme('twin-sql-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: '1c2127' },
      { token: 'comment', foreground: '8a9ba8', fontStyle: 'italic' },
      { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'type', foreground: '2563eb' },
      { token: 'string', foreground: '059669' },
      { token: 'string.sql', foreground: '059669' },
      { token: 'number', foreground: 'ea580c' },
      { token: 'delimiter', foreground: '5c7080' },
      { token: 'predefined', foreground: 'e11d48' },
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

  // ── SQL autocompletion (register once) ──
  if (!_sqlCompletionRegistered) {
    _sqlCompletionRegistered = true;
    monaco.languages.registerCompletionItemProvider('pgsql', {
      triggerCharacters: ['.', '$', ' ', "'"],
      provideCompletionItems: (model: any, position: any) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        const lineContent = model.getLineContent(position.lineNumber);
        const textBefore = lineContent.substring(0, position.column - 1).toUpperCase();
        const charBefore = lineContent[position.column - 2] || '';
        const suggestions: any[] = [];

        // After '.' → suggest column names for the table alias
        if (charBefore === '.') {
          // Try to find table name from alias
          const tables = _schemaMeta.tables || [];
          for (const tbl of tables) {
            for (const col of tbl.columns) {
              suggestions.push({
                label: col.name, kind: monaco.languages.CompletionItemKind.Field,
                insertText: col.name, range,
                detail: `${tbl.name}.${col.name} (${col.type})`,
                sortText: '0' + col.name,
              });
            }
          }
          // Also suggest JSONB property access patterns
          for (const p of (_schemaMeta.userPropertyColumns || [])) {
            suggestions.push({
              label: `properties->>'${p.columnName}'`,
              kind: monaco.languages.CompletionItemKind.Snippet,
              insertText: `properties->>'${p.columnName}'`,
              range,
              detail: `${p.objectTypeName}.${p.displayName} (${p.dataType})`,
              sortText: '1' + p.columnName,
            });
          }
          return { suggestions };
        }

        // After '$' → suggest parameter names
        if (charBefore === '$') {
          for (const p of ['userId', 'nodeId', 'search', 'fromTypeId', 'toTypeId', 'propName', 'propValue']) {
            suggestions.push({
              label: p, kind: monaco.languages.CompletionItemKind.Variable,
              insertText: p, range,
              detail: 'Query parameter',
              sortText: '0' + p,
            });
          }
          return { suggestions };
        }

        // After FROM/JOIN → suggest table names
        if (/(?:FROM|JOIN)\s*$/i.test(textBefore)) {
          for (const tbl of (_schemaMeta.tables || [])) {
            suggestions.push({
              label: tbl.name, kind: monaco.languages.CompletionItemKind.Class,
              insertText: tbl.name, range,
              detail: `Table (${tbl.columns.length} cols)`,
              sortText: '0' + tbl.name,
            });
          }
          return { suggestions };
        }

        // Default: SQL keywords + table names + functions
        const sqlKeywords = [
          'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'EXISTS',
          'JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'CROSS JOIN',
          'ON', 'AS', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT', 'OFFSET',
          'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT',
          'DISTINCT', 'ALL', 'BETWEEN', 'LIKE', 'ILIKE', 'IS NULL', 'IS NOT NULL',
          'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
          'WITH', 'RECURSIVE', 'EXPLAIN', 'EXPLAIN ANALYZE',
          'ASC', 'DESC', 'NULLS FIRST', 'NULLS LAST',
          'TRUE', 'FALSE', 'NULL',
          'COALESCE', 'NULLIF', 'GREATEST', 'LEAST',
          'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'ARRAY_AGG', 'STRING_AGG',
          'CAST', 'EXTRACT', 'DATE_TRUNC', 'NOW', 'CURRENT_TIMESTAMP',
          'LOWER', 'UPPER', 'TRIM', 'LENGTH', 'SUBSTRING', 'REPLACE', 'CONCAT',
          'JSONB_EXTRACT_PATH_TEXT', 'JSONB_ARRAY_ELEMENTS',
        ];
        for (const kw of sqlKeywords) {
          suggestions.push({
            label: kw, kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw, range,
            sortText: '5' + kw,
          });
        }
        // Table names
        for (const tbl of (_schemaMeta.tables || [])) {
          suggestions.push({
            label: tbl.name, kind: monaco.languages.CompletionItemKind.Class,
            insertText: tbl.name, range,
            detail: 'Table',
            sortText: '2' + tbl.name,
          });
        }
        // Object type names as string values
        for (const name of (_schemaMeta.objectTypeNames || [])) {
          suggestions.push({
            label: name, kind: monaco.languages.CompletionItemKind.Value,
            insertText: `'${name}'`, range,
            detail: 'ObjectType name',
            sortText: '3' + name,
          });
        }

        return { suggestions };
      },
    });
  }
}

// ── Default query ──

const DEFAULT_QUERY = `-- Explore your digital twin with SQL
-- Press Cmd+Enter to run

SELECT name AS type, object_count AS count
FROM object_types
WHERE user_id = $userId
ORDER BY object_count DESC`;

// ══════════════════════════════════════════════════════════════════
// COMPONENT
// ══════════════════════════════════════════════════════════════════

export default function TwinQueryPanel({
  height,
  onResize,
  onClose,
  onGraphResult,
  onNodeSelect,
  selectedNodeId,
  selectedNodeName,
  isDark,
  typeColorMap,
  typeCamoMap,
  showTemplates: showTemplatesProp,
  onToggleTemplates,
  onCloseTemplates,
  insertTemplateRef,
}: TwinQueryPanelProps) {
  const [query, setQuery] = useState(DEFAULT_QUERY);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [resultView, setResultView] = useState<ResultView>('table');
  // Templates: use parent-controlled state if provided, else local fallback
  const [showTemplatesLocal, setShowTemplatesLocal] = useState(false);
  const showTemplates = showTemplatesProp ?? showTemplatesLocal;
  const toggleTemplates = onToggleTemplates ?? (() => setShowTemplatesLocal(p => !p));
  const closeTemplates = onCloseTemplates ?? (() => setShowTemplatesLocal(false));
  const [showJoinBuilder, setShowJoinBuilder] = useState(false);
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);

  // Query parameters — each param supports multiple values (multi-search)
  const [queryParams, setQueryParams] = useState<Record<string, string[]>>({});
  // showParams removed — params always visible when they exist

  // v4: Query history — last 20 queries, persisted in memory
  const [queryHistory, setQueryHistory] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const historyIdxRef = useRef(-1);

  // v5: AI natural language mode
  const [aiMode, setAiMode] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);
  const [aiConfidence, setAiConfidence] = useState<'high' | 'medium' | 'low' | null>(null);
  const [lastNlQuestion, setLastNlQuestion] = useState<string | null>(null);
  const [fixAttempts, setFixAttempts] = useState(0);

  // Build graph data for canvas: API-provided graphData or tabular rows converted to nodes
  const graphDataForCanvas = useMemo(() => {
    if (!result || result.error) return null;
    if (result.graphData && result.graphData.nodes.length > 0) return result.graphData;
    if (!result.rows.length) return null;
    const nodes: NonNullable<QueryResult['graphData']>['nodes'] = [];
    const edges: NonNullable<QueryResult['graphData']>['edges'] = [];
    for (const row of result.rows) {
      const id = row.id || row.object_type_id || `row:${nodes.length}`;
      const name = row.name || row.type || row.display_name || String(id).slice(0, 12);
      const label = row.label || row.type || (row.object_type_id ? 'Object' : 'Node');
      const otId = row.object_type_id || row.objectTypeId;
      const resolvedColor = row.color
        || (otId && typeColorMap?.get(otId))
        || typeColorMap?.get(String(id))
        || typeColorMap?.get(name.toLowerCase())
        || undefined;
      nodes.push({ id: String(id), label, displayName: name, properties: { ...row, ...(resolvedColor ? { color: resolvedColor } : {}) } });
    }
    return nodes.length > 0 ? { nodes, edges } : null;
  }, [result, typeColorMap]);

  // Notify parent about graph data (including tabular-derived nodes) for detail panel lookup
  useEffect(() => {
    if (graphDataForCanvas && onGraphResult) onGraphResult(graphDataForCanvas);
  }, [graphDataForCanvas, onGraphResult]);

  // v10: Column filters & segmentation
  const [columnFilters, setColumnFilters] = useState<Record<string, ColumnFilter>>({});
  const [filterOpen, setFilterOpen] = useState<string | null>(null);
  const [segmentBy, setSegmentBy] = useState<string | null>(null);

  // v11: Inline editing & bulk update
  const [editingCell, setEditingCell] = useState<{ rowIdx: number; col: string } | null>(null);
  const [editValue, setEditValue] = useState('');
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set());
  // Table cell context menu
  const [cellCtx, setCellCtx] = useState<{ x: number; y: number; rowIdx: number; col: string; row: Record<string, any> } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkProp, setBulkProp] = useState('');
  const [bulkValue, setBulkValue] = useState('');
  const [savingCells, setSavingCells] = useState<Set<string>>(new Set()); // "rowIdx:col"

  // v3: Schema meta for autocompletion
  const [schemaMeta, setSchemaMeta] = useState<SchemaMeta>({ labels: [], propertyKeys: [], relationshipTypes: [] });

  // ── v3: Fetch schema meta on mount ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'schema-meta' }),
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled) return;
        const meta: SchemaMeta = {
          labels: data.labels || [],
          propertyKeys: data.propertyKeys || [],
          relationshipTypes: data.relationshipTypes || [],
        };
        setSchemaMeta(meta);
        // Update global ref for Monaco completion provider
        _schemaMeta = meta;
      } catch {
        // Non-fatal — autocompletion just won't have schema data
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── Close filter dropdown on outside click ──
  useEffect(() => {
    if (!filterOpen) return;
    const handler = () => setFilterOpen(null);
    // Use setTimeout to avoid closing immediately on the same click that opened it
    const timer = setTimeout(() => {
      document.addEventListener('mousedown', handler);
    }, 0);
    return () => { clearTimeout(timer); document.removeEventListener('mousedown', handler); };
  }, [filterOpen]);

  // ── Close history on outside click ──
  useEffect(() => {
    if (!showHistory) return;
    const handler = () => setShowHistory(false);
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showHistory]);

  // ── Stable refs for handlers ──
  const handleRunRef = useRef<() => void>(() => {});
  const historyRef = useRef<string[]>([]);

  // ── Editor mount ──
  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;

    // ⌘+Enter → Run
    editor.addAction({
      id: 'twin-run-query',
      label: 'Run Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      run: () => handleRunRef.current(),
    });

    // ⌘+↑ → Previous query in history
    editor.addAction({
      id: 'twin-history-prev',
      label: 'Previous Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.UpArrow],
      run: () => {
        const h = historyRef.current;
        if (h.length === 0) return;
        historyIdxRef.current = Math.min(historyIdxRef.current + 1, h.length - 1);
        const q = h[historyIdxRef.current];
        editor.setValue(q);
        setQuery(q);
      },
    });

    // ⌘+↓ → Next query in history
    editor.addAction({
      id: 'twin-history-next',
      label: 'Next Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.DownArrow],
      run: () => {
        const h = historyRef.current;
        if (historyIdxRef.current <= 0) { historyIdxRef.current = -1; return; }
        historyIdxRef.current--;
        const q = h[historyIdxRef.current];
        editor.setValue(q);
        setQuery(q);
      },
    });

    editor.focus();
  }, []);

  // ── v3: Extract $param references from query ──
  const extractParams = useCallback((q: string): string[] => {
    const matches = q.match(/\$([a-zA-Z_]\w*)/g) || [];
    const params = [...new Set(matches.map(m => m.slice(1)))];
    // Filter out built-in params
    return params.filter(p => p !== 'userId');
  }, []);

  // ── Auto-detect params when query changes ──
  useEffect(() => {
    const detected = extractParams(query);
    setQueryParams(prev => {
      const next: Record<string, string[]> = {};
      for (const p of detected) {
        next[p] = prev[p] ?? [''];
      }
      return next;
    });
    // Show params panel if there are user params
    // params always visible — no toggle needed
  }, [query, extractParams]);

  // ── Run query ──
  const handleRun = useCallback(async () => {
    const q = query.trim();
    if (!q || isRunning) return;

    // v4: Push to history (deduplicate consecutive)
    setQueryHistory(prev => {
      if (prev[0] === q) return prev;
      const next = [q, ...prev].slice(0, 30);
      historyRef.current = next;
      return next;
    });
    historyIdxRef.current = -1;

    setIsRunning(true);
    setResult(null);

    try {
      const t0 = Date.now();

      // Serialize params: single-value → string, multi-value → comma-separated
      const serializedParams: Record<string, string> = {};
      for (const [k, vals] of Object.entries(queryParams)) {
        const filtered = vals.filter(v => v.trim() !== '');
        serializedParams[k] = filtered.length <= 1 ? (filtered[0] || '') : filtered.join(',');
      }

      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sql-query',
          query: q,
          params: serializedParams,
        }),
      });

      const data = await res.json();
      const elapsed = data.executionTimeMs ?? (Date.now() - t0);

      if (!res.ok || data.error) {
        setResult({ columns: data.columns || [], rows: data.rows || [], rowCount: 0, executionTimeMs: elapsed, error: data.error || `HTTP ${res.status}` });
        return;
      }

      // Handle EXPLAIN ANALYZE plan responses — show as plan in table view
      if (data.plan) {
        setResult({
          columns: [],
          rows: [],
          rowCount: 0,
          executionTimeMs: elapsed,
          plan: data.plan,
          planType: data.planType || 'PostgreSQL',
        });
        return;
      }

      setResult({
        columns: data.columns || [],
        rows: data.rows || [],
        rowCount: data.rowCount ?? (data.rows?.length || 0),
        executionTimeMs: elapsed,
        error: data.error,
        graphData: data.graphData,
      });

      // Notify parent about graph results (for detail panel lookup)
      if (data.graphData && onGraphResult) {
        onGraphResult(data.graphData);
      }
    } catch (err: any) {
      setResult({
        columns: [], rows: [], rowCount: 0, executionTimeMs: 0,
        error: err.message || 'Network error',
      });
    } finally {
      setIsRunning(false);
    }
  }, [query, isRunning, queryParams, onGraphResult]);

  // Keep refs in sync for Monaco keybinding
  // (Ref sync moved after handleUnifiedRun definition below)
  historyRef.current = queryHistory;

  // ── AI natural language → SQL generation ──
  const handleAiGenerate = useCallback(async () => {
    const q = query.trim();
    if (!q || aiLoading) return;

    setAiLoading(true);
    setAiExplanation(null);
    setAiConfidence(null);
    setLastNlQuestion(q);
    setFixAttempts(0);

    try {
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'text2sql',
          question: q,
          selectedNodeId,
          selectedNodeName,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        setResult({
          columns: [], rows: [], rowCount: 0, executionTimeMs: 0,
          error: data.error || 'AI generation failed',
        });
        return;
      }

      // Insert generated SQL into editor
      setQuery(data.sql);
      editorRef.current?.setValue(data.sql);
      setAiExplanation(data.explanation || null);
      setAiConfidence(data.confidence || null);

      // Don't auto-switch view — respect the user's current selection

      // Switch out of AI mode so next ⌘+Enter runs the SQL
      setAiMode(false);
    } catch (err: any) {
      setResult({
        columns: [], rows: [], rowCount: 0, executionTimeMs: 0,
        error: err.message || 'Network error',
      });
    } finally {
      setAiLoading(false);
    }
  }, [query, aiLoading, selectedNodeId, selectedNodeName]);

  // ── Self-healing — fix failed SQL query ──
  const handleAiFix = useCallback(async () => {
    if (!result?.error || fixAttempts >= 2 || aiLoading) return;

    setAiLoading(true);
    try {
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'text2sql-fix',
          question: lastNlQuestion,
          failedSql: query,
          error: result.error,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.error) return;

      setQuery(data.sql);
      editorRef.current?.setValue(data.sql);
      setAiExplanation(data.explanation || 'AI-corrected');
      setFixAttempts(prev => prev + 1);
      setResult(null);
    } catch { /* non-blocking */ }
    finally { setAiLoading(false); }
  }, [result, query, lastNlQuestion, fixAttempts, aiLoading]);

  // ── Unified run — AI or SQL based on mode ──
  const handleUnifiedRun = useCallback(() => {
    if (aiMode) handleAiGenerate();
    else handleRun();
  }, [aiMode, handleAiGenerate, handleRun]);

  // Keep ref in sync — must be after handleUnifiedRun is defined
  handleRunRef.current = handleUnifiedRun;

  // ── v3: Export results as CSV ──
  const exportCSV = useCallback(() => {
    if (!result || result.rows.length === 0) return;
    const header = result.columns.join(',');
    const rows = result.rows.map(row =>
      result.columns.map(col => {
        const val = row[col];
        if (val == null) return '';
        const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
        return str.includes(',') || str.includes('"') || str.includes('\n')
          ? `"${str.replace(/"/g, '""')}"` : str;
      }).join(',')
    );
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `twin-query-${Date.now()}.csv`;
    a.click(); URL.revokeObjectURL(url);
  }, [result]);

  // ── v3: Export results as JSON ──
  const exportJSON = useCallback(() => {
    if (!result) return;
    const exportData = {
      columns: result.columns,
      rows: result.rows,
      rowCount: result.rowCount,
      ...(result.graphData ? { graphData: result.graphData } : {}),
    };
    const json = JSON.stringify(exportData, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `twin-query-${Date.now()}.json`;
    a.click(); URL.revokeObjectURL(url);
  }, [result]);

  // ── Insert template (v3: uses real params) ──
  const insertTemplate = useCallback((tmpl: QueryTemplate) => {
    const sql = tmpl.sql;
    setQuery(sql);
    closeTemplates();

    // Pre-fill params from template + selected node context
    const newParams: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(tmpl.params || {})) {
      newParams[k] = [v];
    }
    if (selectedNodeId && 'nodeId' in newParams) {
      // Strip obj: prefix and ensure we have a clean UUID, not a display name
      let cleanId = selectedNodeId.replace(/^obj:/, '');
      // If it doesn't look like a UUID, it might be a display name — skip pre-fill
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(cleanId)) {
        newParams.nodeId = [cleanId];
      }
    }
    if (selectedNodeName && 'nameA' in newParams) {
      newParams.nameA = [selectedNodeName];
    }
    setQueryParams(newParams);
    // params always visible — no toggle needed

    // Update Monaco editor value
    const editor = editorRef.current;
    if (editor) {
      editor.setValue(sql);
      editor.focus();
    }
  }, [selectedNodeId, selectedNodeName, closeTemplates]);

  // Expose insertTemplate to parent via ref
  useEffect(() => {
    if (insertTemplateRef) insertTemplateRef.current = insertTemplate;
    return () => { if (insertTemplateRef) insertTemplateRef.current = null; };
  }, [insertTemplate, insertTemplateRef]);

  // ── Resize handling ──
  const resizeStartY = useRef<number | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizeStartY.current = e.clientY;
    setIsResizing(true);
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';

    const handleMove = (ev: MouseEvent) => {
      if (resizeStartY.current === null) return;
      const delta = resizeStartY.current - ev.clientY;
      resizeStartY.current = ev.clientY;
      onResize(delta);
    };
    const handleUp = () => {
      resizeStartY.current = null;
      setIsResizing(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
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

  // v10: Filtered rows
  const filteredRows = useMemo(() => {
    if (!result || result.rows.length === 0) return [];
    const filters = Object.entries(columnFilters);
    if (filters.length === 0) return result.rows;
    return result.rows.filter(row =>
      filters.every(([col, f]) => matchesFilter(row[col], f))
    );
  }, [result, columnFilters]);

  // v10: Segmentation data
  const segmentData = useMemo(() => {
    if (!segmentBy || !result) return null;
    const counts = new Map<string, number>();
    const rows = filteredRows.length > 0 || Object.keys(columnFilters).length > 0 ? filteredRows : result.rows;
    for (const row of rows) {
      const val = row[segmentBy];
      const key = val == null ? '(null)' : (typeof val === 'object' ? JSON.stringify(val) : String(val));
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [segmentBy, result, filteredRows, columnFilters]);

  // v10: Reset filters when query result changes
  useEffect(() => {
    setColumnFilters({});
    setFilterOpen(null);
    setSegmentBy(null);
    setEditingCell(null);
    setSelectedRows(new Set());
    setBulkOpen(false);
  }, [result]);

  // v11: Detect if results are editable Object rows
  // Editable when result has "id" column (Object UUID) — the row must contain
  // an Object identifier to know what to update.
  const isEditable = useMemo(() => {
    if (!result || result.rows.length === 0) return false;
    // Editable only when results are individual object rows (have id + name, no aggregations)
    const cols = result.columns;
    const hasId = cols.includes('id');
    const hasAggregation = cols.some(c => /count|sum|avg|degree|coverage|instances|links|link_count|usage_count|geo_count/i.test(c));
    return hasId && !hasAggregation;
  }, [result]);

  // v11: System columns that cannot be edited inline
  const SYSTEM_COLS = useMemo(() => new Set([
    'id', 'objectTypeId', 'syncGen', 'lastSyncAt', 'userId',
    'primaryKey', 'primary_key', 'source_refs', 'propertiesJson',
    'embedding', 'embeddingAt', 'location',
  ]), []);

  const isColEditable = useCallback((col: string) => {
    return isEditable && !SYSTEM_COLS.has(col);
  }, [isEditable, SYSTEM_COLS]);

  // v11: Save single cell edit
  const handleCellSave = useCallback(async (rowIdx: number, col: string, newValue: string) => {
    if (!result) return;
    const row = filteredRows[rowIdx];
    if (!row) return;
    const objectId = row.id;
    if (!objectId) return;

    const cellKey = `${rowIdx}:${col}`;
    setSavingCells(prev => new Set(prev).add(cellKey));

    try {
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update-properties',
          objectId,
          ...(col === 'name' ? { name: newValue } : { patch: { [col]: newValue || null } }),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error('Cell save failed:', data.error);
        return;
      }

      // Optimistic update in the result
      setResult(prev => {
        if (!prev) return prev;
        const newRows = prev.rows.map((r, i) => {
          // Find the actual row index in unfiltered results
          if (r.id === objectId) {
            return { ...r, [col]: newValue || null };
          }
          return r;
        });
        return { ...prev, rows: newRows };
      });
    } catch (err) {
      console.error('Cell save error:', err);
    } finally {
      setSavingCells(prev => {
        const next = new Set(prev);
        next.delete(cellKey);
        return next;
      });
      setEditingCell(null);
    }
  }, [result, filteredRows]);

  // v11: Bulk update
  const handleBulkUpdate = useCallback(async () => {
    if (!result || selectedRows.size === 0 || !bulkProp.trim()) return;

    const objectIds = [...selectedRows]
      .map(i => filteredRows[i]?.id)
      .filter(Boolean) as string[];

    if (objectIds.length === 0) return;

    setBulkOpen(false);
    // Mark all selected as saving
    const cellKeys = [...selectedRows].map(i => `${i}:${bulkProp}`);
    setSavingCells(prev => {
      const next = new Set(prev);
      cellKeys.forEach(k => next.add(k));
      return next;
    });

    try {
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update-properties',
          objectIds,
          ...(bulkProp === 'name'
            ? { name: bulkValue }
            : { patch: { [bulkProp]: bulkValue || null } }),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error('Bulk update failed:', data.error);
        return;
      }

      // Optimistic update
      const idSet = new Set(objectIds);
      setResult(prev => {
        if (!prev) return prev;
        const newRows = prev.rows.map(r => {
          if (idSet.has(r.id)) {
            return { ...r, [bulkProp]: bulkValue || null };
          }
          return r;
        });
        return { ...prev, rows: newRows };
      });

      setSelectedRows(new Set());
      setBulkProp('');
      setBulkValue('');
    } catch (err) {
      console.error('Bulk update error:', err);
    } finally {
      setSavingCells(prev => {
        const next = new Set(prev);
        cellKeys.forEach(k => next.delete(k));
        return next;
      });
    }
  }, [result, selectedRows, filteredRows, bulkProp, bulkValue]);

  return (
    <div className={css.panel} style={{ height }}>
      {/* Resize handle */}
      <div className={`${css.resizeHandle} ${isResizing ? css.resizeHandleActive : ''}`} onMouseDown={handleResizeStart}>
        <div className={css.resizeGrip} />
      </div>

      {/* Header */}
      <div className={css.header}>
        {/* Mode switch: SQL ↔ AI */}
        <div className={css.modeSwitch}>
          <button
            className={`${css.modeBtn} ${!aiMode ? css.modeBtnActive : ''}`}
            onClick={() => { if (aiMode) { setAiMode(false); setAiExplanation(null); setAiConfidence(null); } }}
          >
            {renderIconByName('code', 12)} SQL
          </button>
          <button
            className={`${css.modeBtn} ${aiMode ? css.modeBtnActive : ''}`}
            onClick={() => { if (!aiMode) { setAiMode(true); setAiExplanation(null); setAiConfidence(null); setQuery(''); editorRef.current?.setValue(''); editorRef.current?.focus(); } }}
          >
            {renderIconByName('lightning', 12)} AI
          </button>
        </div>

        {/* Result view tabs */}
        <div className={css.tabs}>
          <button className={`${css.tab} ${resultView === 'table' ? css.tabActive : ''}`} onClick={() => setResultView('table')}>
            {renderIconByName('th', 10)} Table
          </button>
          <button className={`${css.tab} ${resultView === 'graph' ? css.tabActive : ''}`} onClick={() => setResultView('graph')}>
            {renderIconByName('graph', 10)} Graph
          </button>
        </div>

        <div className={css.headerRight}>
          {result && !result.error && (
            <span className={css.stats}>
              {result.planType
                ? `${result.planType.toUpperCase()} plan`
                : `${result.rowCount} rows · ${result.executionTimeMs}ms`}
            </span>
          )}

          {result && !result.error && result.rows.length > 0 && (
            <>
              <button className={css.templateBtn} onClick={exportCSV} title="Export CSV">
                {renderIconByName('export', 10)} CSV
              </button>
              <button className={css.templateBtn} onClick={exportJSON} title="Export JSON">
                {renderIconByName('export', 10)} JSON
              </button>
            </>
          )}

          <button
            className={`${css.runBtn} ${(isRunning || aiLoading) ? css.runBtnDisabled : ''}`}
            onClick={handleUnifiedRun}
            disabled={isRunning || aiLoading}
          >
            {(isRunning || aiLoading) ? (
              <div className={css.spinner} />
            ) : (
              <svg width="10" height="12" viewBox="0 0 10 12" fill="#1e1e2e">
                <path d="M0 0v12l10-6z" />
              </svg>
            )}
            {aiMode ? 'Generate' : 'Run'}
          </button>

          <button className={css.closeBtn} onClick={onClose} title="Close console">×</button>
        </div>
      </div>

      {/* v5: AI explanation badge */}
      {aiExplanation && (
        <div className={css.aiBadge}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M5 3l6 5-6 5" />
          </svg>
          <span className={css.aiBadgeText}>{aiExplanation}</span>
          {aiConfidence && (
            <span className={`${css.aiConfidence} ${css[`aiConf_${aiConfidence}`] || ''}`}>
              {aiConfidence}
            </span>
          )}
          <button className={css.aiBadgeDismiss} onClick={() => setAiExplanation(null)}>×</button>
        </div>
      )}

      {/* Body: Toolbar + Editor + Results */}
      <div className={css.body}>
        {/* Vertical toolbar */}
        <div className={css.editorToolbar}>
          <button
            className={`${css.toolbarBtn} ${showTemplates ? css.toolbarBtnActive : ''}`}
            onClick={toggleTemplates}
            title="Templates"
          >
            {renderIconByName('search-template', 15)}
          </button>

          <button
            className={`${css.toolbarBtn} ${showJoinBuilder ? css.toolbarBtnActive : ''}`}
            onClick={() => setShowJoinBuilder(p => !p)}
            title="Cross-type join builder"
          >
            {renderIconByName('inner-join', 15)}
          </button>

          <button
            className={`${css.toolbarBtn} ${showHistory ? css.toolbarBtnActive : ''}`}
            onClick={() => setShowHistory(p => !p)}
            title="Query history (⌘↑/↓)"
          >
            {renderIconByName('history', 15)}
          </button>

          {/* History dropdown */}
          {showHistory && queryHistory.length > 0 && (
            <div className={css.historyPanel}>
              {queryHistory.map((h, i) => (
                <button
                  key={i}
                  className={css.historyItem}
                  onClick={() => {
                    setQuery(h);
                    editorRef.current?.setValue(h);
                    editorRef.current?.focus();
                    setShowHistory(false);
                  }}
                  title={h}
                >
                  <span className={css.historyIdx}>{i + 1}</span>
                  <span className={css.historyText}>{h.replace(/\n/g, ' ').slice(0, 80)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Editor */}
        <div className={css.editorPane}>
          {/* Params panel — always visible when params exist */}
          {Object.keys(queryParams).length > 0 && (
            <div className={css.paramsPanel}>
              {Object.entries(queryParams).map(([key, values]) => (
                <div key={key} className={css.paramGroup}>
                  <span className={css.paramKey}>${key}</span>
                  <div className={css.paramValues}>
                    {values.map((val, i) => (
                      <div key={i} className={css.paramValueRow}>
                        <input
                          className={css.paramInput}
                          value={val}
                          onChange={e => setQueryParams(prev => {
                            const arr = [...(prev[key] || [''])];
                            arr[i] = e.target.value;
                            return { ...prev, [key]: arr };
                          })}
                          placeholder={key === 'nodeId' ? (selectedNodeId?.replace(/^obj:/, '') || `name or UUID ${i + 1}`) : `${key} ${values.length > 1 ? i + 1 : ''}`}
                          spellCheck={false}
                        />
                        {values.length > 1 && (
                          <button className={css.paramRemove} onClick={() => setQueryParams(prev => {
                            const arr = (prev[key] || ['']).filter((_, j) => j !== i);
                            return { ...prev, [key]: arr.length ? arr : [''] };
                          })}>×</button>
                        )}
                      </div>
                    ))}
                    <button className={css.paramAdd} onClick={() => setQueryParams(prev => ({
                      ...prev, [key]: [...(prev[key] || ['']), ''],
                    }))}>+</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className={css.editorBody}>
            {/* v5: NL placeholder — visible when AI mode is on and editor is empty */}
            {aiMode && !query.trim() && (
              <div className={css.aiPlaceholder} onClick={() => editorRef.current?.focus()}>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round">
                  <path d="M5 3l6 5-6 5" />
                </svg>
                Ask in natural language.
              </div>
            )}
            <Editor
              theme={isDark ? 'twin-sql-dark' : 'twin-sql-light'}
              defaultLanguage="pgsql"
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
                // v3: Enable suggest on trigger characters
                suggestOnTriggerCharacters: true,
                quickSuggestions: { other: true, comments: false, strings: true },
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
          <div className={`${css.resultsBody} ${resultView === 'graph' ? css.resultsBodyGraph : css.resultsBodyTable}`}>

            {/* EXPLAIN plan — shown inline when result has plan data */}
            {result?.plan && (
              <PlanTree plan={result.plan} isProfile={!!result.plan?.['Actual Rows'] || !!result.plan?.['Actual Total Time']} />
            )}

            {/* ═══════════════════════════════════════════════════
                GRAPH VIEW — Mini NVL canvas in results pane
                ═══════════════════════════════════════════════════ */}
            {resultView === 'graph' && (
              <>
                {!result && !isRunning && (
                  <div className={css.empty}>
                    <span className={css.emptyIcon}>{renderIconByName('graph', 28, '#45475a')}</span>
                    <div className={css.emptyTitle}>Graph results appear here</div>
                    <div className={css.emptyDesc}>Switch to Table to write and run a query first</div>
                  </div>
                )}
                {isRunning && (
                  <div className={css.empty}>
                    <div className={css.spinner} />
                    <div style={{ color: '#6c7086', fontSize: 11 }}>Executing…</div>
                  </div>
                )}
                {result?.error && (
                  <div className={css.error}>
                    {result.error}
                    {lastNlQuestion && fixAttempts < 2 && (
                      <button className={css.fixBtn} onClick={handleAiFix} disabled={aiLoading}>
                        {aiLoading ? "Fixing..." : "Fix with AI"}
                      </button>
                    )}
                  </div>
                )}
                {result && !result.error && (() => {
                  if (!graphDataForCanvas) return (
                    <div className={css.empty}>
                      <div className={css.emptyTitle}>No data to visualize</div>
                      <div className={css.emptyDesc}>Run a query to see results as graph nodes.</div>
                    </div>
                  );

                  return (
                    <GraphResultCanvas
                      graphData={graphDataForCanvas}
                      isDark={isDark}
                      typeColorMap={typeColorMap}
                      typeCamoMap={typeCamoMap}
                      onNodeSelect={onNodeSelect}
                      onQueryFromNode={(nodeId, nodeName) => {
                        const rawId = nodeId.replace(/^obj:/, '');
                        const q = `-- Neighbors of "${nodeName}"\nSELECT o.name AS source, o.id AS source_id,\n       lt.display_name AS link_type,\n       o2.name AS neighbor, o2.id AS target_id\nFROM object_links ol\nJOIN objects o ON ol.source_object_id = o.id\nJOIN objects o2 ON ol.target_object_id = o2.id\nLEFT JOIN link_types lt ON ol.link_type_id = lt.id\nWHERE ol.source_object_id = '${rawId}'\n   OR ol.target_object_id = '${rawId}'\nLIMIT 50`;
                        setQuery(q);
                        if (editorRef.current) {
                          editorRef.current.setValue(q);
                          editorRef.current.focus();
                        }
                      }}
                    />
                  );
                })()}
              </>
            )}

            {/* Table view */}
            {resultView === 'table' && (
              <>
                {!result && !isRunning && (
                  <div className={css.empty}>
                    <span className={css.emptyIcon}>{renderIconByName('th', 28, '#45475a')}</span>
                    <div className={css.emptyTitle}>Query your digital twin</div>
                    <div className={css.emptyDesc}>Write SQL and press Cmd+Enter</div>
                  </div>
                )}

                {isRunning && (
                  <div className={css.empty}>
                    <div className={css.spinner} />
                    <div style={{ color: '#6c7086', fontSize: 11 }}>Executing…</div>
                  </div>
                )}

                {result?.error && (
                  <div className={css.error}>
                    {result.error}
                    {lastNlQuestion && fixAttempts < 2 && (
                      <button className={css.fixBtn} onClick={handleAiFix} disabled={aiLoading}>
                        {aiLoading ? "Fixing..." : "Fix with AI"}
                      </button>
                    )}
                  </div>
                )}

                {result && !result.error && result.rows.length === 0 && (
                  <div className={css.success}>Query executed. No rows returned.</div>
                )}

                {result && !result.error && result.rows.length > 0 && (
                  <>

                    {/* v11: Bulk edit bar */}
                    {isEditable && selectedRows.size > 0 && (
                      <div className={css.bulkBar}>
                        <span className={css.bulkCount}>{selectedRows.size} selected</span>
                        {!bulkOpen ? (
                          <button className={css.bulkBtn} onClick={() => setBulkOpen(true)}>
                            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                              <path d="M11 1.5l3.5 3.5M3 13l-1 4 4-1L14 8l-3.5-3.5L3 13z" />
                            </svg>
                            Set property
                          </button>
                        ) : (
                          <div className={css.bulkForm}>
                            <input
                              className={css.bulkInput}
                              value={bulkProp}
                              onChange={e => setBulkProp(e.target.value)}
                              placeholder="property"
                              spellCheck={false}
                              autoFocus
                            />
                            <span className={css.bulkEq}>=</span>
                            <input
                              className={css.bulkInput}
                              value={bulkValue}
                              onChange={e => setBulkValue(e.target.value)}
                              placeholder="value"
                              spellCheck={false}
                              onKeyDown={e => { if (e.key === 'Enter') handleBulkUpdate(); if (e.key === 'Escape') setBulkOpen(false); }}
                            />
                            <button className={css.bulkApply} onClick={handleBulkUpdate} disabled={!bulkProp.trim()}>
                              Apply
                            </button>
                            <button className={css.bulkCancel} onClick={() => setBulkOpen(false)}>×</button>
                          </div>
                        )}
                        <button
                          className={css.bulkClear}
                          onClick={() => setSelectedRows(new Set())}
                        >
                          Deselect
                        </button>
                      </div>
                    )}

                    {/* Table */}
                    <table className={css.table}>
                      <thead>
                        <tr>
                          {/* v11: Select-all checkbox */}
                          {isEditable && (
                            <th style={{ width: 28, textAlign: 'center', padding: '0 4px' }}>
                              <input
                                type="checkbox"
                                className={css.rowCheckbox}
                                checked={selectedRows.size === filteredRows.length && filteredRows.length > 0}
                                onChange={e => {
                                  if (e.target.checked) {
                                    setSelectedRows(new Set(filteredRows.map((_, i) => i)));
                                  } else {
                                    setSelectedRows(new Set());
                                  }
                                }}
                              />
                            </th>
                          )}
                          <th style={{ width: 32, textAlign: 'center', color: '#45475a' }}>#</th>
                          {result.columns.map(col => (
                            <th key={col}>
                              {col}
                              {col in columnFilters && (
                                <span className={css.thFilterIcon}>
                                  <svg width="8" height="8" viewBox="0 0 16 16" fill="currentColor">
                                    <polygon points="1,2 15,2 9,9 9,14 7,14 7,9" />
                                  </svg>
                                </span>
                              )}
                              {isColEditable(col) && (
                                <span className={css.thEditIcon} title="Editable — double-click a cell">
                                  <svg width="7" height="7" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                                    <path d="M11 1.5l3.5 3.5M3 13l-1 4 4-1L14 8l-3.5-3.5L3 13z" />
                                  </svg>
                                </span>
                              )}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRows.map((row, i) => (
                          <tr key={i} className={selectedRows.has(i) ? css.rowSelected : undefined}>
                            {/* v11: Row checkbox */}
                            {isEditable && (
                              <td style={{ textAlign: 'center', padding: '0 4px' }}>
                                <input
                                  type="checkbox"
                                  className={css.rowCheckbox}
                                  checked={selectedRows.has(i)}
                                  onChange={e => {
                                    setSelectedRows(prev => {
                                      const next = new Set(prev);
                                      if (e.target.checked) next.add(i); else next.delete(i);
                                      return next;
                                    });
                                  }}
                                />
                              </td>
                            )}
                            <td style={{ textAlign: 'center', color: '#45475a' }}>{i + 1}</td>
                            {result.columns.map(col => {
                              const cellKey = `${i}:${col}`;
                              const isSaving = savingCells.has(cellKey);
                              const isEditing = editingCell?.rowIdx === i && editingCell?.col === col;
                              const editable = isColEditable(col);

                              if (isEditing) {
                                return (
                                  <td key={col} className={css.cellEditing}>
                                    <input
                                      className={css.cellInput}
                                      value={editValue}
                                      onChange={e => setEditValue(e.target.value)}
                                      onKeyDown={e => {
                                        if (e.key === 'Enter') handleCellSave(i, col, editValue);
                                        if (e.key === 'Escape') setEditingCell(null);
                                      }}
                                      onBlur={() => handleCellSave(i, col, editValue)}
                                      autoFocus
                                      spellCheck={false}
                                    />
                                  </td>
                                );
                              }

                              return (
                                <td
                                  key={col}
                                  title={row[col] != null ? String(row[col]) : ''}
                                  className={`${editable ? css.cellEditable : ''} ${isSaving ? css.cellSaving : ''}`}
                                  onDoubleClick={editable ? () => {
                                    setEditingCell({ rowIdx: i, col });
                                    setEditValue(row[col] != null ? String(row[col]) : '');
                                  } : undefined}
                                  onContextMenu={e => {
                                    e.preventDefault();
                                    setCellCtx({ x: e.clientX, y: e.clientY, rowIdx: i, col, row });
                                  }}
                                >
                                  {isSaving ? (
                                    <span className={css.cellSavingIndicator}>
                                      <span className={css.cellSpinner} />
                                    </span>
                                  ) : null}
                                  {row[col] != null
                                    ? (typeof row[col] === 'object' ? JSON.stringify(row[col]) : String(row[col]))
                                    : <span style={{ color: '#45475a', fontStyle: 'italic' }}>NULL</span>
                                  }
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {Object.keys(columnFilters).length > 0 && filteredRows.length === 0 && (
                      <div className={css.success}>No rows match the current filters.</div>
                    )}

                    {/* ── Cell context menu (portal) ── */}
                    {cellCtx && createPortal(
                      <CellContextMenu
                        x={cellCtx.x} y={cellCtx.y}
                        cellValue={cellCtx.row[cellCtx.col]}
                        row={cellCtx.row}
                        col={cellCtx.col}
                        hasId={!!cellCtx.row.id}
                        isEditable={isColEditable(cellCtx.col)}
                        onCopyCell={() => {
                          const val = cellCtx.row[cellCtx.col];
                          navigator.clipboard.writeText(val == null ? '' : typeof val === 'object' ? JSON.stringify(val) : String(val));
                        }}
                        onCopyRow={() => navigator.clipboard.writeText(JSON.stringify(cellCtx.row, null, 2))}
                        onFilter={() => {
                          const val = cellCtx.row[cellCtx.col];
                          setColumnFilters(prev => ({ ...prev, [cellCtx.col]: { op: 'eq' as FilterOp, value: val == null ? '' : String(val) } }));
                        }}
                        onInspect={() => {
                          const id = cellCtx.row.id;
                          if (id) onNodeSelect?.(String(id));
                        }}
                        onFindNeighbors={() => {
                          const id = String(cellCtx.row.id || '').replace(/^obj:/, '');
                          const name = cellCtx.row.name || cellCtx.row.source || id.slice(0, 12);
                          const q = `-- Neighbors of "${name}"\nSELECT o.name AS source, o.id AS source_id,\n       lt.display_name AS link_type,\n       o2.name AS neighbor, o2.id AS target_id\nFROM object_links ol\nJOIN objects o ON ol.source_object_id = o.id\nJOIN objects o2 ON ol.target_object_id = o2.id\nLEFT JOIN link_types lt ON ol.link_type_id = lt.id\nWHERE ol.user_id = $userId\n  AND (ol.source_object_id = '${id}'\n       OR ol.target_object_id = '${id}')\nLIMIT 50`;
                          setQuery(q);
                          editorRef.current?.setValue(q);
                        }}
                        onEditCell={() => {
                          setEditingCell({ rowIdx: cellCtx.rowIdx, col: cellCtx.col });
                          setEditValue(cellCtx.row[cellCtx.col] != null ? String(cellCtx.row[cellCtx.col]) : '');
                        }}
                        onClose={() => setCellCtx(null)}
                      />,
                      document.body,
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {/* Cross-Type Join Builder overlay */}
      {showJoinBuilder && (
        <CrossTypeJoinBuilder
          onGenerate={(sql, params) => {
            setQuery(sql);
            editorRef.current?.setValue(sql);
            const arrParams: Record<string, string[]> = {};
            for (const [k, v] of Object.entries(params)) arrParams[k] = [v];
            setQueryParams(arrParams);
            setShowJoinBuilder(false);
            editorRef.current?.focus();
          }}
          onClose={() => setShowJoinBuilder(false)}
        />
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════
// GRAPH RESULT CANVAS — Mini NVL renderer for query results
//
// v3.1: Nodes are draggable. Node click selects in the MAIN Twin
// DetailPanel (via onNodeSelect prop), not an internal inspector.
// Scroll-wheel zoom. Right-click context menu for explore/dismiss.
// ══════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════
// CELL CONTEXT MENU — Right-click menu for table cells
// ══════════════════════════════════════════════════════════════════

function CellContextMenu({ x, y, cellValue, row, col, hasId, isEditable, onCopyCell, onCopyRow, onFilter, onInspect, onFindNeighbors, onEditCell, onClose }: {
  x: number; y: number;
  cellValue: any; row: Record<string, any>; col: string;
  hasId: boolean; isEditable: boolean;
  onCopyCell: () => void; onCopyRow: () => void;
  onFilter: () => void;
  onInspect: () => void; onFindNeighbors: () => void;
  onEditCell: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const handleKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => { document.removeEventListener('mousedown', handleClick); document.removeEventListener('keydown', handleKey); };
  }, [onClose]);

  const itemCount = 2 + 1 + (hasId ? 2 : 0) + (isEditable ? 1 : 0);
  const menuHeight = itemCount * 32 + 32;
  const flipUp = y + menuHeight > window.innerHeight - 8;

  const style: React.CSSProperties = {
    position: 'fixed',
    left: Math.min(x, window.innerWidth - 220),
    top: flipUp ? undefined : y,
    bottom: flipUp ? window.innerHeight - y : undefined,
    zIndex: 10002,
    minWidth: 200,
    padding: 4,
    background: '#1a1a22',
    border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 8,
    boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
    display: 'flex',
    flexDirection: 'column' as const,
  };

  const itemStyle: React.CSSProperties = {
    display: 'flex', alignItems: 'center', gap: 8,
    padding: '6px 10px', border: 'none', background: 'none',
    borderRadius: 4, fontSize: 12, fontWeight: 500,
    color: '#cdd6f4', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left' as const,
  };

  const sepStyle: React.CSSProperties = { height: 1, margin: '3px 8px', background: 'rgba(255,255,255,0.06)' };

  return (
    <div ref={ref} style={style}>
      <button style={itemStyle} onMouseOver={e => (e.currentTarget.style.background = 'rgba(137,180,250,0.08)')} onMouseOut={e => (e.currentTarget.style.background = 'none')} onClick={() => { onCopyCell(); onClose(); }}>
        {renderIconByName('duplicate', 13, '#8b8b9e')} Copy cell
      </button>
      <button style={itemStyle} onMouseOver={e => (e.currentTarget.style.background = 'rgba(137,180,250,0.08)')} onMouseOut={e => (e.currentTarget.style.background = 'none')} onClick={() => { onCopyRow(); onClose(); }}>
        {renderIconByName('clipboard', 13, '#8b8b9e')} Copy row as JSON
      </button>
      <div style={sepStyle} />
      <button style={itemStyle} onMouseOver={e => (e.currentTarget.style.background = 'rgba(137,180,250,0.08)')} onMouseOut={e => (e.currentTarget.style.background = 'none')} onClick={() => { onFilter(); onClose(); }}>
        {renderIconByName('filter', 13, '#8b8b9e')} Filter: {col} = {cellValue != null ? String(cellValue).slice(0, 20) : 'NULL'}
      </button>
      {hasId && (
        <>
          <div style={sepStyle} />
          <button style={itemStyle} onMouseOver={e => (e.currentTarget.style.background = 'rgba(137,180,250,0.08)')} onMouseOut={e => (e.currentTarget.style.background = 'none')} onClick={() => { onInspect(); onClose(); }}>
            {renderIconByName('info-sign', 13, '#8b8b9e')} Inspect in Twin
          </button>
          <button style={itemStyle} onMouseOver={e => (e.currentTarget.style.background = 'rgba(137,180,250,0.08)')} onMouseOut={e => (e.currentTarget.style.background = 'none')} onClick={() => { onFindNeighbors(); onClose(); }}>
            {renderIconByName('search-around', 13, '#8b8b9e')} Find neighbors
          </button>
        </>
      )}
      {isEditable && (
        <>
          <div style={sepStyle} />
          <button style={itemStyle} onMouseOver={e => (e.currentTarget.style.background = 'rgba(137,180,250,0.08)')} onMouseOut={e => (e.currentTarget.style.background = 'none')} onClick={() => { onEditCell(); onClose(); }}>
            {renderIconByName('edit', 13, '#8b8b9e')} Edit cell
          </button>
        </>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════
// GRAPH RESULT CANVAS — Mini NVL canvas in results pane
// ══════════════════════════════════════════════════════════════════

function GraphResultCanvas({ graphData, isDark, typeColorMap, typeCamoMap, onNodeSelect, onQueryFromNode }: {
  graphData: NonNullable<QueryResult['graphData']>;
  isDark: boolean;
  typeColorMap?: Map<string, string>;
  typeCamoMap?: Map<string, string>;
  onNodeSelect?: (nodeId: string | null) => void;
  onQueryFromNode: (nodeId: string, nodeName: string) => void;
}) {
  const nvlRef = useRef<NVLClass>(null);
  const [ctxMenu, setCtxMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);

  // ── Convert graphData to NVL format (resolve real ObjectType colors) ──
  const nvlNodes = useMemo<NvlNode[]>(() =>
    graphData.nodes.map(n => {
      // Resolve color: API-enriched color → typeColorMap by object_type_id → typeColorMap by node id → fallback
      const otId = n.properties?.object_type_id || n.properties?.objectTypeId;
      const caption = n.displayName || n.properties?.name || n.label;
      const rawColor = n.properties?.color
        || (otId && typeColorMap?.get(otId))
        || typeColorMap?.get(n.id)
        || typeColorMap?.get(caption.toLowerCase())
        || typeColorMap?.get(n.label.toLowerCase())
        || labelColor(n.label);
      const color = resolveColor(rawColor);
      // Camo overlay: lookup by object_type_id, node id, or name
      const camoKey = n.properties?.colorPattern
        || (otId && typeCamoMap?.get(otId))
        || typeCamoMap?.get(n.id)
        || typeCamoMap?.get(caption.toLowerCase())
        || typeCamoMap?.get(n.label.toLowerCase());
      const camoHtml = camoKey ? createCamoHtmlOverlay(camoKey, caption) : undefined;
      return {
        id: n.id,
        caption,
        color,
        size: 30,
        pinned: false,
        ...(camoHtml ? { html: camoHtml } : {}),
      };
    }),
  [graphData.nodes, typeColorMap, typeCamoMap]);

  const nvlRels = useMemo<NvlRelationship[]>(() =>
    graphData.edges.map(e => ({
      id: e.id,
      from: e.from,
      to: e.to,
      color: isDark ? 'rgba(160,170,185,0.35)' : 'rgba(100,110,125,0.3)',
      width: 1.2,
      caption: e.caption || '',
    })),
  [graphData.edges, isDark]);

  // ── NVL config ──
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
    onNodeClick: (n: NvlNode) => {
      onNodeSelect?.(n.id);
      setCtxMenu(null);
    },
    onCanvasClick: () => {
      onNodeSelect?.(null);
      setCtxMenu(null);
    },
    onNodeDoubleClick: (n: NvlNode) => {
      const node = graphData.nodes.find(gn => gn.id === n.id);
      if (node) onQueryFromNode(node.id, node.properties.name || node.label);
    },
    onNodeRightClick: (n: NvlNode, _: any, e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setCtxMenu({ nodeId: n.id, x: e.clientX, y: e.clientY });
    },
    onCanvasRightClick: () => setCtxMenu(null),
    // v3.1: Drag nodes — pin them in place after dragging
    onDrag: (ns: NvlNode[]) => {
      for (const n of ns) nvlRef.current?.pinNode(n.id);
    },
    onPan: true,  
onZoom: true,  
onMultiSelect: true,
  }), [graphData.nodes, onQueryFromNode, onNodeSelect]);

  // Close context menu on outside click
  useEffect(() => {
    if (!ctxMenu) return;
    const handler = () => setCtxMenu(null);
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [ctxMenu]);

  // ── Context menu data ──
  const ctxNode = useMemo(() => {
    if (!ctxMenu) return null;
    // Try exact match first, then partial match (NVL may use internal element IDs)
    return graphData.nodes.find(n => n.id === ctxMenu.nodeId)
      || graphData.nodes.find(n => ctxMenu.nodeId.includes(n.id) || n.id.includes(ctxMenu.nodeId))
      || { id: ctxMenu.nodeId, label: 'Node', displayName: ctxMenu.nodeId, properties: { name: ctxMenu.nodeId } };
  }, [ctxMenu, graphData.nodes]);
  const ctxNodeEdges = ctxMenu
    ? graphData.edges.filter(e => e.from === ctxMenu.nodeId || e.to === ctxMenu.nodeId)
    : [];

  // ── Actions ──
  const handleFit = useCallback(() => {
    if (nvlRef.current && nvlNodes.length > 0) nvlRef.current.fit(nvlNodes.map(n => n.id));
  }, [nvlNodes]);

  const handleZoomIn = useCallback(() => {
    if (nvlRef.current) nvlRef.current.setZoom((nvlRef.current as any).getScale?.() * 1.3 || 1.3);
  }, []);

  const handleZoomOut = useCallback(() => {
    if (nvlRef.current) nvlRef.current.setZoom((nvlRef.current as any).getScale?.() * 0.7 || 0.7);
  }, []);

  const handleFitNode = useCallback((nodeId: string) => {
    const neighborIds = graphData.edges
      .filter(e => e.from === nodeId || e.to === nodeId)
      .map(e => e.from === nodeId ? e.to : e.from);
    nvlRef.current?.fit([nodeId, ...neighborIds]);
  }, [graphData.edges]);

  return (
    <div className={css.graphCanvas} onContextMenu={e => e.preventDefault()}>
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

      {/* ── Context menu (right-click) ── */}
      {ctxMenu && ctxNode && (
        <div
          className={css.ctxMenu}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={e => e.stopPropagation()}
        >
          {/* Inspect properties */}
          <button className={css.ctxMenuItem} onClick={() => {
            onNodeSelect?.(ctxMenu.nodeId);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
            </svg>
            Inspect properties
          </button>

          {/* Expand: query neighbors */}
          <button className={css.ctxMenuItem} onClick={() => {
            onQueryFromNode(ctxNode.id, ctxNode.properties.name || ctxNode.label);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" />
              <line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
            </svg>
            Expand neighbors
          </button>

          {/* Focus: fit this node + neighbors */}
          <button className={css.ctxMenuItem} onClick={() => {
            handleFitNode(ctxMenu.nodeId);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <circle cx="6" cy="12" r="3" /><circle cx="18" cy="6" r="3" /><circle cx="18" cy="18" r="3" />
              <path d="M8.5 10.5L15.5 7.5M8.5 13.5L15.5 16.5" />
            </svg>
            Focus neighborhood
          </button>

          <div className={css.ctxMenuSep} />

          {/* Dismiss */}
          <button className={css.ctxMenuItem} onClick={() => {
            nvlRef.current?.removeNodesWithIds([ctxMenu.nodeId]);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
            Dismiss
          </button>

          {/* Unpin */}
          <button className={css.ctxMenuItem} onClick={() => {
            nvlRef.current?.unPinNode([ctxMenu.nodeId]);
            setCtxMenu(null);
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M12 17v5M9.5 14.4l-5 5M14.5 14.4l5 5" />
              <path d="M6 11a6 6 0 0112 0c0 3-3 5-6 8-3-3-6-5-6-8z" />
            </svg>
            Unpin
          </button>

          {/* Relationship preview */}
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
                    <span className={css.ctxMenuRelType}>{e.caption || 'LINKED_TO'}</span>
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

      {/* ── Floating toolbar — lower-right corner ── */}
      <div className={css.graphToolbar}>
        <button className={css.graphToolbarBtn} onClick={handleZoomIn} title="Zoom in">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="11" y1="8" x2="11" y2="14" /><line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        <button className={css.graphToolbarBtn} onClick={handleZoomOut} title="Zoom out">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" /><line x1="8" y1="11" x2="14" y2="11" />
          </svg>
        </button>
        <button className={css.graphToolbarBtn} onClick={handleFit} title="Fit all nodes">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <polyline points="15 3 21 3 21 9" /><polyline points="9 21 3 21 3 15" /><line x1="21" y1="3" x2="14" y2="10" /><line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        </button>
        <div className={css.graphToolbarSep} />
        <button className={css.graphToolbarBtn} onClick={() => nvlRef.current?.fit(nvlNodes.map(n => n.id))} title="Re-run layout">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M21 2v6h-6" /><path d="M3 12a9 9 0 0115-6.7L21 8" /><path d="M3 22v-6h6" /><path d="M21 12a9 9 0 01-15 6.7L3 16" />
          </svg>
        </button>
        <div className={css.graphToolbarStats}>
          <span>{graphData.nodes.length}n</span>
          <span className={css.graphToolbarStatSep}>·</span>
          <span>{graphData.edges.length}e</span>
        </div>
      </div>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════
// PLAN TREE — v3: EXPLAIN / PROFILE execution plan visualization
//
// Renders the PostgreSQL query plan as a collapsible tree with operator
// types, estimated/actual rows, and db hits (for PROFILE).
// ══════════════════════════════════════════════════════════════════

function PlanTree({ plan, isProfile }: { plan: PlanNode; isProfile: boolean }) {
  // Normalize PG EXPLAIN JSON into our PlanNode shape
  const normalized = useMemo(() => normalizePgPlan(plan), [plan]);
  return (
    <div style={{ padding: '8px 12px', overflow: 'auto', height: '100%', fontFamily: "'SF Mono', 'Fira Code', monospace", fontSize: 11 }}>
      <div style={{ marginBottom: 8, color: '#6c7086', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
        {isProfile ? 'EXPLAIN ANALYZE' : 'EXPLAIN'} Plan
      </div>
      <PlanNodeRow node={normalized} depth={0} isProfile={isProfile} />
    </div>
  );
}

/** Normalize PostgreSQL EXPLAIN (FORMAT JSON) plan node into a flat shape */
function normalizePgPlan(raw: any): PlanNode {
  if (!raw) return { operatorType: 'Unknown', rows: null, estRows: null, children: [] } as any;
  const nodeType = raw['Node Type'] || raw.operatorType || 'Unknown';
  const relation = raw['Relation Name'] || raw['Index Name'] || '';
  const label = relation ? `${nodeType} on ${relation}` : nodeType;
  return {
    operatorType: label,
    rows: raw['Actual Rows'] ?? raw.rows ?? null,
    estRows: raw['Plan Rows'] ?? raw.estRows ?? null,
    children: (raw.Plans || raw.children || []).map(normalizePgPlan),
    // Extra PG fields for display
    'Total Cost': raw['Total Cost'],
    'Startup Cost': raw['Startup Cost'],
    'Actual Total Time': raw['Actual Total Time'],
    'Filter': raw['Filter'],
    'Join Type': raw['Join Type'],
    'Hash Cond': raw['Hash Cond'],
    'Index Cond': raw['Index Cond'],
  } as PlanNode;
}

function PlanNodeRow({ node, depth, isProfile }: { node: PlanNode; depth: number; isProfile: boolean }) {
  const [collapsed, setCollapsed] = useState(depth > 3);
  const hasChildren = node.children && node.children.length > 0;
  const indent = depth * 20;

  // Color-code PostgreSQL operators
  const op = node.operatorType;
  const opColor = op.includes('Seq Scan') ? '#f38ba8'
    : op.includes('Index') ? '#a6e3a1'
    : op.includes('Bitmap') ? '#89dceb'
    : op.includes('Filter') ? '#f9e2af'
    : op.includes('Hash Join') || op.includes('Merge Join') || op.includes('Nested Loop') ? '#cba6f7'
    : op.includes('Sort') ? '#89b4fa'
    : op.includes('Aggregate') || op.includes('Group') ? '#94e2d5'
    : op.includes('Append') || op.includes('Union') ? '#fab387'
    : '#cdd6f4';

  const totalCost = node['Total Cost'] as number | undefined;
  const actualTime = node['Actual Total Time'] as number | undefined;

  return (
    <div>
      <div
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          paddingLeft: indent, paddingTop: 3, paddingBottom: 3,
          cursor: hasChildren ? 'pointer' : 'default',
          borderRadius: 3,
        }}
        onClick={() => hasChildren && setCollapsed(p => !p)}
        onMouseOver={e => (e.currentTarget.style.background = 'rgba(255,255,255,0.03)')}
        onMouseOut={e => (e.currentTarget.style.background = 'transparent')}
      >
        <span style={{ width: 12, textAlign: 'center', color: '#45475a', fontSize: 9, flexShrink: 0 }}>
          {hasChildren ? (collapsed ? '▶' : '▼') : '·'}
        </span>

        <span style={{ color: opColor, fontWeight: 600, minWidth: 140 }}>
          {node.operatorType}
        </span>

        {/* Estimated rows */}
        {node.estRows != null && (
          <span style={{ color: '#6c7086', fontSize: 10 }}>
            est: {Math.round(node.estRows as number).toLocaleString()}
          </span>
        )}

        {/* Actual rows (EXPLAIN ANALYZE) */}
        {isProfile && node.rows != null && (
          <span style={{ color: '#a6e3a1', fontSize: 10 }}>
            rows: {(node.rows as number).toLocaleString()}
          </span>
        )}

        {/* Cost */}
        {totalCost != null && (
          <span style={{ color: totalCost > 1000 ? '#f38ba8' : totalCost > 100 ? '#f9e2af' : '#6c7086', fontSize: 10 }}>
            cost: {totalCost.toFixed(1)}
          </span>
        )}

        {/* Actual time (EXPLAIN ANALYZE) */}
        {isProfile && actualTime != null && (
          <span style={{ color: actualTime > 100 ? '#f38ba8' : actualTime > 10 ? '#f9e2af' : '#6c7086', fontSize: 10, marginLeft: 'auto' }}>
            {actualTime.toFixed(2)}ms
          </span>
        )}
      </div>

      {hasChildren && !collapsed && node.children.map((child, i) => (
        <PlanNodeRow key={i} node={child} depth={depth + 1} isProfile={isProfile} />
      ))}
    </div>
  );
}