// components/workspace/tabs/twin/query/TwinQueryPanel.tsx
// ══════════════════════════════════════════════════════════════════
// Twin Cypher Workspace v4 — The operational center of the Twin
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

/** Schema metadata for autocompletion */
interface SchemaMeta {
  labels: string[];
  propertyKeys: string[];
  relationshipTypes: string[];
}

/** EXPLAIN / PROFILE plan node */
interface PlanNode {
  operatorType: string;
  arguments: Record<string, any>;
  identifiers: string[];
  dbHits: number | null;
  rows: number | null;
  estRows: number | null;
  children: PlanNode[];
}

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
  /** EXPLAIN / PROFILE plan */
  plan?: PlanNode | null;
  planType?: 'explain' | 'profile';
}

type ResultView = 'graph' | 'table' | 'plan';

interface QueryTemplate {
  name: string;
  description: string;
  cypher: string;
  /** v3: Neo4j params used in this template */
  params?: Record<string, string>;
}

export interface TwinQueryPanelProps {
  /** Height in px — controlled by parent (TwinTab) via resize */
  height: number;
  onResize: (deltaY: number) => void;
  onClose: () => void;
  /** When graph results arrive, parent can render them on canvas */
  onGraphResult?: (data: CypherResult['graphData']) => void;
  /** When a node is clicked in graph results, select it in the main Twin canvas */
  onNodeSelect?: (nodeId: string | null) => void;
  /** Currently selected node in the Twin canvas — pre-fills templates */
  selectedNodeId?: string | null;
  selectedNodeName?: string | null;
  /** Dark mode flag */
  isDark: boolean;
}

// ── Template Categories ──

type TemplateCategory = 'discovery' | 'spatial' | 'semantic' | 'topology' | 'analytics' | 'health';

const CATEGORIES: TemplateCategory[] = ['discovery', 'spatial', 'semantic', 'topology', 'analytics', 'health'];

const CAT_LABEL: Record<TemplateCategory, string> = {
  discovery: 'Discovery', spatial: 'Spatial', semantic: 'Semantic',
  topology: 'Topology', analytics: 'Analytics', health: 'Health',
};

const CAT_ICON: Record<TemplateCategory, string> = {
  discovery: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
  spatial:   'M17.657 16.657L13.414 20.9a2 2 0 01-2.828 0l-4.243-4.243a8 8 0 1111.314 0z',
  semantic:  'M4 6h16M4 10h16M4 14h10M4 18h6',
  topology:  'M13 10V3L4 14h7v7l9-11h-7z',
  analytics: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6m6 0h6m-6 0V9a2 2 0 012-2h2a2 2 0 012 2v10m0 0h6V5a2 2 0 00-2-2h-2a2 2 0 00-2 2v14',
  health:    'M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z',
};

interface CategorizedTemplate extends QueryTemplate {
  category: TemplateCategory;
}

