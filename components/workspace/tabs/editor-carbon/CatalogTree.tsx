'use client';

// Árbol de catálogo — Organization → Catalog → Schema → dataset/view/volume/
// unstructured — con datos REALES desde `GET /api/dataspace/catalog` (el
// mismo endpoint que usa WarehouseCatalogSidebar). El árbol en sí sigue
// siendo Carbon íntegro (no reutiliza el CSS/markup de WarehouseCatalogSidebar,
// que pinta con los tokens `--ws-*` del shell viejo) — sólo se cambió el
// origen de los datos, de un mock a la API real, y el gesto de insertar pasó
// a ser doble clic (como el original) para que un clic simple pueda
// seleccionar sin disparar una inserción.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useOrganization } from '@clerk/nextjs';
import { SkeletonText } from '@carbon/react';
import { ChevronRight, Enterprise, Db2Database, Folder, DataTable, View, Cube, DocumentUnknown } from '@carbon/icons-react';
import { tierOrNull, TIER_META } from '@/lib/datasets/tier';
import styles from './CatalogTree.module.css';

interface WhLeaf {
  id: string; name: string; display_name?: string; service?: string;
  content_type?: string | null; tier?: string | null;
  row_count?: number; column_count?: number;
}
interface WhSchema { id: string; name: string; datasets: WhLeaf[]; volumes: WhLeaf[]; unstructuredDatasets: WhLeaf[]; views?: WhLeaf[] }
interface WhCatalog { id: string; name: string; schemas: WhSchema[] }

type LeafKind = 'table' | 'view' | 'volume' | 'unstructured';
type CombinedLeaf = { l: WhLeaf; kind: LeafKind };

function leafIcon(kind: LeafKind) {
  if (kind === 'view') return View;
  if (kind === 'volume') return Cube;
  if (kind === 'unstructured') return DocumentUnknown;
  return DataTable;
}

function combineLeaves(schema: WhSchema): CombinedLeaf[] {
  return [
    ...schema.datasets.map((l): CombinedLeaf => ({ l, kind: 'table' })),
    ...(schema.views ?? []).map((l): CombinedLeaf => ({ l, kind: 'view' })),
    ...schema.volumes.map((l): CombinedLeaf => ({ l, kind: 'volume' })),
    ...schema.unstructuredDatasets.map((l): CombinedLeaf => ({ l, kind: 'unstructured' })),
  ];
}

function highlight(text: string, term: string): ReactNode {
  if (!term) return text;
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i === -1) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark className={styles.highlight}>{text.slice(i, i + term.length)}</mark>
      {text.slice(i + term.length)}
    </>
  );
}

type RowProps = {
  depth: number;
  icon: ReactNode;
  label: ReactNode;
  expandable?: boolean;
  isExpanded?: boolean;
  selected?: boolean;
  tierColor?: string;
  onToggle?: () => void;
  onSelect?: () => void;
  onPick?: () => void;
  ariaLevel: number;
};

function Row({ depth, icon, label, expandable, isExpanded, selected, tierColor, onToggle, onSelect, onPick, ariaLevel }: RowProps) {
  const activate = expandable ? onToggle : onSelect;
  return (
    <div
      className={`${styles.row} ${selected ? styles.rowSelected : ''}`}
      style={{ paddingInlineStart: 8 + depth * 20 }}
      role="treeitem"
      aria-level={ariaLevel}
      aria-expanded={expandable ? isExpanded : undefined}
      aria-selected={selected || undefined}
      tabIndex={0}
      onClick={activate}
      onDoubleClick={onPick}
      title={onPick ? 'Double-click to insert into the query' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate?.();
        }
      }}
    >
      {expandable ? (
        <button
          type="button"
          className={styles.toggle}
          aria-hidden
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            onToggle?.();
          }}
        >
          <ChevronRight size={16} className={`${styles.chevron} ${isExpanded ? styles.chevronExpanded : ''}`} />
        </button>
      ) : (
        <span className={styles.toggleSpacer} />
      )}
      {icon}
      <span className={styles.label}>{label}</span>
      {tierColor && <span className={styles.tierDot} style={{ background: tierColor }} />}
    </div>
  );
}

const LOADING_ROW_WIDTHS = ['78%', '52%', '65%'];

function LoadingRow({ depth, index = 0 }: { depth: number; index?: number }) {
  return (
    <div className={styles.loadingRow} style={{ paddingInlineStart: 8 + depth * 20 + 24 }}>
      <SkeletonText className={styles.loadingSkeleton} width={LOADING_ROW_WIDTHS[index % LOADING_ROW_WIDTHS.length]} />
    </div>
  );
}

/** Filas de skeleton nativas de Carbon (bone loader), varias con anchos
 *  distintos — así se lee como una lista real cargando, no una barra sola. */
function LoadingRows({ depth, count = 3 }: { depth: number; count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <LoadingRow key={i} depth={depth} index={i} />
      ))}
    </>
  );
}

type CatalogTreeProps = {
  searchTerm: string;
  /** Doble clic en una hoja: nombre calificado (`catalog.schema.name`) + id. Un clic simple sólo selecciona (visual, no dispara esto). */
  onPickObject: (qualifiedName: string, id: string) => void;
};

