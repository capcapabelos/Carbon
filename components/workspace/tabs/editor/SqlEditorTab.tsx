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
import { useWorkspace } from '../../WorkspaceShell';
import { useDarkMode } from '@/context/DarkModeContext';
import { renderDatasetIcon } from '@/lib/icons/dataset';
import styles from './SqlEditorTab.module.css';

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
  monaco.editor.defineTheme('storely-dark', {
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

  monaco.editor.defineTheme('storely-light', {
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

export default function SqlEditorTab() {
  const ws = useWorkspace();
  const { darkMode } = useDarkMode();
  const userId = (ws.currentView as any)?.userId || '';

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
  const [query, setQuery] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<QueryResult | null>(null);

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
      monacoRef.current.editor.setTheme(darkMode ? 'storely-dark' : 'storely-light');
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
    monaco.editor.setTheme(darkMode ? 'storely-dark' : 'storely-light');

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
      const dsResp = await fetch(`/api/datasets?userId=${userId}&limit=200`);
      const dsData = dsResp.ok ? await dsResp.json() : { datasets: [] };
      const datasetItems: SchemaItem[] = (dsData.datasets || []).map((ds: any) => ({
        name: ds.display_name || ds.name,
        type: 'dataset' as const,
        columns: (ds.schema || []).map((col: any) => ({ name: col.name, type: col.type })),
        meta: { id: ds.id, rowCount: ds.row_count, service: ds.service },
      }));

      const otResp = await fetch(`/api/model?userId=${userId}&action=list`);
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

  // ── Placeholder ──
  const placeholder = mode === 'cypher'
    ? 'MATCH (ot:ObjectType {userId: $userId})\nRETURN ot.name, ot.objectCount\nORDER BY ot.objectCount DESC\nLIMIT 20'
    : mode === 'external'
      ? 'SELECT * FROM customers\nWHERE created_at > \'2025-01-01\'\nLIMIT 100'
      : '-- Query your datasets using SQL\n-- Tables are your dataset names\nSELECT *\nFROM "my_dataset"\nWHERE column_name = \'value\'\nLIMIT 100';

  // ============================================================================
  // RENDER
  // ============================================================================

  return (
    <div className={styles.seContainer}>
      {/* ── Toolbar ── */}
      <div className={styles.seToolbar}>
        <div className={styles.seToolbarTitle}>
          <svg className={styles.seToolbarTitleIcon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
          </svg>
          SQL Editor
        </div>
        <div className={styles.seToolbarSep} />

        <div className={styles.seModeSelector}>
          {(['sql', 'cypher', 'external'] as EditorMode[]).map(m => (
            <button key={m} className={`${styles.seModeBtn} ${mode === m ? styles.seModeBtnActive : ''}`} onClick={() => setMode(m)}>
              {m === 'sql' ? 'SQL' : m === 'cypher' ? 'Cypher' : 'External DB'}
            </button>
          ))}
        </div>

        {mode === 'external' && (
          <>
            <div className={styles.seToolbarSep} />
            <select className={styles.seConnectionSelect} value={selectedConnection} onChange={e => setSelectedConnection(e.target.value)}>
              <option value="">Select connection…</option>
              {connections.map(c => <option key={c.id} value={c.id}>{c.name} ({c.service})</option>)}
            </select>
          </>
        )}

        <div className={styles.seToolbarRight}>
          <button className={styles.seToolbarBtn} onClick={() => {
            if (editorRef.current) editorRef.current.getAction('editor.action.formatDocument')?.run();
          }}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M2 4h12M4 8h8M6 12h4" />
            </svg>
            Format
          </button>
          <button className={`${styles.seRunBtn} ${isRunning ? styles.seRunBtnDisabled : ''}`} onClick={executeQuery} disabled={isRunning || !query.trim()}>
            {isRunning ? (
              <><div className={styles.seSpinner} /> Running…</>
            ) : (
              <>
                <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor"><path d="M4 2l10 6-10 6V2z" /></svg>
                Run
                <span className={styles.seShortcut}>⌘⏎</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* ── Body ── */}
      <div className={styles.seBody}>
        {/* Schema sidebar */}
        <div className={styles.seSidebar}>
          <div className={styles.seSidebarHeader}>
            <span className={styles.seSidebarTitle}>
              {mode === 'cypher' ? 'Graph Schema' : mode === 'external' ? 'Tables' : 'Catalog'}
            </span>
          </div>
          <div className={styles.seSidebarSearch}>
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="#6c7086" strokeWidth="1.5">
              <circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" />
            </svg>
            <input className={styles.seSidebarSearchInput} type="text" placeholder="Search tables…" value={schemaSearch} onChange={e => setSchemaSearch(e.target.value)} />
          </div>
          <div className={styles.seSidebarContent}>
            {schemaLoading ? (
              <div style={{ padding: 20, textAlign: 'center' }}>
                <div className={styles.seSpinner} style={{ margin: '0 auto 8px' }} />
                <div style={{ fontSize: 11, color: '#45475a' }}>Loading catalog…</div>
              </div>
            ) : filteredGroups.length === 0 ? (
              <div style={{ padding: 20, textAlign: 'center', color: '#45475a', fontSize: 12 }}>
                {schemaSearch ? 'No matches' : 'No tables found'}
              </div>
            ) : (
              filteredGroups.map(group => (
                <div key={group.id} className={styles.seSchemaGroup}>
                  <div className={styles.seSchemaGroupHeader} onClick={() => setExpandedGroups(prev => {
                    const next = new Set(prev);
                    next.has(group.id) ? next.delete(group.id) : next.add(group.id);
                    return next;
                  })}>
                    <span className={`${styles.seSchemaGroupIcon} ${expandedGroups.has(group.id) ? styles.seSchemaGroupIconOpen : ''}`}>▸</span>
                    <span>{group.icon} {group.label}</span>
                    <span className={styles.seSchemaGroupBadge}>{group.items.length}</span>
                  </div>
                  {expandedGroups.has(group.id) && group.items.map(item => (
                    <React.Fragment key={item.name}>
                      <div className={styles.seSchemaItem}
                        onClick={() => setExpandedItems(prev => {
                          const next = new Set(prev);
                          const key = `${group.id}:${item.name}`;
                          next.has(key) ? next.delete(key) : next.add(key);
                          return next;
                        })}
                        onDoubleClick={() => insertAtCursor(mode === 'cypher' ? item.name : `"${item.name}"`)}
                        title="Double-click to insert"
                      >
                        <svg className={styles.seSchemaItemIcon} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3">
                          <rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 6h12M6 3v10" />
                        </svg>
                        <span className={styles.seSchemaItemName}>{item.name}</span>
                        {item.meta?.rowCount != null && <span className={styles.seSchemaItemType}>{item.meta.rowCount.toLocaleString()} rows</span>}
                      </div>
                      {expandedItems.has(`${group.id}:${item.name}`) && item.columns.map(col => (
                        <div key={col.name} className={styles.seSchemaColumn}
                          onDoubleClick={() => insertAtCursor(mode === 'cypher' ? col.name : `"${col.name}"`)}
                          title="Double-click to insert"
                        >
                          <span className={styles.seSchemaColName}>{col.name}</span>
                          <span className={styles.seSchemaColType}>{col.type}</span>
                        </div>
                      ))}
                    </React.Fragment>
                  ))}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Main area */}
        <div className={styles.seMain}>
          {/* Editor */}
          <div className={styles.seEditorPanel} style={editorHeight ? { flex: 'none', height: editorHeight } : undefined}>
            <div className={styles.seEditorHeader}>
              <button className={`${styles.seEditorTabBtn} ${styles.seEditorTabBtnActive}`}>Query 1</button>
              <button className={styles.seEditorTabBtn}>+</button>
            </div>
            <div className={styles.seEditorBody}>
              <Editor
                theme={darkMode ? 'storely-dark' : 'storely-light'}
                defaultLanguage={mode === 'cypher' ? 'cypher' : 'pgsql'}
                defaultValue={placeholder}
                onChange={(value) => setQuery(value || '')}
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

          {/* Results */}
          <div className={styles.seResultsPanel} style={editorHeight ? { flex: 1 } : { height: '40%' }}>
            <div className={styles.seResultsHeader}>
              <span className={styles.seResultsTitle}>Results</span>
              {result && !result.error && (
                <span className={styles.seResultsStats}>
                  {result.rowCount.toLocaleString()} rows · {result.executionTimeMs}ms
                </span>
              )}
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
              {isRunning && (
                <div className={styles.seResultsEmpty}>
                  <div className={styles.seSpinner} />
                  <div style={{ color: '#6c7086', fontSize: 12 }}>Executing…</div>
                </div>
              )}
              {result?.error && <div className={styles.seResultsError}>{result.error}</div>}
              {result && !result.error && result.rows.length === 0 && result.message && (
                <div className={styles.seResultsSuccess}>{result.message}</div>
              )}
              {result && !result.error && result.rows.length > 0 && (
                <table className={styles.seResultsTable}>
                  <thead><tr>
                    <th style={{ width: 40, textAlign: 'center', color: '#45475a' }}>#</th>
                    {result.columns.map(col => <th key={col}>{col}</th>)}
                  </tr></thead>
                  <tbody>
                    {result.rows.map((row, i) => (
                      <tr key={i}>
                        <td style={{ textAlign: 'center', color: '#45475a' }}>{i + 1}</td>
                        {result.columns.map(col => (
                          <td key={col} title={row[col] != null ? String(row[col]) : ''}>
                            {row[col] != null ? String(row[col]) : <span style={{ color: '#45475a', fontStyle: 'italic' }}>NULL</span>}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}