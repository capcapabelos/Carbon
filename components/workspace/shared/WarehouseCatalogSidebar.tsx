// ═══════════════════════════════════════════════════════════════════
// components/workspace/shared/WarehouseCatalogSidebar.tsx
// ═══════════════════════════════════════════════════════════════════
// Reusable READ-ONLY Warehouse catalog tree — the same visual sidebar the
// Warehouse tab renders (org › catalog › schema › dataset/volume/
// unstructured), extracted so other surfaces (the SQL Editor) can show the
// exact same browser at the exact same size without duplicating the tree
// inline. Fetches GET /api/dataspace/catalog itself.
//
// Tables are colored by their medallion TIER (green = normal/untiered);
// volumes/unstructured keep their kind color. `onPickTable` fires with the
// fully-qualified `catalog.schema.table` on double-click (the SQL console
// resolves that FQN) — single click just selects.
//
// The tree itself (guides/chevron/selection) is drawn with the shared
// primitives in warehouseTree.tsx — connector lines run from each catalog/
// schema down through its children, so nesting reads as a real hierarchy
// instead of an indented list.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOrganization } from '@clerk/nextjs';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import { tierOrNull, TIER_META } from '@/lib/datasets/tier';
import {
  TreeGuides, TreeChevron, TreeChevronSpacer, TreeIcon, buildGuides, ancestorGuides, selectionStyle,
  TREE_ROW_H, TREE_ROW_CSS, type GuideVariant,
} from '@/components/workspace/shared/warehouseTree';

// ── Colors (mirror WarehouseTab) ─────────────────────────────────────
const ACCENT = '#a0522d';
const DATASET_COLOR = '#2D8659';       // normal/untiered table
const VOLUME_COLOR = '#a371f7';
const UNSTRUCTURED_COLOR = '#8A9BA8';
const VIEW_COLOR = '#58a6ff';          // view (catalog object · stored SELECT)
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

// ── Types (mirror /api/dataspace/catalog) ────────────────────────────
export interface WhLeaf {
  id: string; name: string; display_name?: string; service?: string;
  content_type?: string | null; tier?: string | null;
  row_count?: number; column_count?: number;
}
interface WhSchema { id: string; name: string; datasets: WhLeaf[]; volumes: WhLeaf[]; unstructuredDatasets: WhLeaf[]; views?: WhLeaf[] }
interface WhCatalog { id: string; name: string; schemas: WhSchema[] }

type LeafKind = 'table' | 'view' | 'volume' | 'unstructured';
type CombinedLeaf = { l: WhLeaf; kind: LeafKind };

export interface PickedTable {
  datasetId: string; name: string; catalog: string; schema: string; qualifiedName: string;
}