export default function CatalogTree({ searchTerm, onPickObject }: CatalogTreeProps) {
  const { organization: activeOrg } = useOrganization();
  const orgLabel = activeOrg?.name || 'Personal';

  const [catalogs, setCatalogs] = useState<WhCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  const [openOrg, setOpenOrg] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const load = useCallback(async (initial = false) => {
    try {
      const r = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
      const d = await r.json();
      const cats: WhCatalog[] = Array.isArray(d?.catalogs) ? d.catalogs : [];
      setCatalogs(cats);
      if (initial && cats[0]) setExpanded(new Set([cats[0].id]));
    } catch {
      setCatalogs([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(true);
  }, [load]);

  // Un RENAME (u otra mutación DDL) disparado desde el propio editor recarga
  // el árbol sin recargar la página — mismo evento que WarehouseCatalogSidebar.
  useEffect(() => {
    const onChange = () => load(false);
    window.addEventListener('warehouse:changed', onChange);
    return () => window.removeEventListener('warehouse:changed', onChange);
  }, [load]);

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const term = searchTerm.trim().toLowerCase();
  const matchLeaf = useCallback((l: WhLeaf) => !term || (l.display_name || l.name).toLowerCase().includes(term), [term]);

  const filtered = useMemo(() => {
    if (!term) return null;
    const out: { cat: WhCatalog; schemas: { schema: WhSchema; leaves: CombinedLeaf[] }[] }[] = [];
    for (const cat of catalogs) {
      const catMatch = cat.name.toLowerCase().includes(term);
      const schemas: { schema: WhSchema; leaves: CombinedLeaf[] }[] = [];
      for (const schema of cat.schemas) {
        const schemaMatch = schema.name.toLowerCase().includes(term);
        const leaves = combineLeaves(schema).filter((entry) => catMatch || schemaMatch || matchLeaf(entry.l));
        if (catMatch || schemaMatch || leaves.length) schemas.push({ schema, leaves });
      }
      if (catMatch || schemas.length) out.push({ cat, schemas });
    }
    return out;
  }, [catalogs, term, matchLeaf]);

  function renderLeafRow(cat: WhCatalog, schema: WhSchema, entry: CombinedLeaf, depth: number, ariaLevel: number, term: string) {
    const { l, kind } = entry;
    const tier = kind === 'table' ? tierOrNull(l.tier) : null;
    const id = l.id;
    const qualifiedName = `${cat.name}.${schema.name}.${l.name}`;
    const Icon = leafIcon(kind);
    return (
      <Row
        key={id}
        depth={depth}
        ariaLevel={ariaLevel}
        icon={<Icon size={16} className={styles.icon} />}
        label={highlight(l.display_name || l.name, term)}
        selected={selectedId === id}
        tierColor={tier ? TIER_META[tier].color : undefined}
        onSelect={() => setSelectedId(id)}
        onPick={() => {
          setSelectedId(id);
          onPickObject(qualifiedName, id);
        }}
      />
    );
  }

  if (term) {
    if (loading) {
      return (
        <div className={styles.tree} role="tree" aria-label="Loading catalog">
          <LoadingRows depth={0} count={2} />
        </div>
      );
    }
    if (!filtered || filtered.length === 0) {
      return <p className={styles.emptyState}>No matches for &ldquo;{searchTerm.trim()}&rdquo;.</p>;
    }
    return (
      <div className={styles.tree} role="tree" aria-label="Search results">
        {filtered.map(({ cat, schemas }) => (
          <div key={cat.id}>
            <Row depth={0} ariaLevel={1} icon={<Db2Database size={16} className={styles.icon} />} label={highlight(cat.name, term)} />
            {schemas.map(({ schema, leaves }) => (
              <div key={schema.id}>
                <Row depth={1} ariaLevel={2} icon={<Folder size={16} className={styles.icon} />} label={highlight(schema.name, term)} />
                {leaves.map((entry) => renderLeafRow(cat, schema, entry, 2, 3, term))}
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={styles.tree} role="tree" aria-label="Warehouse catalog">
      <Row
        depth={0}
        ariaLevel={1}
        expandable
        isExpanded={openOrg}
        onToggle={() => setOpenOrg((v) => !v)}
        icon={<Enterprise size={16} className={styles.icon} />}
        label={orgLabel}
      />

      {openOrg && loading && <LoadingRows depth={1} count={3} />}
      {openOrg && !loading && catalogs.length === 0 && <p className={styles.emptyState}>No catalogs in the Warehouse.</p>}

      {openOrg &&
        catalogs.map((cat) => {
          const catId = cat.id;
          const catExpanded = expanded.has(catId);
          return (
            <div key={catId}>
              <Row
                depth={1}
                ariaLevel={2}
                expandable
                isExpanded={catExpanded}
                onToggle={() => toggle(catId)}
                icon={<Db2Database size={16} className={styles.icon} />}
                label={cat.name}
              />
              {catExpanded &&
                cat.schemas.map((schema) => {
                  const schemaId = schema.id;
                  const schemaExpanded = expanded.has(schemaId);
                  const leaves = combineLeaves(schema);
                  return (
                    <div key={schemaId}>
                      <Row
                        depth={2}
                        ariaLevel={3}
                        expandable
                        isExpanded={schemaExpanded}
                        onToggle={() => toggle(schemaId)}
                        icon={<Folder size={16} className={styles.icon} />}
                        label={schema.name}
                      />
                      {schemaExpanded && leaves.length === 0 && (
                        <p className={styles.emptyStateNested} style={{ paddingInlineStart: 8 + 3 * 20 + 24 }}>
                          Empty
                        </p>
                      )}
                      {schemaExpanded && leaves.map((entry) => renderLeafRow(cat, schema, entry, 3, 4, ''))}
                    </div>
                  );
                })}
            </div>
          );
        })}
    </div>
  );
}