const TEMPLATES: CategorizedTemplate[] = [
  // ═══ DISCOVERY ═══
  { category: 'discovery', name: 'All Object Types', description: 'Types with instances, health, hub scores',
    cypher: `MATCH (t:ObjectType)\nRETURN t.name AS type, t.description AS description,\n       COALESCE(t.instanceCount, 0) AS instances,\n       COALESCE(t.healthScore, 0) AS health,\n       COALESCE(t.hubScore, 0) AS hub,\n       t.flowRole AS role, t.riskCategory AS risk\nORDER BY instances DESC` },
  { category: 'discovery', name: 'Fulltext search', description: 'Fuzzy search across capabilities',
    cypher: `CALL db.index.fulltext.queryNodes(\n  'capability_search', $searchTerm\n) YIELD node, score\nRETURN node.displayName AS name,\n       labels(node)[0] AS label, score\nORDER BY score DESC LIMIT 25`,
    params: { searchTerm: '' } },
  { category: 'discovery', name: 'Find object by name', description: 'Partial name match across Objects',
    cypher: `MATCH (o:Object)\nWHERE o.name CONTAINS $search\nRETURN o.name AS name, o.objectTypeId AS typeId,\n       COALESCE(o.degree, 0) AS connections\nORDER BY o.degree DESC LIMIT 50`,
    params: { search: '' } },
  { category: 'discovery', name: 'Neighbors (1-hop)', description: 'All nodes connected to a node',
    cypher: `MATCH (n {id: $nodeId})-[r]-(neighbor)\nRETURN n, r, neighbor LIMIT 50`,
    params: { nodeId: '' } },
  { category: 'discovery', name: 'Neighbors (2-hop)', description: 'Extended neighborhood at depth 2',
    cypher: `MATCH path = (n {id: $nodeId})-[*1..2]-(end)\nRETURN path LIMIT 100`,
    params: { nodeId: '' } },

  // ═══ SPATIAL ═══
  { category: 'spatial', name: 'Objects near location', description: 'Find objects within radius of a point',
    cypher: `MATCH (o:Object)\nWHERE o.location IS NOT NULL\n  AND point.distance(o.location,\n    point({latitude: $lat, longitude: $lng})) < $radiusM\nRETURN o.name AS name, o.objectTypeId AS type,\n       round(point.distance(o.location,\n         point({latitude: $lat, longitude: $lng}))) AS distM\nORDER BY distM LIMIT 50`,
    params: { lat: '40.4168', lng: '-3.7038', radiusM: '50000' } },
  { category: 'spatial', name: 'Geo distribution', description: 'Count geo-located objects per type',
    cypher: `MATCH (o:Object)-[:INSTANCE_OF]->(t:ObjectType)\nWHERE o.location IS NOT NULL\nRETURN t.name AS type, count(o) AS geoCount\nORDER BY geoCount DESC` },
  { category: 'spatial', name: 'Distance between objects', description: 'Distance between two named objects',
    cypher: `MATCH (a:Object {name: $nameA}), (b:Object {name: $nameB})\nWHERE a.location IS NOT NULL AND b.location IS NOT NULL\nRETURN a.name, b.name,\n       round(point.distance(a.location, b.location)) AS meters`,
    params: { nameA: '', nameB: '' } },

  // ═══ SEMANTIC ═══
  { category: 'semantic', name: 'Vector similarity', description: 'Similar objects by embedding',
    cypher: `MATCH (src:Object {id: $nodeId})\nCALL db.index.vector.queryNodes(\n  'twin_object_embedding', 10, src.embedding\n) YIELD node AS sim, score\nWHERE sim.id <> src.id\nRETURN sim.name AS name, sim.objectTypeId AS type, score\nORDER BY score DESC`,
    params: { nodeId: '' } },
  { category: 'semantic', name: 'Similar types', description: 'Types connected by SIMILAR_TO',
    cypher: `MATCH (a:ObjectType)-[r:SIMILAR_TO]->(b:ObjectType)\nRETURN a.name AS from, b.name AS to,\n       r.similarity AS sim\nORDER BY r.similarity DESC` },
  { category: 'semantic', name: 'Text similarity', description: 'Compare two names via Levenshtein (APOC)',
    cypher: `MATCH (a:Object {name: $nameA}), (b:Object {name: $nameB})\nRETURN a.name, b.name,\n       apoc.text.levenshteinSimilarity(a.name, b.name) AS sim`,
    params: { nameA: '', nameB: '' } },

  // ═══ TOPOLOGY ═══
  { category: 'topology', name: 'Shortest path', description: 'Shortest path between two nodes',
    cypher: `MATCH path = shortestPath(\n  (a {name: $nameA})-[*]-(b {name: $nameB})\n)\nRETURN path`,
    params: { nameA: '', nameB: '' } },
  { category: 'topology', name: 'Dependency chain', description: 'Follow DEPENDS_ON from a type',
    cypher: `MATCH path = (s:ObjectType {name: $typeName})\n  -[:DEPENDS_ON*1..5]->(dep:ObjectType)\nRETURN path LIMIT 50`,
    params: { typeName: '' } },
  { category: 'topology', name: 'Gravitational pull', description: 'Strongest type attractions',
    cypher: `MATCH (a:ObjectType)-[r:GRAVITATIONAL_PULL]->(b:ObjectType)\nRETURN a.name AS from, b.name AS to,\n       r.gravity AS gravity\nORDER BY r.gravity DESC LIMIT 30` },
  { category: 'topology', name: 'Cross-type links', description: 'Link distribution between types',
    cypher: `MATCH (a:Object)-[:LINKED_TO]->(b:Object)\nMATCH (a)-[:INSTANCE_OF]->(ta:ObjectType)\nMATCH (b)-[:INSTANCE_OF]->(tb:ObjectType)\nRETURN ta.name AS source, tb.name AS target,\n       count(*) AS links\nORDER BY links DESC` },
  { category: 'topology', name: 'Critical path', description: 'Flow critical path through system',
    cypher: `MATCH (a:ObjectType)-[:CRITICAL_PATH]->(b:ObjectType)\nRETURN a.name AS from, a.flowRole AS role,\n       b.name AS to\nORDER BY a.flowDepth ASC` },
  { category: 'topology', name: 'Type graph (visual)', description: 'All types and relationships as graph',
    cypher: `MATCH (t:ObjectType)\nOPTIONAL MATCH (t)-[r:RELATES_TO]->(t2:ObjectType)\nRETURN t, r, t2 LIMIT 200` },

  // ═══ ANALYTICS ═══
  { category: 'analytics', name: 'Top hubs by degree', description: 'Most connected objects',
    cypher: `MATCH (o:Object)-[r]-()\nRETURN o.name AS name, count(r) AS degree\nORDER BY degree DESC LIMIT 30` },
  { category: 'analytics', name: 'Community members', description: 'All types in a community',
    cypher: `MATCH (ot:ObjectType)\nWHERE ot.communityLabel = toInteger($communityId)\nRETURN ot.name AS type, ot.hubScore AS hub,\n       ot.influenceScore AS influence\nORDER BY ot.influenceScore DESC`,
    params: { communityId: '0' } },
  { category: 'analytics', name: 'Instance count per type', description: 'How many real objects per type',
    cypher: `MATCH (o:Object)-[:INSTANCE_OF]->(t:ObjectType)\nRETURN t.name AS type, count(o) AS count\nORDER BY count DESC` },
  { category: 'analytics', name: 'Co-path discovery', description: 'Types sharing co-occurrence paths',
    cypher: `MATCH (a:ObjectType)-[r:CO_PATH]->(b:ObjectType)\nRETURN a.name AS from, b.name AS to,\n       r.coPathScore AS score\nORDER BY r.coPathScore DESC LIMIT 30` },
  { category: 'analytics', name: 'Inferred foreign keys', description: 'Discovered FK relationships',
    cypher: `MATCH (a:ObjectType)-[r:INFERRED_FK]->(b:ObjectType)\nRETURN a.name AS from, b.name AS to,\n       r.fkProperty AS property, r.confidence AS conf\nORDER BY r.confidence DESC` },
  { category: 'analytics', name: 'Embedding coverage', description: 'Check which nodes have embeddings',
    cypher: `UNWIND ['ObjectType','Object','Segment','Property','LinkPattern','Anomaly'] AS label\nCALL {\n  WITH label\n  MATCH (n)\n  WHERE label IN labels(n) AND n.userId = $userId\n  RETURN label, count(n) AS total, count(n.embeddingAt) AS embedded\n}\nRETURN label, total, embedded,\n       CASE WHEN total > 0 THEN round(embedded*100.0/total) ELSE 0 END AS pct` },

  // ═══ HEALTH ═══
  { category: 'health', name: 'Anomaly resonance map', description: 'How anomalies propagate between types',
    cypher: `MATCH (a:Anomaly)-[r:ANOMALY_RESONANCE]->(target)\nRETURN a.parentTypeName AS source,\n       a.anomalyType AS anomaly, a.severity AS severity,\n       r.resonanceType AS resonance,\n       CASE WHEN target:ObjectType THEN target.name\n            ELSE target.parentTypeName END AS target\nORDER BY a.severity DESC` },
  { category: 'health', name: 'Orphan nodes', description: 'Objects with zero connections',
    cypher: `MATCH (o:Object)\nWHERE NOT (o)-[:LINKED_TO]-()\nRETURN o.name, o.objectTypeId LIMIT 50` },
  { category: 'health', name: 'Risk types', description: 'Types with critical or warning risk',
    cypher: `MATCH (ot:ObjectType)\nWHERE ot.riskCategory IN ['critical', 'warning']\nOPTIONAL MATCH (a:Anomaly {parentTypeId: ot.id})\nRETURN ot.name AS type, ot.riskCategory AS risk,\n       ot.healthScore AS health, count(a) AS anomalies\nORDER BY ot.riskScore DESC` },
  { category: 'health', name: 'Segment correlations', description: 'Correlated segments across types',
    cypher: `MATCH (s1:Segment)-[r:SEGMENT_CORRELATION]->(s2:Segment)\nRETURN s1.parentTypeName+':'+s1.name AS from,\n       s2.parentTypeName+':'+s2.name AS to,\n       r.correlationType AS type, r.correlation AS corr\nORDER BY abs(r.correlation) DESC LIMIT 30` },
  { category: 'health', name: 'Data source freshness', description: 'Data sources by staleness',
    cypher: `MATCH (ds:DataSource)\nRETURN ds.parentTypeName AS type,\n       ds.sourceName AS source,\n       ds.freshness AS freshness\nORDER BY ds.freshness ASC` },
];

