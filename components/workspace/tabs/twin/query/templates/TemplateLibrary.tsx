// components/workspace/tabs/twin/query/templates/TemplateLibrary.tsx
// ══════════════════════════════════════════════════════════════════
// Template Library — Full-screen categorized Cypher template browser
//
// Extracted from TwinQueryPanel to keep the parent lean.
// Renders as a modal overlay anchored to the panel, with 6 category
// tabs, search, and click-to-insert. Breathable layout.
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import css from './TemplateLibrary.module.css';

// ═══════════════════════════════════════════════════════════════
// TYPES + DATA
// ═══════════════════════════════════════════════════════════════

export type TemplateCategory = 'discovery' | 'spatial' | 'semantic' | 'topology' | 'analytics' | 'health';

export interface QueryTemplate {
  name: string;
  description: string;
  cypher: string;
  params?: Record<string, string>;
}

export interface CategorizedTemplate extends QueryTemplate {
  category: TemplateCategory;
}

const CATEGORIES: TemplateCategory[] = ['discovery', 'spatial', 'semantic', 'topology', 'analytics', 'health'];

const CAT_META: Record<TemplateCategory, { label: string; icon: string; desc: string }> = {
  discovery: {
    label: 'Discovery',
    icon: 'M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z',
    desc: 'Search and find nodes',
  },
  spatial: {
    label: 'Spatial',
    icon: 'M17.657 16.657L13.414 20.9a2 2 0 01-2.828 0l-4.243-4.243a8 8 0 1111.314 0z',
    desc: 'Location-based queries',
  },
  semantic: {
    label: 'Semantic',
    icon: 'M4 6h16M4 10h16M4 14h10M4 18h6',
    desc: 'Similarity and meaning',
  },
  topology: {
    label: 'Topology',
    icon: 'M13 10V3L4 14h7v7l9-11h-7z',
    desc: 'Paths, chains, structure',
  },
  analytics: {
    label: 'Analytics',
    icon: 'M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6m6 0h6m-6 0V9a2 2 0 012-2h2a2 2 0 012 2v10m0 0h6V5a2 2 0 00-2-2h-2a2 2 0 00-2 2v14',
    desc: 'Hubs, communities, stats',
  },
  health: {
    label: 'Health',
    icon: 'M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z',
    desc: 'Anomalies, risk, quality',
  },
};

export const TEMPLATES: CategorizedTemplate[] = [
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

// ═══════════════════════════════════════════════════════════════
// PROPS
// ═══════════════════════════════════════════════════════════════

export interface TemplateLibraryProps {
  onSelect: (template: CategorizedTemplate) => void;
  onClose: () => void;
}

// ═══════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════

export default function TemplateLibrary({ onSelect, onClose }: TemplateLibraryProps) {
  const [activeCat, setActiveCat] = useState<TemplateCategory>('discovery');
  const [search, setSearch] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  // Close on Escape
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  // Filtered templates
  const filtered = useMemo(() => {
    let list = TEMPLATES.filter(t => t.category === activeCat);
    if (search.trim()) {
      const q = search.toLowerCase();
      list = TEMPLATES.filter(t =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.cypher.toLowerCase().includes(q)
      );
    }
    return list;
  }, [activeCat, search]);

  return (
    <div className={css.overlay}>
      <div className={css.panel} ref={panelRef}>
        {/* Header */}
        <div className={css.header}>
          <span className={css.title}>Templates</span>
          <span className={css.count}>{TEMPLATES.length} queries</span>
          <div className={css.searchWrap}>
            <svg className={css.searchIcon} width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              className={css.search}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search templates..."
              spellCheck={false}
              autoFocus
            />
            {search && (
              <button className={css.searchClear} onClick={() => setSearch('')}>×</button>
            )}
          </div>
          <button className={css.closeBtn} onClick={onClose}>×</button>
        </div>

        {/* Body: sidebar + list */}
        <div className={css.body}>
          {/* Category sidebar */}
          <div className={css.sidebar}>
            {CATEGORIES.map(cat => {
              const meta = CAT_META[cat];
              const count = TEMPLATES.filter(t => t.category === cat).length;
              const active = activeCat === cat && !search.trim();
              return (
                <button
                  key={cat}
                  className={`${css.catBtn} ${active ? css.catBtnActive : ''}`}
                  onClick={() => { setActiveCat(cat); setSearch(''); }}
                >
                  <svg className={css.catIcon} width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d={meta.icon} />
                  </svg>
                  <div className={css.catText}>
                    <span className={css.catLabel}>{meta.label}</span>
                    <span className={css.catDesc}>{meta.desc}</span>
                  </div>
                  <span className={css.catCount}>{count}</span>
                </button>
              );
            })}
          </div>

          {/* Template list */}
          <div className={css.list}>
            {search.trim() && (
              <div className={css.searchResult}>
                {filtered.length} result{filtered.length !== 1 ? 's' : ''} for "{search}"
              </div>
            )}
            {filtered.length === 0 && (
              <div className={css.empty}>No templates match your search</div>
            )}
            {filtered.map(t => (
              <button
                key={t.name}
                className={css.item}
                onClick={() => onSelect(t)}
              >
                <div className={css.itemHeader}>
                  <span className={css.itemName}>{t.name}</span>
                  {t.params && (
                    <span className={css.itemParams}>
                      {Object.keys(t.params).map(k => `$${k}`).join(', ')}
                    </span>
                  )}
                </div>
                <span className={css.itemDesc}>{t.description}</span>
                <pre className={css.itemPreview}>{t.cypher.split('\n').slice(0, 2).join('\n')}</pre>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}