export default function WarehouseCatalogSidebar({
  onPickTable,
  width = 300,
}: {
  /** Fires on double-click of a table with its `catalog.schema.table` FQN. */
  onPickTable?: (qualifiedName: string, item: PickedTable) => void;
  width?: number;
}) {
  const { organization: activeOrg } = useOrganization();
  const orgLabel = activeOrg?.name || 'Personal';
  const [catalogs, setCatalogs] = useState<WhCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openOrg, setOpenOrg] = useState(true);

  const load = useCallback(async (initial = false) => {
    try {
      const r = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
      const d = await r.json();
      const cats: WhCatalog[] = Array.isArray(d?.catalogs) ? d.catalogs : [];
      setCatalogs(cats);
      // Solo en la carga inicial auto-expandimos el primer catálogo; en un
      // refresh (evento) NO tocamos `expanded` para no colapsar lo abierto.
      if (initial) {
        const init = new Set<string>();
        const first = cats[0];
        if (first) init.add(first.id);
        setExpanded(init);
      }
    } catch { setCatalogs([]); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(true); }, [load]);

  // Re-fetch cuando algo muta el Warehouse (p.ej. un RENAME desde el SQL editor).
  useEffect(() => {
    const onChange = () => load(false);
    window.addEventListener('warehouse:changed', onChange);
    return () => window.removeEventListener('warehouse:changed', onChange);
  }, [load]);

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }, []);

  const q = search.trim().toLowerCase();
  const matchLeaf = useCallback((l: WhLeaf) => !q || (l.display_name || l.name).toLowerCase().includes(q), [q]);

  const pick = useCallback((cat: WhCatalog, sch: WhSchema, l: WhLeaf) => {
    const fqn = `${cat.name}.${sch.name}.${l.name}`;
    onPickTable?.(fqn, { datasetId: l.id, name: l.name, catalog: cat.name, schema: sch.name, qualifiedName: fqn });
  }, [onPickTable]);

  const S = useMemo(() => makeStyles(width), [width]);

  const leafRow = (cat: WhCatalog, sch: WhSchema, l: WhLeaf, kind: LeafKind, guides: GuideVariant[]) => {
    const tier = kind === 'table' ? tierOrNull(l.tier) : null;
    const color = kind === 'volume' ? VOLUME_COLOR
      : kind === 'unstructured' ? UNSTRUCTURED_COLOR
      : kind === 'view' ? VIEW_COLOR
      : (tier ? TIER_META[tier].color : DATASET_COLOR);
    const icon = kind === 'volume' ? 'box' : kind === 'view' ? 'eye-open' : 'th';
    const label = kind === 'volume' ? 'Volume'
      : kind === 'unstructured' ? 'Unstructured dataset'
      : kind === 'view' ? 'View'
      : tier ? `Dataset · ${TIER_META[tier].label}` : 'Dataset';
    const isSelected = selectedId === l.id;
    return (
      <button
        key={l.id}
        className="wtree-row"
        style={{ ...S.leaf, ...(isSelected ? selectionStyle(ACCENT) : {}) }}
        onClick={() => setSelectedId(l.id)}
        onDoubleClick={() => pick(cat, sch, l)}
        title="Doble clic para insertar en la consulta"
      >
        <TreeGuides guides={guides} />
        <TreeChevronSpacer />
        <DarkTooltip label={label} style={{ cursor: 'inherit' }}><TreeIcon name={icon} color={color} /></DarkTooltip>
        <span style={S.nodeLabel}>{l.display_name || l.name}</span>
      </button>
    );
  };

  return (
    <aside style={S.sidebar}>
      <style>{TREE_ROW_CSS}</style>
      <div style={S.searchWrap}>
        <TreeIcon name="search" size={12} color="var(--ws-text-tertiary, #8b949e)" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tables…" style={S.search} />
      </div>
      <div style={S.tree}>
        {/* Organización activa (Clerk) — mismo root que el árbol de WarehouseTab */}
        <button className="wtree-row" style={S.section} onClick={() => setOpenOrg((v) => !v)}>
          <TreeChevron open={openOrg} />
          <DarkTooltip label="Organization" style={{ cursor: 'inherit' }}><TreeIcon name="office" size={14} color="var(--ws-text-secondary,#c9d1d9)" /></DarkTooltip>
          <span style={S.nodeLabel}>{orgLabel}</span>
        </button>

        {openOrg && loading && <div style={S.emptyHint}>Loading Warehouse…</div>}
        {openOrg && !loading && catalogs.length === 0 && <div style={S.emptyHint}>No catalogs in the Warehouse.</div>}

        {openOrg && catalogs.map((cat, ci) => {
          const isLastCat = ci === catalogs.length - 1;
          const catGuides = buildGuides([], isLastCat);
          return (
            <div key={cat.id}>
              <button className="wtree-row" style={S.node} onClick={() => toggle(cat.id)}>
                <TreeGuides guides={catGuides} />
                <TreeChevron open={expanded.has(cat.id)} />
                <DarkTooltip label="Catalog" style={{ cursor: 'inherit' }}><TreeIcon name="cubes" color={ACCENT} /></DarkTooltip>
                <span style={S.nodeLabel}>{cat.name}</span>
              </button>

              {expanded.has(cat.id) && cat.schemas.length === 0 && (
                <div style={S.emptyRow}>
                  <TreeGuides guides={ancestorGuides([!isLastCat])} />
                  <TreeChevronSpacer />
                  <span style={S.emptyHintInline}>Sin schemas</span>
                </div>
              )}

              {expanded.has(cat.id) && cat.schemas.map((s, si) => {
                const isLastSchema = si === cat.schemas.length - 1;
                const schemaGuides = buildGuides([!isLastCat], isLastSchema);
                const ds = s.datasets.filter(matchLeaf);
                const views = (s.views ?? []).filter(matchLeaf);
                const vols = s.volumes.filter(matchLeaf);
                const uns = s.unstructuredDatasets.filter(matchLeaf);
                const combined: CombinedLeaf[] = [
                  ...ds.map((l): CombinedLeaf => ({ l, kind: 'table' })),
                  ...views.map((l): CombinedLeaf => ({ l, kind: 'view' })),
                  ...vols.map((l): CombinedLeaf => ({ l, kind: 'volume' })),
                  ...uns.map((l): CombinedLeaf => ({ l, kind: 'unstructured' })),
                ];
                return (
                  <div key={s.id}>
                    <button className="wtree-row" style={S.node} onClick={() => toggle(s.id)}>
                      <TreeGuides guides={schemaGuides} />
                      <TreeChevron open={expanded.has(s.id)} />
                      <DarkTooltip label="Schema" style={{ cursor: 'inherit' }}><TreeIcon name="curly-braces" color="var(--ws-text-secondary, #c9d1d9)" /></DarkTooltip>
                      <span style={S.nodeLabel}>{s.name}</span>
                    </button>
                    {expanded.has(s.id) && combined.length === 0 && (
                      <div style={S.emptyRow}>
                        <TreeGuides guides={ancestorGuides([!isLastCat, !isLastSchema])} />
                        <TreeChevronSpacer />
                        <span style={S.emptyHintInline}>Vacío</span>
                      </div>
                    )}
                    {expanded.has(s.id) && combined.map((entry, li) => {
                      const isLastLeaf = li === combined.length - 1;
                      const guides = buildGuides([!isLastCat, !isLastSchema], isLastLeaf);
                      return leafRow(cat, s, entry.l, entry.kind, guides);
                    })}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function makeStyles(width: number): Record<string, React.CSSProperties> {
  return {
    sidebar: { width, flexShrink: 0, background: 'var(--ws-chrome, #252d38)', borderRight: LINE, display: 'flex', flexDirection: 'column', minHeight: 0 },
    searchWrap: { margin: '10px 12px 6px', display: 'flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 6, padding: '3px 8px', flexShrink: 0 },
    search: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: 11.5, padding: '1px 0' },
    tree: { flex: 1, overflowY: 'auto', padding: '4px 0', minHeight: 0 },
    section: { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: TREE_ROW_H, background: 'transparent', border: 'none', color: 'var(--ws-text, #f5f5f7)', fontSize: 12, fontWeight: 700, padding: '0 8px', cursor: 'pointer', textAlign: 'left', letterSpacing: '-0.01em' },
    node: { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: TREE_ROW_H, background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '0 8px', cursor: 'pointer', textAlign: 'left' },
    leaf: { display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: TREE_ROW_H, background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '0 8px', cursor: 'pointer', textAlign: 'left' },
    nodeLabel: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1, marginLeft: 2 },
    emptyHint: { fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: '6px 8px' },
    emptyRow: { display: 'flex', alignItems: 'center', height: TREE_ROW_H, width: '100%', padding: '0 8px' },
    emptyHintInline: { fontSize: 11.5, fontStyle: 'italic', color: 'var(--ws-text-tertiary, #8b949e)', marginLeft: 2 },
  };
}
