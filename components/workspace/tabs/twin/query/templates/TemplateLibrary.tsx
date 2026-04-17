// components/workspace/tabs/twin/query/templates/TemplateLibrary.tsx
// ══════════════════════════════════════════════════════════════════
// Template Library — Full-screen categorized SQL template browser
//
// Extracted from TwinQueryPanel to keep the parent lean.
// Renders as a modal overlay anchored to the panel, with 6 category
// tabs, search, and click-to-insert. Breathable layout.
// ══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import css from './TemplateLibrary.module.css';

// ═══════════════════════════════════════════════════════════════
// TYPES + DATA
// ═══════════════════════════════════════════════════════════════

export type TemplateCategory = 'discovery' | 'spatial' | 'semantic' | 'topology' | 'analytics';

export interface QueryTemplate {
  name: string;
  description: string;
  sql: string;
  params?: Record<string, string>;
}

export interface CategorizedTemplate extends QueryTemplate {
  category: TemplateCategory;
}

const CATEGORIES: TemplateCategory[] = ['discovery', 'spatial', 'semantic', 'topology', 'analytics'];

const CAT_META: Record<TemplateCategory, { label: string; icon: string; desc: string }> = {
  discovery: { label: 'Discovery', icon: 'search', desc: 'Search and find nodes' },
  spatial:   { label: 'Spatial',   icon: 'map-marker', desc: 'Location and properties' },
  semantic:  { label: 'Semantic',  icon: 'learning', desc: 'Types, links, similarity' },
  topology:  { label: 'Topology',  icon: 'layout', desc: 'Paths, chains, structure' },
  analytics: { label: 'Analytics', icon: 'chart', desc: 'Hubs, counts, stats' },
};

