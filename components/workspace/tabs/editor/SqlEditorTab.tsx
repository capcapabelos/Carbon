// components/workspace/tabs/editor/SqlEditorTab.tsx
/**
 * SQL Editor Tab — Workspace-level query editor with Monaco
 *
 * Monaco integration (inspired by Supabase Studio):
 *   - pgsql language for SQL mode, custom Cypher tokenizer for Cypher mode
 *   - Custom dark theme (Catppuccin Mocha palette)
 *   - Autocompletion from user's dataset/object catalog
 *   - ⌘+Enter to run, ⌘+S to save
 *   - Safety checks: destructive query detection, auto-LIMIT
 *   - Error decorations on query failure
 *
 * 3 execution modes: Internal SQL, Cypher (Neo4j), External DB
 *
 * @module components/workspace/tabs/editor/SqlEditorTab
 */

'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import Editor, { Monaco, OnMount } from '@monaco-editor/react';
import type { editor as MonacoEditor } from 'monaco-editor';
import {
  Table2, Columns3, Filter, RefreshCw, Play,
  ArrowUp, ArrowDown, ArrowUpDown, Eye, EyeOff, Copy, Check,
} from 'lucide-react';
import { useUser } from '@clerk/nextjs';
import { useWorkspace } from '../../WorkspaceShell';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import AppTopBar from '@/components/workspace/shared/AppTopBar';
import WarehouseCatalogSidebar from '@/components/workspace/shared/WarehouseCatalogSidebar';
import TypeBadge from '@/components/workspace/shared/TypeBadge';
import styles from './SqlEditorTab.module.css';

/** Join class names, filtering falsy — matches the DatasetTab console pattern. */
function cx(...args: (string | false | null | undefined)[]) { return args.filter(Boolean).join(' '); }

/** Infer a column's base type from its result values (query results carry no schema). */
function inferColumnType(rows: Record<string, any>[], col: string): string {
  for (const row of rows) {
    const v = row[col];
    if (v === null || v === undefined) continue;
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'decimal';
    if (typeof v === 'object') return 'json';
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v)) return 'timestamp';
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return 'date';
      if (/^-?\d+$/.test(v)) return 'integer';
      if (/^-?\d+\.\d+$/.test(v)) return 'decimal';
    }
    return 'string';
  }
  return 'string';
}

/** Render a result cell — null/boolean/number/json get a distinct treatment. */
function renderResultCell(val: any) {
  if (val === null || val === undefined) return <span className={styles.seCellNull}>NULL</span>;
  if (typeof val === 'boolean') return <span className={styles.seCellBool}>{val ? 'true' : 'false'}</span>;
  if (typeof val === 'number') return <span className={styles.seCellNumber}>{val}</span>;
  if (typeof val === 'object') return <span className={styles.seCellJson}>{JSON.stringify(val)}</span>;
  return <>{String(val)}</>;
}

// ============================================================================
// TYPES
// ============================================================================

type EditorMode = 'sql' | 'cypher' | 'external';

interface SchemaItem {
  name: string;
  type: 'dataset' | 'object_type' | 'table';
  columns: Array<{ name: string; type: string }>;
  meta?: Record<string, any>;
}

interface SchemaGroup {
  id: string;
  label: string;
  icon: React.ReactNode;
  items: SchemaItem[];
}

interface QueryResult {
  columns: string[];
  rows: Record<string, any>[];
  rowCount: number;
  executionTimeMs: number;
  error?: string;
  message?: string;
}

interface ExternalConnection {
  id: string;
  name: string;
  service: string;
}

// ============================================================================
// MONACO THEME (Catppuccin Mocha)
// ============================================================================