// ── Monaco setup (reuse Cypher language + Catppuccin theme from SqlEditor) ──

/** Shared ref for schema meta — updated after fetch, consumed by completion provider */
let _schemaMeta: SchemaMeta = { labels: [], propertyKeys: [], relationshipTypes: [] };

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

    // ── v3: Schema-aware autocompletion ──
    monaco.languages.registerCompletionItemProvider('cypher', {
      triggerCharacters: [':', '.', '$', '(', '['],
      provideCompletionItems: (model: any, position: any) => {
        const word = model.getWordUntilPosition(position);
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };

        // Check what character precedes the cursor
        const lineContent = model.getLineContent(position.lineNumber);
        const charBefore = lineContent[position.column - 2] || '';

        const suggestions: any[] = [];

        // After ':' → suggest labels
        if (charBefore === ':') {
          for (const label of _schemaMeta.labels) {
            suggestions.push({
              label, kind: monaco.languages.CompletionItemKind.Class,
              insertText: label, range,
              detail: 'Node label',
              sortText: '0' + label,
            });
          }
        }

        // After '[' or '-[' → suggest relationship types
        if (charBefore === '[' || charBefore === ':') {
          for (const rt of _schemaMeta.relationshipTypes) {
            suggestions.push({
              label: rt, kind: monaco.languages.CompletionItemKind.Interface,
              insertText: rt, range,
              detail: 'Relationship type',
              sortText: '1' + rt,
            });
          }
        }

        // After '.' → suggest property keys
        if (charBefore === '.') {
          for (const key of _schemaMeta.propertyKeys) {
            suggestions.push({
              label: key, kind: monaco.languages.CompletionItemKind.Property,
              insertText: key, range,
              detail: 'Property',
              sortText: '2' + key,
            });
          }
        }

        // After '$' → suggest parameter names
        if (charBefore === '$') {
          for (const p of ['userId', 'nodeId', 'nameA', 'nameB']) {
            suggestions.push({
              label: p, kind: monaco.languages.CompletionItemKind.Variable,
              insertText: p, range,
              detail: 'Parameter',
              sortText: '3' + p,
            });
          }
        }

        // Default: suggest Cypher keywords + labels + property keys + procedures
        if (suggestions.length === 0) {
          const kws = [
            'MATCH', 'WHERE', 'RETURN', 'WITH', 'ORDER BY', 'LIMIT', 'SKIP',
            'OPTIONAL MATCH', 'UNWIND', 'UNION', 'DISTINCT', 'AS', 'AND', 'OR',
            'NOT', 'IN', 'STARTS WITH', 'ENDS WITH', 'CONTAINS', 'IS NULL',
            'IS NOT NULL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
            'count', 'collect', 'sum', 'avg', 'min', 'max', 'size', 'length',
            'head', 'tail', 'last', 'nodes', 'relationships', 'type', 'labels',
            'keys', 'properties', 'id', 'toInteger', 'toFloat', 'toString',
            'point', 'point.distance', 'round', 'abs', 'coalesce',
            'EXPLAIN', 'PROFILE', 'CALL', 'YIELD', 'CYPHER 25', 'CYPHER 5',
          ];
          for (const kw of kws) {
            suggestions.push({
              label: kw, kind: monaco.languages.CompletionItemKind.Keyword,
              insertText: kw, range,
              sortText: '5' + kw,
            });
          }
          // Procedure suggestions
          const procs = [
            { name: 'db.index.fulltext.queryNodes', snippet: "db.index.fulltext.queryNodes('$1', $2) YIELD node, score" },
            { name: 'db.index.vector.queryNodes', snippet: "db.index.vector.queryNodes('$1', $2, $3) YIELD node AS sim, score" },
            { name: 'apoc.path.expandConfig', snippet: "apoc.path.expandConfig(startNode, {minLevel: 1, maxLevel: 3})" },
            { name: 'apoc.text.levenshteinSimilarity', snippet: "apoc.text.levenshteinSimilarity($1, $2)" },
            { name: 'apoc.text.fuzzyMatch', snippet: "apoc.text.fuzzyMatch($1, $2)" },
            { name: 'apoc.node.degree', snippet: "apoc.node.degree(node, 'LINKED_TO')" },
            { name: 'apoc.meta.schema', snippet: 'apoc.meta.schema() YIELD value' },
          ];
          for (const proc of procs) {
            suggestions.push({
              label: proc.name, kind: monaco.languages.CompletionItemKind.Function,
              insertText: proc.snippet, range,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              detail: 'Procedure',
              sortText: '3' + proc.name,
            });
          }
          // Relationship type suggestions
          const relTypes = [
            'LINKED_TO', 'INSTANCE_OF', 'OWNS', 'RELATES_TO', 'DEPENDS_ON',
            'INFERRED_FK', 'SHARED_KEY', 'GRAVITATIONAL_PULL', 'TEMPORAL_COHORT',
            'SIMILAR_TO', 'CRITICAL_PATH', 'CO_PATH', 'REAL_LINK',
            'ANOMALY_RESONANCE', 'SEGMENT_CORRELATION', 'STRUCTURALLY_SIMILAR',
            'SEGMENT_OF', 'PROPERTY_OF', 'LINKS', 'ANOMALY_IN', 'BRIDGES', 'FEEDS',
            ..._schemaMeta.relationshipTypes,
          ];
          const uniqueRels = [...new Set(relTypes)];
          for (const rt of uniqueRels) {
            suggestions.push({
              label: rt, kind: monaco.languages.CompletionItemKind.Interface,
              insertText: rt, range,
              detail: 'Relationship type',
              sortText: '4r' + rt,
            });
          }
          for (const label of _schemaMeta.labels) {
            suggestions.push({
              label, kind: monaco.languages.CompletionItemKind.Class,
              insertText: label, range,
              detail: 'Node label',
              sortText: '4' + label,
            });
          }
        }

        return { suggestions };
      },
    });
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
  onNodeSelect,
  selectedNodeId,
  selectedNodeName,
  isDark,
}: TwinQueryPanelProps) {
  const [query, setQuery] = useState(DEFAULT_QUERY);
  const [result, setResult] = useState<CypherResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [resultView, setResultView] = useState<ResultView>('table');
  const [showTemplates, setShowTemplates] = useState(false);
  const [templateCat, setTemplateCat] = useState<TemplateCategory>('discovery');
  const editorRef = useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);
  const templateRef = useRef<HTMLDivElement>(null);

  // v3: Query parameters — real Neo4j params instead of string replacement
  const [queryParams, setQueryParams] = useState<Record<string, string>>({});
  const [showParams, setShowParams] = useState(false);

  // v4: Query history — last 20 queries, persisted in memory
  const [queryHistory, setQueryHistory] = useState<string[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const historyIdxRef = useRef(-1);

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
      const next: Record<string, string> = {};
      for (const p of detected) {
        next[p] = prev[p] ?? '';
      }
      return next;
    });
    // Show params panel if there are user params
    if (detected.length > 0) setShowParams(true);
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

      // v3: Send params alongside the query
      const res = await fetch('/api/model/twin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'cypher-query',
          query: q,
          params: queryParams,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        setResult({ columns: [], rows: [], rowCount: 0, executionTimeMs: Date.now() - t0, error: err.error || err.message || 'Query failed' });
        return;
      }

      const data = await res.json();
      const elapsed = Date.now() - t0;

      // v3: Handle EXPLAIN/PROFILE plan responses
      if (data.type === 'explain' || data.type === 'profile') {
        setResult({
          columns: [],
          rows: [],
          rowCount: 0,
          executionTimeMs: elapsed,
          plan: data.plan,
          planType: data.type,
        });
        setResultView('plan');
        return;
      }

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

      // Notify parent about graph results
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
  handleRunRef.current = handleRun;
  historyRef.current = queryHistory;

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
    const cypher = tmpl.cypher;
    setQuery(cypher);
    setShowTemplates(false);

    // v3: Pre-fill params from template + selected node context
    const newParams: Record<string, string> = { ...(tmpl.params || {}) };
    if (selectedNodeId && 'nodeId' in newParams) {
      newParams.nodeId = selectedNodeId;
    }
    if (selectedNodeName) {
      if ('nameA' in newParams) newParams.nameA = selectedNodeName;
    }
    setQueryParams(newParams);
    if (Object.keys(newParams).length > 0) setShowParams(true);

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
          <button
            className={`${css.tab} ${resultView === 'plan' ? css.tabActive : ''}`}
            onClick={() => setResultView('plan')}
            title="EXPLAIN / PROFILE"
          >
            Plan
          </button>
        </div>

        {/* Templates — categorized browser */}
        <div style={{ position: 'relative' }} ref={templateRef}>
          <button
            className={`${css.templateBtn} ${showTemplates ? css.tabActive : ''}`}
            onClick={() => setShowTemplates(p => !p)}
          >
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <rect x="2" y="2" width="12" height="12" rx="2" />
              <path d="M5 6h6M5 8h4M5 10h5" />
            </svg>
            Templates
          </button>
          {showTemplates && (
            <div className={css.templateBrowser}>
              {/* Category tabs */}
              <div className={css.catTabs}>
                {CATEGORIES.map(cat => (
                  <button
                    key={cat}
                    className={`${css.catTab} ${templateCat === cat ? css.catTabActive : ''}`}
                    onClick={() => setTemplateCat(cat)}
                    title={CAT_LABEL[cat]}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <path d={CAT_ICON[cat]} />
                    </svg>
                    <span>{CAT_LABEL[cat]}</span>
                  </button>
                ))}
              </div>
              {/* Template list for active category */}
              <div className={css.catTemplates}>
                {TEMPLATES.filter(t => t.category === templateCat).map(t => (
                  <div key={t.name} className={css.templateItem} onClick={() => insertTemplate(t)}>
                    <span className={css.templateName}>{t.name}</span>
                    <span className={css.templateDesc}>{t.description}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* History */}
        {queryHistory.length > 0 && (
          <button
            className={`${css.templateBtn} ${showHistory ? css.tabActive : ''}`}
            onClick={() => setShowHistory(p => !p)}
            title="Query history (⌘↑/↓)"
          >
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="8" cy="8" r="6" /><path d="M8 4.5V8l2.5 1.5" />
            </svg>
            History
          </button>
        )}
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

        {/* Params toggle */}
        {Object.keys(queryParams).length > 0 && (
          <button
            className={`${css.templateBtn} ${showParams ? css.tabActive : ''}`}
            onClick={() => setShowParams(p => !p)}
            title="Query parameters"
            style={showParams ? { background: 'rgba(137, 180, 250, 0.1)', borderColor: 'rgba(137, 180, 250, 0.3)', color: '#89b4fa' } : undefined}
          >
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M4 2v12M12 2v12M2 6h12M2 10h12" />
            </svg>
            Params ({Object.keys(queryParams).length})
          </button>
        )}

        {/* Right side */}
        <div className={css.headerRight}>
          {result && !result.error && (
            <span className={css.stats}>
              {result.planType
                ? `${result.planType.toUpperCase()} plan`
                : `${result.rowCount} rows · ${result.executionTimeMs}ms`}
            </span>
          )}

          {/* v3: Export buttons */}
          {result && !result.error && result.rows.length > 0 && (
            <>
              <button className={css.templateBtn} onClick={exportCSV} title="Export CSV">
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M2 10v3h12v-3M8 2v8M5 7l3 3 3-3" />
                </svg>
                CSV
              </button>
              <button className={css.templateBtn} onClick={exportJSON} title="Export JSON">
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M2 10v3h12v-3M8 2v8M5 7l3 3 3-3" />
                </svg>
                JSON
              </button>
            </>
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
          {/* v3: Params panel */}
          {showParams && Object.keys(queryParams).length > 0 && (
            <div className={css.paramsPanel}>
              <div className={css.paramsPanelTitle}>
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M4 2v12M12 2v12M2 6h12M2 10h12" />
                </svg>
                Parameters
              </div>
              {Object.entries(queryParams).map(([key, val]) => (
                <div key={key} className={css.paramRow}>
                  <span className={css.paramKey}>${key}</span>
                  <input
                    className={css.paramInput}
                    value={val}
                    onChange={e => setQueryParams(prev => ({ ...prev, [key]: e.target.value }))}
                    placeholder={key === 'nodeId' ? (selectedNodeId || 'node ID...') : `value for $${key}`}
                    spellCheck={false}
                  />
                </div>
              ))}
            </div>
          )}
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
          <div className={css.resultsHeader}>
            <span className={css.resultsTitle}>
              {resultView === 'plan' ? 'Execution Plan' : resultView === 'graph' ? 'Graph' : 'Results'}
            </span>
            {resultView === 'graph' && result?.graphData && (
              <span className={css.stats}>
                {result.graphData.nodes.length} nodes · {result.graphData.edges.length} edges
              </span>
            )}
            {resultView === 'plan' && result?.planType && (
              <span className={css.stats}>{result.planType.toUpperCase()}</span>
            )}
          </div>
          <div className={`${css.resultsBody} ${resultView === 'graph' ? css.resultsBodyGraph : css.resultsBodyTable}`}>

            {/* ═══════════════════════════════════════════════════
                PLAN VIEW — EXPLAIN/PROFILE execution plan tree
                ═══════════════════════════════════════════════════ */}
            {resultView === 'plan' && (
              <>
                {!result && !isRunning && (
                  <div className={css.empty}>
                    <svg className={css.emptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2" />
                      <rect x="9" y="3" width="6" height="4" rx="1" />
                      <path d="M9 12h6M9 16h4" />
                    </svg>
                    <div className={css.emptyTitle}>Query execution plan</div>
                    <div className={css.emptyDesc}>Prefix your query with EXPLAIN or PROFILE to see the plan</div>
                  </div>
                )}
                {isRunning && (
                  <div className={css.empty}>
                    <div className={css.spinner} />
                    <div style={{ color: '#6c7086', fontSize: 11 }}>Analyzing…</div>
                  </div>
                )}
                {result?.error && <div className={css.error}>{result.error}</div>}
                {result?.plan && <PlanTree plan={result.plan} isProfile={result.planType === 'profile'} />}
                {result && !result.error && !result.plan && (
                  <div className={css.empty}>
                    <div className={css.emptyTitle}>No plan data</div>
                    <div className={css.emptyDesc}>
                      Prefix your query with <code style={{ color: '#cba6f7', background: 'rgba(203,166,247,0.1)', padding: '1px 4px', borderRadius: 3 }}>EXPLAIN</code> or{' '}
                      <code style={{ color: '#cba6f7', background: 'rgba(203,166,247,0.1)', padding: '1px 4px', borderRadius: 3 }}>PROFILE</code> to see the execution plan.
                    </div>
                  </div>
                )}
              </>
            )}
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
                    onNodeSelect={onNodeSelect}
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
// GRAPH RESULT CANVAS — Mini NVL renderer for query results
//
// v3.1: Nodes are draggable. Node click selects in the MAIN Twin
// DetailPanel (via onNodeSelect prop), not an internal inspector.
// Scroll-wheel zoom. Right-click context menu for explore/dismiss.
// ══════════════════════════════════════════════════════════════════

function GraphResultCanvas({ graphData, isDark, onNodeSelect, onQueryFromNode }: {
  graphData: NonNullable<CypherResult['graphData']>;
  isDark: boolean;
  onNodeSelect?: (nodeId: string | null) => void;
  onQueryFromNode: (nodeId: string, nodeName: string) => void;
}) {
  const nvlRef = useRef<NVLClass>(null);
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
      // Select in the MAIN Twin DetailPanel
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
      setCtxMenu({ nodeId: n.id, x: e.clientX, y: e.clientY });
    },
    onCanvasRightClick: () => setCtxMenu(null),
    // v3.1: Drag nodes — pin them in place after dragging
    onDrag: (ns: NvlNode[]) => {
      for (const n of ns) nvlRef.current?.pinNode(n.id);
    },
    onPan: true,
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
  const ctxNode = ctxMenu ? graphData.nodes.find(n => n.id === ctxMenu.nodeId) : null;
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

      {/* ── Context menu (right-click) ── */}
      {ctxMenu && ctxNode && (
        <div
          className={css.ctxMenu}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          onMouseDown={e => e.stopPropagation()}
        >
          {/* Inspect in main panel */}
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
// Renders the Neo4j query plan as a collapsible tree with operator
// types, estimated/actual rows, and db hits (for PROFILE).
// ══════════════════════════════════════════════════════════════════

function PlanTree({ plan, isProfile }: { plan: PlanNode; isProfile: boolean }) {
  return (
    <div style={{ padding: '8px 12px', overflow: 'auto', height: '100%', fontFamily: "'SF Mono', 'Fira Code', monospace", fontSize: 11 }}>
      <div style={{ marginBottom: 8, color: '#6c7086', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
        {isProfile ? 'Profile' : 'Explain'} Plan
      </div>
      <PlanNodeRow node={plan} depth={0} isProfile={isProfile} />
    </div>
  );
}

function PlanNodeRow({ node, depth, isProfile }: { node: PlanNode; depth: number; isProfile: boolean }) {
  const [collapsed, setCollapsed] = useState(depth > 3);
  const hasChildren = node.children && node.children.length > 0;
  const indent = depth * 20;

  // Color-code operators
  const opColor = node.operatorType.includes('Scan') ? '#f38ba8'
    : node.operatorType.includes('Seek') || node.operatorType.includes('Index') ? '#a6e3a1'
    : node.operatorType.includes('Filter') ? '#f9e2af'
    : node.operatorType.includes('Expand') ? '#89b4fa'
    : node.operatorType.includes('Join') ? '#cba6f7'
    : node.operatorType.includes('Projection') ? '#94e2d5'
    : '#cdd6f4';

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
        {/* Collapse indicator */}
        <span style={{ width: 12, textAlign: 'center', color: '#45475a', fontSize: 9, flexShrink: 0 }}>
          {hasChildren ? (collapsed ? '▶' : '▼') : '·'}
        </span>

        {/* Operator name */}
        <span style={{ color: opColor, fontWeight: 600, minWidth: 120 }}>
          {node.operatorType}
        </span>

        {/* Estimated rows */}
        {node.estRows != null && (
          <span style={{ color: '#6c7086', fontSize: 10 }}>
            est: {typeof node.estRows === 'number' ? Math.round(node.estRows).toLocaleString() : node.estRows}
          </span>
        )}

        {/* Actual rows (PROFILE only) */}
        {isProfile && node.rows != null && (
          <span style={{ color: '#a6e3a1', fontSize: 10 }}>
            rows: {typeof node.rows === 'number' ? node.rows.toLocaleString() : node.rows}
          </span>
        )}

        {/* DB hits (PROFILE only) */}
        {isProfile && node.dbHits != null && (
          <span style={{
            color: (node.dbHits as number) > 10000 ? '#f38ba8' : (node.dbHits as number) > 1000 ? '#f9e2af' : '#6c7086',
            fontSize: 10,
          }}>
            hits: {typeof node.dbHits === 'number' ? node.dbHits.toLocaleString() : node.dbHits}
          </span>
        )}

        {/* Identifiers */}
        {node.identifiers.length > 0 && (
          <span style={{ color: '#45475a', fontSize: 10, marginLeft: 'auto' }}>
            {node.identifiers.join(', ')}
          </span>
        )}
      </div>

      {/* Children */}
      {hasChildren && !collapsed && node.children.map((child, i) => (
        <PlanNodeRow key={i} node={child} depth={depth + 1} isProfile={isProfile} />
      ))}
    </div>
  );
}