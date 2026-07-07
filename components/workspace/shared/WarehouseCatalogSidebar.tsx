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
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import DarkTooltip from '@/components/workspace/shared/DarkTooltip';
import { tierOrNull, TIER_META } from '@/lib/datasets/tier';

// ── Colors (mirror WarehouseTab) ─────────────────────────────────────
const ACCENT = '#a0522d';
const DATASET_COLOR = '#2D8659';       // normal/untiered table
const VOLUME_COLOR = '#a371f7';
const UNSTRUCTURED_COLOR = '#8A9BA8';
const HAIRLINE = 'color-mix(in srgb, var(--ws-text-tertiary) 60%, transparent)';
const LINE = `1px solid ${HAIRLINE}`;

// ── Types (mirror /api/dataspace/catalog) ────────────────────────────
export interface WhLeaf {
  id: string; name: string; display_name?: string; service?: string;
  content_type?: string | null; tier?: string | null;
  row_count?: number; column_count?: number;
}
interface WhSchema { id: string; name: string; datasets: WhLeaf[]; volumes: WhLeaf[]; unstructuredDatasets: WhLeaf[] }
interface WhCatalog { id: string; name: string; schemas: WhSchema[] }

function Bp({ name, size = 14, color = 'currentColor' }: { name: string; size?: number; color?: string }) {
  return <>{renderIconByName(name, size, color) ?? <span style={{ width: size, height: size, display: 'inline-block' }} />}</>;
}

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

  const leafRow = (cat: WhCatalog, sch: WhSchema, l: WhLeaf, kind: 'table' | 'volume' | 'unstructured') => {
    const tier = kind === 'table' ? tierOrNull(l.tier) : null;
    const color = kind === 'volume' ? VOLUME_COLOR
      : kind === 'unstructured' ? UNSTRUCTURED_COLOR
      : (tier ? TIER_META[tier].color : DATASET_COLOR);
    const icon = kind === 'volume' ? 'box' : 'th';
    const label = kind === 'volume' ? 'Volume'
      : kind === 'unstructured' ? 'Unstructured dataset'
      : tier ? `Dataset · ${TIER_META[tier].label}` : 'Dataset';
    return (
      <button
        key={l.id}
        className="wcs-node"
        style={{ ...S.leaf, paddingLeft: 62, ...(selectedId === l.id ? S.leafActive : {}) }}
        onClick={() => setSelectedId(l.id)}
        onDoubleClick={() => pick(cat, sch, l)}
        title="Doble clic para insertar en la consulta"
      >
        <DarkTooltip label={label} style={{ cursor: 'inherit' }}><Bp name={icon} size={14} color={color} /></DarkTooltip>
        <span style={S.nodeLabel}>{l.display_name || l.name}</span>
      </button>
    );
  };

  return (
    <aside style={S.sidebar}>
      <style>{WCS_CSS}</style>
      <div style={S.searchWrap}>
        <Bp name="search" size={12} color="var(--ws-text-tertiary, #8b949e)" />
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tables…" style={S.search} />
      </div>
      <div style={S.tree}>
        {/* My organization — same root the Warehouse tree shows */}
        <button className="wcs-node" style={S.section} onClick={() => setOpenOrg((v) => !v)}>
          <Bp name={openOrg ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
          <DarkTooltip label="Organization" style={{ cursor: 'inherit' }}><Bp name="office" size={14} color="var(--ws-text-secondary,#c9d1d9)" /></DarkTooltip>
          <span>My organization</span>
        </button>

        {openOrg && loading && <div style={S.emptyHint}>Loading Warehouse…</div>}
        {openOrg && !loading && catalogs.length === 0 && <div style={S.emptyHint}>No catalogs in the Warehouse.</div>}

        {openOrg && catalogs.map((cat) => (
          <div key={cat.id}>
            <button className="wcs-node" style={{ ...S.node, paddingLeft: 24 }} onClick={() => toggle(cat.id)}>
              <Bp name={expanded.has(cat.id) ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
              <DarkTooltip label="Catalog" style={{ cursor: 'inherit' }}><Bp name="cubes" size={14} color="var(--ws-text-secondary, #c9d1d9)" /></DarkTooltip>
              <span style={S.nodeLabel}>{cat.name}</span>
              <span style={S.count}>{cat.schemas.length}</span>
            </button>
            {expanded.has(cat.id) && cat.schemas.map((s) => {
              const ds = s.datasets.filter(matchLeaf);
              const vols = s.volumes.filter(matchLeaf);
              const uns = s.unstructuredDatasets.filter(matchLeaf);
              return (
                <div key={s.id}>
                  <button className="wcs-node" style={{ ...S.node, paddingLeft: 42 }} onClick={() => toggle(s.id)}>
                    <Bp name={expanded.has(s.id) ? 'chevron-down' : 'chevron-right'} size={12} color="var(--ws-text-tertiary,#8b949e)" />
                    <DarkTooltip label="Schema" style={{ cursor: 'inherit' }}><Bp name="curly-braces" size={14} color="var(--ws-text-secondary, #c9d1d9)" /></DarkTooltip>
                    <span style={S.nodeLabel}>{s.name}</span>
                    <span style={S.count}>{ds.length + vols.length + uns.length}</span>
                  </button>
                  {expanded.has(s.id) && (
                    <>
                      {ds.map((l) => leafRow(cat, s, l, 'table'))}
                      {vols.map((l) => leafRow(cat, s, l, 'volume'))}
                      {uns.map((l) => leafRow(cat, s, l, 'unstructured'))}
                      {!ds.length && !vols.length && !uns.length && <div style={{ ...S.emptyHint, paddingLeft: 62 }}>Vacío</div>}
                    </>
                  )}
                </div>
              );
            })}
            {expanded.has(cat.id) && !cat.schemas.length && <div style={{ ...S.emptyHint, paddingLeft: 42 }}>Sin schemas</div>}
          </div>
        ))}
      </div>
    </aside>
  );
}

const WCS_CSS = `.wcs-node:hover { background: rgba(255,255,255,0.06) !important; }`;

function makeStyles(width: number): Record<string, React.CSSProperties> {
  return {
    sidebar: { width, flexShrink: 0, background: 'var(--ws-chrome, #252d38)', borderRight: LINE, display: 'flex', flexDirection: 'column', minHeight: 0 },
    searchWrap: { margin: '10px 12px 6px', display: 'flex', alignItems: 'center', gap: 6, background: 'var(--ws-bg, rgba(0,0,0,0.2))', border: '1px solid var(--ws-border, rgba(255,255,255,0.06))', borderRadius: 6, padding: '3px 8px', flexShrink: 0 },
    search: { flex: 1, background: 'transparent', border: 'none', outline: 'none', color: 'inherit', fontSize: 11.5, padding: '1px 0' },
    tree: { flex: 1, overflowY: 'auto', padding: '4px 0', minHeight: 0 },
    section: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text, #f5f5f7)', fontSize: 12, fontWeight: 700, padding: '7px 8px', cursor: 'pointer', textAlign: 'left', letterSpacing: '-0.01em' },
    node: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '5px 8px', cursor: 'pointer', textAlign: 'left', borderRadius: 6 },
    leaf: { display: 'flex', alignItems: 'center', gap: 7, width: '100%', background: 'transparent', border: 'none', color: 'var(--ws-text-secondary, #c9d1d9)', fontSize: 12.5, padding: '5px 8px', cursor: 'pointer', textAlign: 'left', borderRadius: 6 },
    leafActive: { background: `${ACCENT}22`, color: 'var(--ws-text, #f5f5f7)', fontWeight: 600 },
    nodeLabel: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 },
    count: { fontSize: 10.5, color: 'var(--ws-text-tertiary, #8b949e)', fontWeight: 600 },
    emptyHint: { fontSize: 12, color: 'var(--ws-text-tertiary, #8b949e)', padding: '10px 14px' },
  };
}