function defineThemes(monaco: Monaco) {
  monaco.editor.defineTheme('node-dark', {
    base: 'vs-dark',
    inherit: true,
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
      { token: 'variable', foreground: 'f38ba8' },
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
      'editorWhitespace.foreground': '#31324440',
      'editorIndentGuide.background1': '#31324440',
      'editor.selectionHighlightBackground': '#89b4fa20',
      'editorSuggestWidget.background': '#181825',
      'editorSuggestWidget.border': '#313244',
      'editorSuggestWidget.selectedBackground': '#31324480',
      'editorSuggestWidget.highlightForeground': '#89b4fa',
      'editorHoverWidget.background': '#181825',
      'editorHoverWidget.border': '#313244',
      'input.background': '#11111b',
      'input.border': '#313244',
      'input.foreground': '#cdd6f4',
      'scrollbar.shadow': '#11111b',
      'scrollbarSlider.background': '#31324480',
      'scrollbarSlider.hoverBackground': '#45475a80',
      'scrollbarSlider.activeBackground': '#585b7080',
    },
  });

  monaco.editor.defineTheme('node-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: '1c2127' },
      { token: 'comment', foreground: '8a9ba8', fontStyle: 'italic' },
      { token: 'keyword', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'operator.sql', foreground: '0891b2' },
      { token: 'string', foreground: '059669' },
      { token: 'string.sql', foreground: '059669' },
      { token: 'number', foreground: 'ea580c' },
      { token: 'predefined.sql', foreground: '2563eb' },
      { token: 'type', foreground: 'd97706' },
      { token: 'identifier', foreground: '1c2127' },
      { token: 'delimiter', foreground: '5c7080' },
      { token: 'variable', foreground: 'e11d48' },
      { token: 'keyword.cypher', foreground: '7c3aed', fontStyle: 'bold' },
      { token: 'type.cypher', foreground: '2563eb' },
      { token: 'string.cypher', foreground: '059669' },
      { token: 'number.cypher', foreground: 'ea580c' },
      { token: 'delimiter.cypher', foreground: '5c7080' },
      { token: 'variable.cypher', foreground: 'e11d48' },
      { token: 'comment.cypher', foreground: '8a9ba8', fontStyle: 'italic' },
    ],
    colors: {
      'editor.background': '#ffffff',
      'editor.foreground': '#1c2127',
      'editorLineNumber.foreground': '#c5cbd3',
      'editorLineNumber.activeForeground': '#5c7080',
      'editor.selectionBackground': '#2d72d230',
      'editor.lineHighlightBackground': '#f5f7fa',
      'editorCursor.foreground': '#1c2127',
      'editorWhitespace.foreground': '#e1e5ea40',
      'editorIndentGuide.background1': '#e1e5ea40',
      'editor.selectionHighlightBackground': '#2d72d215',
      'editorSuggestWidget.background': '#ffffff',
      'editorSuggestWidget.border': '#e1e5ea',
      'editorSuggestWidget.selectedBackground': '#f0f5ff',
      'editorSuggestWidget.highlightForeground': '#2d72d2',
      'editorHoverWidget.background': '#ffffff',
      'editorHoverWidget.border': '#e1e5ea',
      'input.background': '#f7f8fa',
      'input.border': '#e1e5ea',
      'input.foreground': '#1c2127',
      'scrollbar.shadow': '#00000008',
      'scrollbarSlider.background': '#c5cbd350',
      'scrollbarSlider.hoverBackground': '#8a9ba850',
      'scrollbarSlider.activeBackground': '#5c708050',
    },
  });
}

// ============================================================================
// CYPHER LANGUAGE DEFINITION (for Monaco)
// ============================================================================