export const TEMPLATES: CategorizedTemplate[] = [
  // ═══ DISCOVERY ═══
  { category: 'discovery', name: 'All Object Types', description: 'Types with instance counts and status',
    sql: `SELECT ot.id, ot.name AS type, ot.description,
       (SELECT COUNT(*) FROM objects o
        WHERE o.object_type_id = ot.id AND o.status = 'active') AS objects,
       ot.status
FROM object_types ot
WHERE ot.user_id = $userId
  AND ot.status != 'archived'
ORDER BY objects DESC` },
  { category: 'discovery', name: 'Search across all nodes', description: 'Find objects or types by name (multi-value: comma-separated)',
    sql: `WITH terms AS (
  SELECT trim(t) AS term FROM unnest(string_to_array($search, ',')) t
  WHERE trim(t) != ''
),
results AS (
  SELECT name, 'ObjectType' AS label, id
  FROM object_types
  WHERE user_id = $userId AND status != 'archived'
    AND (NOT EXISTS (SELECT 1 FROM terms)
         OR EXISTS (SELECT 1 FROM terms WHERE name ILIKE '%' || term || '%'))
  UNION ALL
  SELECT name, 'Object' AS label, id
  FROM objects
  WHERE user_id = $userId AND status = 'active'
    AND (NOT EXISTS (SELECT 1 FROM terms)
         OR EXISTS (SELECT 1 FROM terms WHERE name ILIKE '%' || term || '%'))
)
SELECT name, label, id FROM results
ORDER BY name LIMIT 50`,
    params: { search: '' } },
  { category: 'discovery', name: 'Find object by name', description: 'Partial name match (multi-value: comma-separated)',
    sql: `WITH terms AS (
  SELECT trim(t) AS term FROM unnest(string_to_array($search, ',')) t
  WHERE trim(t) != ''
)
SELECT o.name, ot.name AS type, o.id, o.object_type_id
FROM objects o
JOIN object_types ot ON o.object_type_id = ot.id
WHERE o.user_id = $userId AND o.status = 'active'
  AND (NOT EXISTS (SELECT 1 FROM terms)
       OR EXISTS (SELECT 1 FROM terms WHERE o.name ILIKE '%' || term || '%'))
ORDER BY o.name LIMIT 50`,
    params: { search: '' } },
  { category: 'discovery', name: 'Neighbors (1-hop)', description: 'All relationships — INSTANCE_OF + RELATES_TO + LINKED_TO (multi-value)',
    sql: `-- INSTANCE_OF: objects → their ObjectType
SELECT o.name AS source, o.id AS source_id,
       'INSTANCE_OF' AS link_type,
       ot.name AS neighbor, ot.id AS target_id
FROM objects o
JOIN object_types ot ON o.object_type_id = ot.id
WHERE o.user_id = $userId
  AND (ot.name ILIKE '%' || $nodeId || '%'
       OR o.name ILIKE '%' || $nodeId || '%')

UNION ALL

-- RELATES_TO: ObjectType → ObjectType via link_types
SELECT ot1.name AS source, ot1.id AS source_id,
       lt.display_name AS link_type,
       ot2.name AS neighbor, ot2.id AS target_id
FROM link_types lt
JOIN object_types ot1 ON lt.source_type_id = ot1.id
JOIN object_types ot2 ON lt.target_type_id = ot2.id
WHERE lt.user_id = $userId AND lt.status = 'active'
  AND (ot1.name ILIKE '%' || $nodeId || '%'
       OR ot2.name ILIKE '%' || $nodeId || '%')

UNION ALL

-- LINKED_TO: object → object via object_links
SELECT o.name AS source, o.id AS source_id,
       COALESCE(lt.display_name, 'LINKED_TO') AS link_type,
       o2.name AS neighbor, o2.id AS target_id
FROM object_links ol
JOIN objects o ON ol.source_object_id = o.id
JOIN objects o2 ON ol.target_object_id = o2.id
LEFT JOIN link_types lt ON ol.link_type_id = lt.id
WHERE ol.user_id = $userId
  AND (o.name ILIKE '%' || $nodeId || '%'
       OR o2.name ILIKE '%' || $nodeId || '%')

LIMIT 100`,
    params: { nodeId: '' } },
  { category: 'discovery', name: 'Neighbors (2-hop)', description: 'Connections depth 2 — objects or types (multi-value)',
    sql: `WITH terms AS (
  SELECT trim(t) AS term FROM unnest(string_to_array($nodeId, ',')) t
  WHERE trim(t) != ''
),
targets AS (
  SELECT DISTINCT o.id FROM objects o, terms t
  WHERE o.user_id = $userId
    AND (o.id::text = t.term OR o.name ILIKE '%' || t.term || '%')
  UNION
  SELECT DISTINCT o.id FROM objects o
  JOIN object_types ot ON o.object_type_id = ot.id
  CROSS JOIN terms t
  WHERE o.user_id = $userId
    AND (ot.id::text = t.term OR ot.name ILIKE '%' || t.term || '%')
),
all_links AS (
  SELECT ol.source_object_id AS source_id, ol.target_object_id AS target_id,
         lt.display_name AS link_type
  FROM object_links ol
  LEFT JOIN link_types lt ON ol.link_type_id = lt.id
  WHERE ol.user_id = $userId
    AND (ol.source_object_id IN (SELECT id FROM targets)
         OR ol.target_object_id IN (SELECT id FROM targets))
  UNION
  SELECT ol.source_object_id, ol.target_object_id, lt.display_name
  FROM object_links ol
  LEFT JOIN link_types lt ON ol.link_type_id = lt.id
  WHERE ol.user_id = $userId
    AND (ol.source_object_id IN (
           SELECT CASE WHEN source_object_id IN (SELECT id FROM targets)
                       THEN target_object_id ELSE source_object_id END
           FROM object_links WHERE user_id = $userId
             AND (source_object_id IN (SELECT id FROM targets)
                  OR target_object_id IN (SELECT id FROM targets))
         )
         OR ol.target_object_id IN (
           SELECT CASE WHEN source_object_id IN (SELECT id FROM targets)
                       THEN target_object_id ELSE source_object_id END
           FROM object_links WHERE user_id = $userId
             AND (source_object_id IN (SELECT id FROM targets)
                  OR target_object_id IN (SELECT id FROM targets))
         ))
)
SELECT o1.name AS source, al.source_id,
       al.link_type,
       o2.name AS neighbor, al.target_id
FROM all_links al
JOIN objects o1 ON al.source_id = o1.id
JOIN objects o2 ON al.target_id = o2.id
LIMIT 100`,
    params: { nodeId: '' } },

  // ═══ SPATIAL ═══
  { category: 'spatial', name: 'Objects with location', description: 'Objects with lat/lng — optional type filter',
    sql: `SELECT o.name, ot.name AS type, o.id,
       o.properties->>'latitude' AS lat,
       o.properties->>'longitude' AS lng
FROM objects_resolved o
JOIN object_types ot ON o.object_type_id = ot.id
WHERE o.user_id = $userId
  AND o.properties->>'latitude' IS NOT NULL
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
ORDER BY ot.name, o.name LIMIT 50`,
    params: { typeFilter: '' } },
  { category: 'spatial', name: 'Geo distribution', description: 'Count geo-located objects per type — optional type filter',
    sql: `SELECT ot.name AS type, COUNT(*) AS geo_count
FROM objects_resolved o
JOIN object_types ot ON o.object_type_id = ot.id
WHERE o.user_id = $userId
  AND o.properties->>'latitude' IS NOT NULL
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
GROUP BY ot.name
ORDER BY geo_count DESC`,
    params: { typeFilter: '' } },
  { category: 'spatial', name: 'Objects by property value', description: 'Search inside object properties — propName optional (searches all if empty)',
    sql: `SELECT o.name, ot.name AS type, o.id,
       CASE WHEN $propName != ''
            THEN o.properties->>$propName
            ELSE NULL END AS value
FROM objects_resolved o
JOIN object_types ot ON o.object_type_id = ot.id
WHERE o.user_id = $userId AND o.status = 'active'
  AND CASE
    WHEN $propName != '' AND $propValue != ''
      THEN o.properties->>$propName ILIKE '%' || $propValue || '%'
    WHEN $propName = '' AND $propValue != ''
      THEN o.properties::text ILIKE '%' || $propValue || '%'
    WHEN $propName != '' AND $propValue = ''
      THEN o.properties->>$propName IS NOT NULL
    ELSE TRUE
  END
ORDER BY ot.name, o.name LIMIT 50`,
    params: { propName: '', propValue: '' } },

  // ═══ SEMANTIC ═══
  { category: 'semantic', name: 'Types with shared link types', description: 'Schema-level relationships between types — optional type filter',
    sql: `SELECT ot1.name AS source_type, ot1.id AS source_id,
       lt.display_name AS link, lt.cardinality,
       ot2.name AS target_type, ot2.id AS target_id
FROM link_types lt
JOIN object_types ot1 ON lt.source_type_id = ot1.id
JOIN object_types ot2 ON lt.target_type_id = ot2.id
WHERE lt.user_id = $userId AND lt.status = 'active'
  AND ($typeFilter = ''
       OR ot1.name ILIKE '%' || $typeFilter || '%'
       OR ot2.name ILIKE '%' || $typeFilter || '%')
ORDER BY ot1.name, lt.display_name`,
    params: { typeFilter: '' } },
  { category: 'semantic', name: 'Property schema comparison', description: 'Property definitions per type — optional type filter',
    sql: `SELECT ot.name AS type, p.display_name AS property,
       p.data_type, p.column_name,
       CASE WHEN p.role = 'primary' THEN 'PK'
            WHEN p.role = 'title' THEN 'Title'
            ELSE '' END AS badge
FROM object_type_properties p
JOIN object_types ot ON p.object_type_id = ot.id
WHERE ot.user_id = $userId AND p.enabled = true
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
ORDER BY ot.name, p.sort_order`,
    params: { typeFilter: '' } },
  { category: 'semantic', name: 'Name similarity', description: 'Find objects with similar names — search required to avoid cross join',
    sql: `SELECT a.name AS source, ot_a.name AS source_type, a.id AS source_id,
       b.name AS neighbor, ot_b.name AS target_type, b.id AS target_id
FROM objects a
JOIN objects b ON a.id < b.id AND b.user_id = $userId
JOIN object_types ot_a ON a.object_type_id = ot_a.id
JOIN object_types ot_b ON b.object_type_id = ot_b.id
WHERE a.user_id = $userId
  AND a.status = 'active' AND b.status = 'active'
  AND $search != ''
  AND a.name ILIKE '%' || $search || '%'
  AND b.name ILIKE '%' || $search || '%'
ORDER BY a.name, b.name LIMIT 50`,
    params: { search: '' } },

  // ═══ TOPOLOGY ═══
  { category: 'topology', name: 'Shortest path (types)', description: 'Find how two types are connected through link types',
    sql: `WITH RECURSIVE path AS (
  SELECT lt.source_type_id AS from_id, lt.target_type_id AS current_id,
         ARRAY[lt.source_type_id, lt.target_type_id] AS chain,
         ARRAY[lt.display_name] AS links, 1 AS depth
  FROM link_types lt
  JOIN object_types ot ON lt.source_type_id = ot.id
  WHERE lt.user_id = $userId AND lt.status = 'active'
    AND ot.name ILIKE '%' || $fromType || '%'
  UNION ALL
  SELECT p.from_id, lt.target_type_id,
         p.chain || lt.target_type_id,
         p.links || lt.display_name, p.depth + 1
  FROM path p
  JOIN link_types lt ON lt.source_type_id = p.current_id
  WHERE lt.user_id = $userId AND lt.status = 'active'
    AND lt.target_type_id != ALL(p.chain) AND p.depth < 5
),
destination AS (
  SELECT id FROM object_types
  WHERE user_id = $userId AND name ILIKE '%' || $toType || '%'
  LIMIT 1
),
best AS (
  SELECT chain, links, depth FROM path
  WHERE current_id = (SELECT id FROM destination)
  ORDER BY depth LIMIT 1
),
steps AS (
  SELECT chain[i] AS source_id, chain[i+1] AS target_id,
         links[i] AS link_type, i AS step
  FROM best, generate_series(1, array_length(chain, 1) - 1) AS i
)
SELECT ot1.name AS source, s.source_id,
       s.link_type,
       ot2.name AS neighbor, s.target_id,
       s.step
FROM steps s
JOIN object_types ot1 ON s.source_id = ot1.id
JOIN object_types ot2 ON s.target_id = ot2.id
ORDER BY s.step`,
    params: { fromType: '', toType: '' } },
  { category: 'topology', name: 'Cross-type links', description: 'Real link counts between types — optional type filter',
    sql: `SELECT ot1.name AS source_type, ot1.id AS source_id,
       COALESCE(lt.display_name, 'LINKED_TO') AS link_type,
       ot2.name AS target_type, ot2.id AS target_id,
       COUNT(*) AS link_count
FROM object_links ol
JOIN objects o1 ON ol.source_object_id = o1.id
JOIN objects o2 ON ol.target_object_id = o2.id
JOIN object_types ot1 ON o1.object_type_id = ot1.id
JOIN object_types ot2 ON o2.object_type_id = ot2.id
LEFT JOIN link_types lt ON ol.link_type_id = lt.id
WHERE ol.user_id = $userId
  AND ($typeFilter = ''
       OR ot1.name ILIKE '%' || $typeFilter || '%'
       OR ot2.name ILIKE '%' || $typeFilter || '%')
GROUP BY ot1.name, ot1.id, ot2.name, ot2.id, lt.display_name
ORDER BY link_count DESC`,
    params: { typeFilter: '' } },
  { category: 'topology', name: 'Type graph overview', description: 'Full schema map — all types, links, and instance counts',
    sql: `SELECT ot.name AS source, ot.id AS source_id,
       lt.display_name AS link_type, lt.cardinality,
       ot2.name AS neighbor, ot2.id AS target_id,
       (SELECT COUNT(*) FROM objects WHERE object_type_id = ot.id AND status = 'active') AS source_instances,
       (SELECT COUNT(*) FROM objects WHERE object_type_id = ot2.id AND status = 'active') AS target_instances
FROM object_types ot
LEFT JOIN link_types lt ON (lt.source_type_id = ot.id OR lt.target_type_id = ot.id) AND lt.status = 'active'
LEFT JOIN object_types ot2 ON ot2.id = CASE WHEN lt.source_type_id = ot.id THEN lt.target_type_id ELSE lt.source_type_id END
WHERE ot.user_id = $userId AND ot.status != 'archived'
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
ORDER BY ot.name, lt.display_name LIMIT 200`,
    params: { typeFilter: '' } },
  // ═══ ANALYTICS ═══
  { category: 'analytics', name: 'Top hubs by degree', description: 'Most connected objects — optional type filter',
    sql: `SELECT o.name, ot.name AS type, o.id, COUNT(*) AS degree
FROM (
  SELECT source_object_id AS obj_id FROM object_links WHERE user_id = $userId
  UNION ALL
  SELECT target_object_id FROM object_links WHERE user_id = $userId
) links
JOIN objects o ON links.obj_id = o.id
JOIN object_types ot ON o.object_type_id = ot.id
WHERE o.status = 'active'
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
GROUP BY o.id, o.name, ot.name
ORDER BY degree DESC LIMIT 30`,
    params: { typeFilter: '' } },
  { category: 'analytics', name: 'Instance count per type', description: 'Objects per type with link counts — optional type filter',
    sql: `SELECT ot.name AS type, ot.id,
       COUNT(DISTINCT o.id) AS instances,
       COUNT(DISTINCT ol.id) AS links
FROM object_types ot
LEFT JOIN objects o ON o.object_type_id = ot.id AND o.status = 'active'
LEFT JOIN object_links ol ON ol.source_object_id = o.id OR ol.target_object_id = o.id
WHERE ot.user_id = $userId AND ot.status != 'archived'
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
GROUP BY ot.id, ot.name
ORDER BY instances DESC`,
    params: { typeFilter: '' } },
  { category: 'analytics', name: 'Link type usage', description: 'Real link counts per link type definition — optional type filter',
    sql: `SELECT lt.display_name AS link_type,
       ot1.name AS source_type, ot2.name AS target_type,
       lt.cardinality,
       COUNT(ol.id) AS usage_count
FROM link_types lt
JOIN object_types ot1 ON lt.source_type_id = ot1.id
JOIN object_types ot2 ON lt.target_type_id = ot2.id
LEFT JOIN object_links ol ON ol.link_type_id = lt.id
WHERE lt.user_id = $userId AND lt.status = 'active'
  AND ($typeFilter = ''
       OR ot1.name ILIKE '%' || $typeFilter || '%'
       OR ot2.name ILIKE '%' || $typeFilter || '%')
GROUP BY lt.id, lt.display_name, ot1.name, ot2.name, lt.cardinality
ORDER BY usage_count DESC`,
    params: { typeFilter: '' } },
  { category: 'analytics', name: 'Link coverage', description: 'How connected is each type — linked vs unlinked objects',
    sql: `SELECT ot.name AS type,
       COUNT(DISTINCT o.id) AS total_objects,
       COUNT(DISTINCT CASE WHEN ol.id IS NOT NULL THEN o.id END) AS linked,
       COUNT(DISTINCT CASE WHEN ol.id IS NULL THEN o.id END) AS unlinked,
       CASE WHEN COUNT(DISTINCT o.id) > 0
            THEN ROUND(100.0 * COUNT(DISTINCT CASE WHEN ol.id IS NOT NULL THEN o.id END) / COUNT(DISTINCT o.id))
            ELSE 0 END AS coverage_pct
FROM object_types ot
LEFT JOIN objects o ON o.object_type_id = ot.id AND o.status = 'active'
LEFT JOIN object_links ol ON ol.source_object_id = o.id OR ol.target_object_id = o.id
WHERE ot.user_id = $userId AND ot.status != 'archived'
  AND ($typeFilter = '' OR ot.name ILIKE '%' || $typeFilter || '%')
GROUP BY ot.id, ot.name
ORDER BY coverage_pct ASC, total_objects DESC`,
    params: { typeFilter: '' } },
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
        t.sql.toLowerCase().includes(q)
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
            <span className={css.searchIcon}>{renderIconByName('search', 13, 'var(--ws-text-quaternary, #45475a)')}</span>
            <input
              className={css.search}
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search templates..."
              spellCheck={false}
              autoFocus
            />
            {search && (
              <button className={css.searchClear} onClick={() => setSearch('')}>{renderIconByName('cross', 10)}</button>
            )}
          </div>
          <button className={css.closeBtn} onClick={onClose}>{renderIconByName('cross', 14)}</button>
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
                  <span className={css.catIcon}>
                    {renderIconByName(meta.icon, 14, active ? '#89b4fa' : undefined)}
                  </span>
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
                <pre className={css.itemPreview}>{t.sql.split('\n').slice(0, 2).join('\n')}</pre>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