function registerCypherLanguage(monaco: Monaco) {
  // Check if already registered
  const langs = monaco.languages.getLanguages();
  if (langs.some((l: { id: string }) => l.id === 'cypher')) return;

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

// ============================================================================
// AUTOCOMPLETION PROVIDER
// ============================================================================

function registerCompletionProvider(
  monaco: Monaco,
  language: string,
  catalogRef: React.MutableRefObject<SchemaGroup[]>,
) {
  return monaco.languages.registerCompletionItemProvider(language, {
    triggerCharacters: ['.', '"', ' '],
    provideCompletionItems: (model: any, position: any) => {
      const word = model.getWordUntilPosition(position);
      const range = {
        startLineNumber: position.lineNumber,
        endLineNumber: position.lineNumber,
        startColumn: word.startColumn,
        endColumn: word.endColumn,
      };

      const suggestions: any[] = [];

      // Add table (dataset) names
      for (const group of catalogRef.current) {
        for (const item of group.items) {
          suggestions.push({
            label: item.name,
            kind: monaco.languages.CompletionItemKind.Struct,
            insertText: language === 'cypher' ? item.name : `"${item.name}"`,
            detail: `${group.label} · ${item.meta?.rowCount?.toLocaleString() || '?'} rows`,
            documentation: item.columns.map(c => `${c.name}: ${c.type}`).join('\n'),
            range,
          });

          // Add column names
          for (const col of item.columns) {
            suggestions.push({
              label: col.name,
              kind: monaco.languages.CompletionItemKind.Field,
              insertText: language === 'cypher' ? col.name : `"${col.name}"`,
              detail: `${col.type} · ${item.name}`,
              range,
            });
          }
        }
      }

      // Add SQL keywords
      if (language === 'pgsql') {
        const sqlKeywords = [
          'SELECT', 'FROM', 'WHERE', 'AND', 'OR', 'NOT', 'IN', 'BETWEEN', 'LIKE', 'IS', 'NULL',
          'ORDER BY', 'GROUP BY', 'HAVING', 'LIMIT', 'OFFSET', 'JOIN', 'LEFT JOIN', 'RIGHT JOIN',
          'INNER JOIN', 'CROSS JOIN', 'ON', 'AS', 'DISTINCT', 'COUNT', 'SUM', 'AVG', 'MIN', 'MAX',
          'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'CAST', 'COALESCE', 'NULLIF', 'EXISTS',
          'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT', 'WITH', 'ASC', 'DESC',
        ];
        for (const kw of sqlKeywords) {
          suggestions.push({
            label: kw,
            kind: monaco.languages.CompletionItemKind.Keyword,
            insertText: kw,
            range,
          });
        }
      }

      return { suggestions };
    },
  });
}

// ============================================================================
// SAFETY CHECKS (from Supabase SQLEditor.utils.ts patterns)
// ============================================================================

const DESTRUCTIVE_REGEX = [
  /\bDROP\s+(TABLE|INDEX|VIEW|SCHEMA|DATABASE|FUNCTION|TRIGGER)\b/i,
  /\bTRUNCATE\s+/i,
  /\bDELETE\s+FROM\b/i,
];

function isDestructiveQuery(sql: string): boolean {
  const cleaned = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  return DESTRUCTIVE_REGEX.some(rx => rx.test(cleaned));
}

function isUpdateWithoutWhere(sql: string): boolean {
  const cleaned = sql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const statements = cleaned.split(';').filter(s => s.trim().toLowerCase().startsWith('update'));
  return statements.some(s => !/\bwhere\b/i.test(s));
}

// ============================================================================
// COMPONENT
// ============================================================================

// Clave de persistencia del texto del query — sobrevive a refrescos/navegación.
const QUERY_STORAGE_KEY = 'sql-editor:query';

export default function SqlEditorTab() {
  const ws = useWorkspace();
  const { darkMode } = useDarkMode();
  // El userId sale de Clerk (fuente real de auth), no de la vista — el shell
  // navega a 'sql-editor' sin userId, así que currentView.userId iba vacío y el
  // endpoint rechazaba con "userId and query are required".
  const { user } = useUser();
  const userId = user?.id || (ws.currentView as any)?.userId || '';

  // Track as recent on mount
  useEffect(() => {
    ws.trackRecent({
      key: 'sql-editor', iconType: 'search', label: 'SQL Editor',
      path: 'SQL Editor', color: '#a6e3a1',
      nav: { viewType: 'sql-editor', viewLabel: 'SQL Editor' },
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Monaco refs
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const completionDisposableRef = useRef<any>(null);
  const catalogRef = useRef<SchemaGroup[]>([]);

  // State
  const [mode, setMode] = useState<EditorMode>('sql');
  const [query, setQuery] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try { return localStorage.getItem(QUERY_STORAGE_KEY) || ''; } catch { return ''; }
  });
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<QueryResult | null>(null);

  // Results toolbar — calqued from the Datasets tab console (DatasetTab.tsx)
  const [resultTab, setResultTab] = useState<'data' | 'schema'>('data');
  const [filterSearch, setFilterSearch] = useState('');
  const [hiddenCols, setHiddenCols] = useState<Set<string>>(new Set());
  const [showColMenu, setShowColMenu] = useState(false);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Schema sidebar
  const [schemaGroups, setSchemaGroups] = useState<SchemaGroup[]>([]);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaSearch, setSchemaSearch] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set(['datasets', 'objects']));
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());

  // External connections
  const [connections, setConnections] = useState<ExternalConnection[]>([]);
  const [selectedConnection, setSelectedConnection] = useState('');

  // Resize
  const [editorHeight, setEditorHeight] = useState<number | null>(null);
  const resizeRef = useRef<{ startY: number; startH: number } | null>(null);

  // Keep catalogRef in sync for autocompletion
  useEffect(() => { catalogRef.current = schemaGroups; }, [schemaGroups]);

  // Switch Monaco theme when dark mode changes
  useEffect(() => {
    if (monacoRef.current) {
      monacoRef.current.editor.setTheme(darkMode ? 'node-dark' : 'node-light');
    }
  }, [darkMode]);

  // ============================================================================
  // MONACO MOUNT
  // ============================================================================

  const handleEditorMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    // Define both themes
    defineThemes(monaco);
    monaco.editor.setTheme(darkMode ? 'node-dark' : 'node-light');

    // Register Cypher language
    registerCypherLanguage(monaco);

    // Register autocompletion for pgsql
    completionDisposableRef.current = registerCompletionProvider(monaco, 'pgsql', catalogRef);

    // ⌘+Enter → Run query
    editor.addAction({
      id: 'run-query',
      label: 'Run Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter],
      contextMenuGroupId: 'operation',
      contextMenuOrder: 0,
      run: () => executeQueryRef.current(),
    });

    // ⌘+S → Save (placeholder)
    editor.addAction({
      id: 'save-query',
      label: 'Save Query',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      contextMenuGroupId: 'operation',
      run: () => {
        // TODO: Save to snippets
      },
    });

    // Clear error markers
    const model = editor.getModel();
    if (model) monaco.editor.setModelMarkers(model, 'sql-error', []);

    editor.focus();
  }, []);

  // Keep a stable ref to executeQuery for Monaco action
  const executeQueryRef = useRef<() => void>(() => {});

  // ============================================================================
  // SWITCH LANGUAGE ON MODE CHANGE
  // ============================================================================

  useEffect(() => {
    if (!editorRef.current || !monacoRef.current) return;
    const monaco = monacoRef.current;
    const model = editorRef.current.getModel();
    if (!model) return;

    const lang = mode === 'cypher' ? 'cypher' : 'pgsql';
    monaco.editor.setModelLanguage(model, lang);

    // Re-register completion for the right language
    completionDisposableRef.current?.dispose();
    completionDisposableRef.current = registerCompletionProvider(monaco, lang, catalogRef);
  }, [mode]);

  // ============================================================================
  // FETCH SCHEMA
  // ============================================================================

  const fetchSchema = useCallback(async () => {
    setSchemaLoading(true);
    try {
      const dsResp = await fetch(`/api/datasets?limit=200`);
      const dsData = dsResp.ok ? await dsResp.json() : { datasets: [] };
      const datasetItems: SchemaItem[] = (dsData.datasets || []).map((ds: any) => ({
        name: ds.display_name || ds.name,
        type: 'dataset' as const,
        columns: (ds.schema || []).map((col: any) => ({ name: col.name, type: col.type })),
        meta: { id: ds.id, rowCount: ds.row_count, service: ds.service },
      }));

      const otResp = await fetch(`/api/model?action=list`);
      const otData = otResp.ok ? await otResp.json() : { objectTypes: [] };
      const objectItems: SchemaItem[] = (otData.objectTypes || []).map((ot: any) => ({
        name: ot.name || ot.display_name,
        type: 'object_type' as const,
        columns: [],
        meta: { id: ot.id, objectCount: ot.object_count },
      }));

      const credResp = await fetch(`/api/integrations?userId=${userId}&type=credentials`);
      const credData = credResp.ok ? await credResp.json() : { credentials: [] };
      setConnections((credData.credentials || []).map((c: any) => ({
        id: c.id, name: c.name || c.metadata?.host || c.service, service: c.service,
      })));

      const groups: SchemaGroup[] = [
        { id: 'datasets', label: 'Datasets', icon: renderDatasetIcon(14), items: datasetItems },
        { id: 'objects', label: 'Object Types', icon: '🔷', items: objectItems },
      ];

      if (mode === 'cypher') {
        groups.push({
          id: 'neo4j', label: 'Neo4j Labels', icon: '🔵',
          items: [
            'User', 'ObjectType', 'Object', 'Net', 'Segment', 'Property',
            'Anomaly', 'DataSource', 'LinkPattern', 'CrossBridge',
            'Lens', 'Canvas', 'CanvasPulse',
            'CapabilityDomain', 'NodeCapability', 'NodeAction', 'ActionSignature',
          ].map(label => ({ name: `:${label}`, type: 'table' as const, columns: [] })),
        });
      }

      setSchemaGroups(groups);
    } catch (err) {
      console.error('[SqlEditor] Schema fetch error:', err);
    } finally {
      setSchemaLoading(false);
    }
  }, [userId, mode]);

  useEffect(() => { if (userId) fetchSchema(); }, [fetchSchema, userId]);

  // ============================================================================
  // EXECUTE QUERY
  // ============================================================================

  const executeQuery = useCallback(async () => {
    if (!query.trim() || isRunning) return;

    // Safety checks for external mode
    if (mode === 'external') {
      if (isDestructiveQuery(query)) {
        if (!confirm('This query contains destructive operations (DROP, DELETE, TRUNCATE). Are you sure you want to execute it?')) return;
      }
      if (isUpdateWithoutWhere(query)) {
        if (!confirm('UPDATE without WHERE clause detected. This will affect ALL rows. Continue?')) return;
      }
    }

    setIsRunning(true);
    setResult(null);
    setResultTab('data');
    setFilterSearch('');
    setHiddenCols(new Set());
    setSortCol(null);

    // Clear error markers
    if (editorRef.current && monacoRef.current) {
      const model = editorRef.current.getModel();
      if (model) monacoRef.current.editor.setModelMarkers(model, 'sql-error', []);
    }

    const start = Date.now();

    try {
      if (mode === 'cypher') {
        const resp = await fetch('/api/model/twin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, action: 'query', cypher: query.trim(), params: {} }),
        });
        const data = await resp.json();
        const execTime = Date.now() - start;

        if (!resp.ok) {
          setErrorMarkers(data.error || 'Query failed');
          setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: execTime, error: data.error });
          return;
        }

        const records = data.records || [];
        if (records.length === 0) {
          setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: execTime, message: 'OK — 0 records returned.' });
          return;
        }

        const cols = Object.keys(records[0]);
        const flatRows = records.map((r: any) => {
          const row: Record<string, any> = {};
          for (const key of cols) {
            const val = r[key];
            row[key] = val && typeof val === 'object' && val.properties
              ? JSON.stringify(val.properties)
              : typeof val === 'object' ? JSON.stringify(val) : val;
          }
          return row;
        });
        setResult({ columns: cols, rows: flatRows, rowCount: records.length, executionTimeMs: execTime });

      } else {
        const endpoint = '/api/sql-editor/execute';
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId,
            query: query.trim(),
            mode: mode === 'external' ? 'external' : 'internal',
            connectionId: mode === 'external' ? selectedConnection : undefined,
          }),
        });
        const data = await resp.json();
        const execTime = Date.now() - start;

        if (!resp.ok || !data.success) {
          setErrorMarkers(data.error || 'Query failed');
          setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: execTime, error: data.error });
          return;
        }

        const rows = data.data || [];
        const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
        setResult({ columns: cols, rows, rowCount: data.totalRows || rows.length, executionTimeMs: execTime, message: rows.length === 0 ? 'OK — 0 rows returned.' : undefined });

        // Un DDL (RENAME) mutó el Warehouse → avisa al árbol + sidebars para que
        // re-fetcheen sin recargar la página. Escuchado por WarehouseTab y
        // WarehouseCatalogSidebar.
        if (data.ddl) {
          try { window.dispatchEvent(new CustomEvent('warehouse:changed')); } catch { /* SSR / no window */ }
        }
      }
    } catch (err: any) {
      setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: Date.now() - start, error: err.message });
    } finally {
      setIsRunning(false);
    }
  }, [query, mode, userId, selectedConnection, isRunning]);

  // Keep ref stable for Monaco action
  useEffect(() => { executeQueryRef.current = executeQuery; }, [executeQuery]);

  // ── Set error markers on Monaco editor ──
  const setErrorMarkers = (errorMsg: string) => {
    if (!editorRef.current || !monacoRef.current) return;
    const model = editorRef.current.getModel();
    if (!model) return;

    // Try to extract line number from error
    const lineMatch = errorMsg.match(/line (\d+)/i);
    const line = lineMatch ? parseInt(lineMatch[1], 10) : 1;

    monacoRef.current.editor.setModelMarkers(model, 'sql-error', [{
      severity: monacoRef.current.MarkerSeverity.Error,
      message: errorMsg,
      startLineNumber: line,
      startColumn: 1,
      endLineNumber: line,
      endColumn: model.getLineMaxColumn(line),
    }]);
  };

  // ── Resize ──
  useEffect(() => {
    const handleMove = (e: MouseEvent) => {
      if (!resizeRef.current) return;
      setEditorHeight(Math.max(120, resizeRef.current.startH + (e.clientY - resizeRef.current.startY)));
    };
    const handleUp = () => { resizeRef.current = null; };
    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleUp);
    return () => { document.removeEventListener('mousemove', handleMove); document.removeEventListener('mouseup', handleUp); };
  }, []);

  const handleResizeStart = (e: React.MouseEvent) => {
    const el = e.currentTarget.previousElementSibling as HTMLElement;
    if (el) resizeRef.current = { startY: e.clientY, startH: el.offsetHeight };
  };

  // ── Filtered schema ──
  const filteredGroups = useMemo(() => {
    if (!schemaSearch.trim()) return schemaGroups;
    const q = schemaSearch.toLowerCase();
    return schemaGroups.map(g => ({
      ...g,
      items: g.items.filter(it => it.name.toLowerCase().includes(q) || it.columns.some(c => c.name.toLowerCase().includes(q))),
    })).filter(g => g.items.length > 0);
  }, [schemaGroups, schemaSearch]);

  // ── Results toolbar derived state ──
  const handleSort = (col: string) => {
    if (sortCol === col) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortCol(col); setSortDir('asc'); }
  };
  const toggleCol = (col: string) => setHiddenCols(prev => {
    const next = new Set(prev);
    if (next.has(col)) next.delete(col); else next.add(col);
    return next;
  });

  const sortedRows = useMemo(() => {
    if (!result || !sortCol) return result?.rows ?? [];
    const rows = [...result.rows];
    rows.sort((a, b) => {
      const av = a[sortCol], bv = b[sortCol];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'number' && typeof bv === 'number') return sortDir === 'asc' ? av - bv : bv - av;
      const cmp = String(av).localeCompare(String(bv));
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return rows;
  }, [result, sortCol, sortDir]);

  const filteredRows = useMemo(() => {
    if (!filterSearch.trim()) return sortedRows;
    const q = filterSearch.toLowerCase();
    return sortedRows.filter(row => Object.values(row).some(v => v != null && String(v).toLowerCase().includes(q)));
  }, [sortedRows, filterSearch]);

  const visibleCols = useMemo(() => (result?.columns ?? []).filter(c => !hiddenCols.has(c)), [result, hiddenCols]);

  // Copia el resultado visible como TSV (header + filas) — pega limpio en Sheets/Excel.
  const [copied, setCopied] = useState(false);
  const copyOutput = useCallback(async () => {
    if (!result || result.error || filteredRows.length === 0) return;
    const header = visibleCols.join('\t');
    const body = filteredRows.map(r => visibleCols.map(c => (r[c] == null ? '' : String(r[c]))).join('\t')).join('\n');
    try {
      await navigator.clipboard.writeText(`${header}\n${body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard bloqueado */ }
  }, [result, filteredRows, visibleCols]);

  // ── Insert into editor ──
  const insertAtCursor = (text: string) => {
    if (!editorRef.current) return;
    const editor = editorRef.current;
    const selection = editor.getSelection();
    if (selection) {
      editor.executeEdits('insert', [{
        range: selection,
        text,
        forceMoveMarkers: true,
      }]);
    }
    editor.focus();
  };

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <AppTopBar icon="console" iconColor="#8E8E93" title="SQL Editor" strongBorder />
      <div className={cx(styles.seContainer, darkMode && styles.dark)} style={{ flex: 1, minHeight: 0 }}>
      {/* ── Body ── */}
      <div className={styles.seBody}>
        {/* Warehouse catalog sidebar — the exact same tree as the Warehouse tab
            (catalogs › schemas › datasets/volumes/unstructured). Double-click a
            table to insert its qualified name into the editor. */}
        <WarehouseCatalogSidebar
          onPickTable={(fqn) => insertAtCursor(mode === 'cypher' ? fqn : `"${fqn}"`)}
        />

        {/* Main area */}
        <div className={styles.seMain}>
          {/* Editor */}
          <div className={styles.seEditorPanel} style={editorHeight ? { flex: 'none', height: editorHeight } : undefined}>
            <div className={styles.seEditorBody}>
              <Editor
                theme={darkMode ? 'node-dark' : 'node-light'}
                defaultLanguage={mode === 'cypher' ? 'cypher' : 'pgsql'}
                defaultValue={query}
                onChange={(value) => {
                  const v = value || '';
                  setQuery(v);
                  try { localStorage.setItem(QUERY_STORAGE_KEY, v); } catch { /* storage lleno / bloqueado */ }
                }}
                onMount={handleEditorMount}
                beforeMount={(monaco) => {
                  defineThemes(monaco);
                  registerCypherLanguage(monaco);
                }}
                loading={
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 8, color: 'var(--ws-text-tertiary, #6c7086)', fontSize: 13 }}>
                    <div className={styles.seSpinner} /> Loading editor…
                  </div>
                }
                keepCurrentModel={true}
                options={{
                  tabSize: 2,
                  fontSize: 14,
                  fontFamily: "'SF Mono', 'Fira Code', 'Cascadia Code', 'JetBrains Mono', monospace",
                  minimap: { enabled: false },
                  wordWrap: 'on',
                  lineDecorationsWidth: 0,
                  padding: { top: 8 },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  suggest: {
                    showKeywords: true,
                    showSnippets: true,
                    showFunctions: true,
                    showFields: true,
                    showStructs: true,
                  },
                  quickSuggestions: {
                    other: true,
                    comments: false,
                    strings: false,
                  },
                }}
              />
            </div>
          </div>

          {/* Resize handle */}
          <div className={styles.seResizeHandle} onMouseDown={handleResizeStart} />

          {/* Results — toolbar + grid calqued from the Datasets tab console (DatasetTab.tsx) */}
          <div className={styles.seResultsPanel} style={editorHeight ? { flex: 1 } : { height: '40%' }}>
            <div className={styles.seResultsToolbar}>
              <div className={styles.seResultsTabs}>
                <button onClick={() => setResultTab('data')} className={cx(styles.seResultsTab, resultTab === 'data' && styles.seResultsTabActive)}>
                  <Table2 size={13} />Result Table
                </button>
                {result && !result.error && result.columns.length > 0 && (
                  <button onClick={() => setResultTab('schema')} className={cx(styles.seResultsTab, resultTab === 'schema' && styles.seResultsTabActive)}>
                    <Columns3 size={13} />Schema
                  </button>
                )}
              </div>
              <div className={styles.seResultsSpacer} />
              {resultTab === 'data' && result && !result.error && result.rows.length > 0 && (
                <>
                  <div className={styles.seResultsFilter}>
                    <Filter size={12} className={styles.seResultsFilterIcon} />
                    <input value={filterSearch} onChange={e => setFilterSearch(e.target.value)} placeholder="Filter all rows…" className={styles.seResultsFilterInput} />
                  </div>
                  <div style={{ position: 'relative' }}>
                    <button onClick={e => { e.stopPropagation(); setShowColMenu(!showColMenu); }} className={styles.seResultsToolbarBtn}>
                      <Columns3 size={13} />Columns
                      {hiddenCols.size > 0 && <span style={{ fontSize: 10, color: '#2D8659', fontWeight: 600 }}>({visibleCols.length})</span>}
                    </button>
                    {showColMenu && (
                      <div className={styles.seResultsColMenu} onClick={e => e.stopPropagation()}>
                        {result.columns.map(col => (
                          <button key={col} onClick={() => toggleCol(col)} className={cx(styles.seResultsColMenuItem, hiddenCols.has(col) && styles.seResultsColMenuItemHidden)}>
                            {hiddenCols.has(col) ? <EyeOff size={12} /> : <Eye size={12} style={{ color: '#2D8659' }} />}{col}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <button onClick={executeQuery} className={cx(styles.seResultsToolbarBtn, styles.seResultsToolbarBtnIcon)} title="Refresh">
                    <RefreshCw size={13} className={isRunning ? styles.seIconSpin : undefined} />
                  </button>
                  <button onClick={copyOutput} className={styles.seResultsToolbarBtn} title="Copiar resultado (TSV)">
                    {copied ? <Check size={13} style={{ color: '#2D8659' }} /> : <Copy size={13} />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <div className={styles.seResultsRowBadge}>{filteredRows.length.toLocaleString()} rows</div>
                  <span className={styles.seResultsMeta}>{result.executionTimeMs}ms</span>
                </>
              )}
              <button onClick={executeQuery} disabled={!query.trim() || isRunning} className={cx(styles.seResultsRunBtn, (!query.trim() || isRunning) && styles.seResultsRunBtnDisabled)}>
                <Play size={10} />{isRunning ? 'Running…' : 'Run'}
              </button>
            </div>
            <div className={styles.seResultsBody}>
              {!result && !isRunning && (
                <div className={styles.seResultsEmpty}>
                  <svg className={styles.seResultsEmptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
                  </svg>
                  <div className={styles.seResultsEmptyTitle}>
                    {mode === 'cypher' ? 'Write a Cypher query' : 'Write a SQL query'}
                  </div>
                  <div className={styles.seResultsEmptyDesc}>
                    {mode === 'cypher'
                      ? 'Query your Neo4j digital twin. Read-only with auto LIMIT.'
                      : mode === 'external'
                        ? 'Query your connected databases. Select a connection above.'
                        : 'Query your datasets by name. Press ⌘+Enter to run.'}
                  </div>
                </div>
              )}
              {isRunning && !result && (
                <div className={styles.seResultsEmpty}>
                  <div className={styles.seSpinner} />
                  <div style={{ color: 'var(--ws-text-tertiary)', fontSize: 12 }}>Executing…</div>
                </div>
              )}
              {result?.error && <div className={styles.seResultsError}>{result.error}</div>}
              {result && !result.error && result.rows.length === 0 && result.message && (
                <div className={styles.seResultsSuccess}>{result.message}</div>
              )}
              {resultTab === 'data' && result && !result.error && filteredRows.length > 0 && (
                <table className={styles.seResultsGrid}>
                  <thead><tr>
                    <th className={styles.seResultsThRownum}>#</th>
                    {visibleCols.map(col => (
                      <th key={col} onClick={() => handleSort(col)} className={styles.seResultsTh}>
                        <div className={styles.seResultsThInner}>
                          <span className={styles.seResultsThName}>{col}</span>
                          <TypeBadge type={inferColumnType(result.rows, col)} />
                          <span className={cx(styles.seResultsThSort, sortCol === col && styles.seResultsThSortActive)}>
                            {sortCol === col && sortDir === 'asc' ? <ArrowUp size={11} style={{ color: '#2D8659' }} /> :
                             sortCol === col && sortDir === 'desc' ? <ArrowDown size={11} style={{ color: '#2D8659' }} /> :
                             <ArrowUpDown size={11} />}
                          </span>
                        </div>
                      </th>
                    ))}
                  </tr></thead>
                  <tbody>
                    {filteredRows.map((row, i) => (
                      <tr key={i} className={cx(styles.seResultsTr, i % 2 !== 0 && styles.seResultsTrStripe)}>
                        <td className={styles.seResultsTdRownum}>{i + 1}</td>
                        {visibleCols.map(col => (
                          <td key={col} className={styles.seResultsTd} title={row[col] != null ? String(row[col]) : ''}>
                            <span className={styles.seResultsTdContent}>{renderResultCell(row[col])}</span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {resultTab === 'schema' && result && !result.error && (
                <div className={styles.seSchemaView}>
                  <div className={styles.seSchemaTitle}>Query result</div>
                  <div className={styles.seSchemaSubtitle}>{result.columns.length} columns · {result.rowCount.toLocaleString()} rows</div>
                  <div className={styles.seSchemaGridHeader}><span>Column</span><span>Type</span></div>
                  {result.columns.map(col => (
                    <div key={col} className={styles.seSchemaRow}>
                      <span className={styles.seSchemaColName}>{col}</span>
                      <TypeBadge type={inferColumnType(result.rows, col)} compact={false} />
                    </div>
                  ))}
                </div>
              )}
            </div>
            {resultTab === 'data' && result && !result.error && filteredRows.length > 0 && (
              <div className={styles.seResultsFooter}>
                <span className={styles.seResultsFooterInfo}>Showing {filteredRows.length.toLocaleString()} of {result.rowCount.toLocaleString()} rows · {result.executionTimeMs}ms</span>
              </div>
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
