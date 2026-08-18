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
import { useOrganization, useUser } from '@clerk/nextjs';
import { Checkbox, SkeletonText } from '@carbon/react';
import { ChevronRight, ChevronDown, Enterprise, Db2Database, Folder, DataTable, View, Cube, DocumentUnknown, Connect } from '@carbon/icons-react';
import { tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';
import { useIntegrationStatus } from '@/hooks/useIntegrationStatus';
import { IntegrationRegistry } from '@/app/(app)/[slug]/integraciones/lib/registry';
import { useConnectionDiscovery } from '@/app/(app)/[slug]/warehouse/hooks/useConnectionDiscovery';
import styles from './CatalogTree.module.css';

/** A pulled/pullable table — passed whole to onToggleTable so the caller
 *  (SourceStage's "Pull dataset(s)") doesn't have to re-look-up name/tier
 *  from just an id. */
export interface PickableTable {
  id: string;
  qualifiedName: string;
  name: string;
  tier: DatasetTier | null;
}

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
  /** Opt-in multi-select mode (SourceStage's "Pull dataset(s)" flow) — when
   *  set, the row grows a checkbox and clicking anywhere on it toggles that
   *  checkbox instead of the single-select/double-click-insert gesture the
   *  SQL editor's own usage relies on. Only ever set on table leaves (see
   *  renderLeafRow) — the checkbox is the row's entire interaction in this
   *  mode, so `onSelect`/`onPick` are ignored when it's present. */
  checkable?: boolean;
  checked?: boolean;
  onCheck?: () => void;
  /** DOM id for the checkbox — required whenever `checkable` is set; the
   *  leaf's real catalog id (renderLeafRow), not derived from `label`
   *  (which can be highlighted JSX, not a plain string). */
  checkId?: string;
};

function Row({ depth, icon, label, expandable, isExpanded, selected, tierColor, onToggle, onSelect, onPick, ariaLevel, checkable, checked, onCheck, checkId }: RowProps) {
  const activate = checkable ? onCheck : expandable ? onToggle : onSelect;
  return (
    <div
      className={`${styles.row} ${selected ? styles.rowSelected : ''}`}
      style={{ paddingInlineStart: 8 + depth * 20 }}
      role="treeitem"
      aria-level={ariaLevel}
      aria-expanded={expandable ? isExpanded : undefined}
      aria-selected={checkable ? checked : selected || undefined}
      tabIndex={0}
      onClick={activate}
      onDoubleClick={checkable ? undefined : onPick}
      title={checkable ? undefined : onPick ? 'Double-click to insert into the query' : undefined}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate?.();
        }
      }}
    >
      {checkable ? (
        // Carbon's Checkbox wrapper has no fixed width of its own the way
        // .toggle/.toggleSpacer do (both a hard 24px, flex-shrink: 0) — left
        // unwrapped it was claiming the row's own flex space, shoving the
        // icon+label group all the way to the right instead of sitting
        // immediately after it on the left. .checkSlot gives it the exact
        // same fixed footprint the row's other leading-slot elements use.
        //
        // stopPropagation lives on THIS span, not on <Checkbox>'s own
        // onClick — Carbon only wires that prop to the raw <input> (16px),
        // but the component also renders a sibling <label for=...> even
        // with hideLabel (visually hidden, still in the DOM). A click
        // landing on that label — not precisely the input square — used to
        // bubble straight past an input-only stopPropagation to the row's
        // own onClick (=onCheck too), firing onCheck a second time and
        // netting out to "nothing happened." Catching it here, on the
        // wrapper that contains everything Carbon renders for this one
        // checkbox, closes that gap regardless of which exact sub-element
        // the click actually lands on.
        <span className={styles.checkSlot} onClick={(e) => e.stopPropagation()}>
          <Checkbox
            id={`catalog-tree-check-${checkId}`}
            hideLabel
            labelText="Select"
            checked={Boolean(checked)}
            onChange={() => onCheck?.()}
          />
        </span>
      ) : expandable ? (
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

interface LiteConnection {
  id: string;
  name: string;
  serviceType: string;
}

/** A connection, expanded lazily — same live discovery ConnectionDetail's
 *  Overview tab and WarehouseTreeSidebar's own ConnectionTreeNode use (GET
 *  /api/integrations/[service]/tables, cache-first), nested as Schema →
 *  Table. Browse-only, same posture as ConnectionTreeNode: an external
 *  table hasn't been pulled into the catalog yet, so there's nothing here
 *  to select or insert into the query — just what's discoverable.
 *
 *  Discovered schemas are collapsed by default and toggle individually —
 *  same `expanded`/`toggle` the catalogs tree already uses, keyed by
 *  `connectionId::schemaName` so they can't collide with a real catalog id. */
function ConnectionRow({ connection, depth, expanded, toggle }: {
  connection: LiteConnection;
  depth: number;
  expanded: Set<string>;
  toggle: (id: string) => void;
}) {
  const isExpanded = expanded.has(connection.id);
  const discovery = useConnectionDiscovery(connection.serviceType, connection.id, isExpanded);
  return (
    <>
      <Row
        depth={depth}
        ariaLevel={depth + 1}
        expandable
        isExpanded={isExpanded}
        onToggle={() => toggle(connection.id)}
        icon={<Connect size={16} className={styles.icon} />}
        label={connection.name}
      />
      {isExpanded && (
        discovery.isLoading ? (
          <LoadingRow depth={depth + 1} />
        ) : discovery.isError || !discovery.data || discovery.data.schemas.length === 0 ? (
          <p className={styles.emptyStateNested} style={{ paddingInlineStart: 8 + (depth + 1) * 20 + 24 }}>
            {discovery.isError ? "Couldn't discover schema" : 'No objects discovered'}
          </p>
        ) : (
          discovery.data.schemas.map((schema) => {
            const schemaKey = `${connection.id}::${schema.name}`;
            const schemaExpanded = expanded.has(schemaKey);
            return (
              <div key={schema.name}>
                <Row
                  depth={depth + 1}
                  ariaLevel={depth + 2}
                  expandable
                  isExpanded={schemaExpanded}
                  onToggle={() => toggle(schemaKey)}
                  icon={<Folder size={16} className={styles.icon} />}
                  label={schema.name}
                />
                {schemaExpanded && schema.tables.map((t) => (
                  <Row key={t.name} depth={depth + 2} ariaLevel={depth + 3} icon={<DataTable size={16} className={styles.icon} />} label={t.name} />
                ))}
              </div>
            );
          })
        )
      )}
    </>
  );
}

type CatalogTreeProps = {
  searchTerm: string;
  /** Doble clic en una hoja: nombre calificado (`catalog.schema.name`) + id. Un clic simple sólo selecciona (visual, no dispara esto). Optional — multi-select mode (onToggleTable) never calls it, since double-click-insert is exactly the single-select gesture it replaces. */
  onPickObject?: (qualifiedName: string, id: string) => void;
  /** Opt-in multi-select mode for SourceStage's "Pull dataset(s)" flow —
   *  when both are provided, every table leaf grows a checkbox (views/
   *  volumes/unstructured stay non-interactive, same as TierBadge's own
   *  kind==='table' gate, since only tables carry a tier) and the tree's
   *  normal single-select/double-click-insert behavior is suspended for
   *  the whole component. The SQL editor's own usage never passes these,
   *  so it's entirely unaffected. */
  selectedTableIds?: Set<string>;
  onToggleTable?: (table: PickableTable) => void;
  /** Drops the "Organization" root row and starts the tree at the catalogs
   *  themselves (one level shallower) — the SQL editor's sidebar wants the
   *  same flat shape as Catalog Explorer's tree (WarehouseTreeSidebar),
   *  which never wraps catalogs in an org node. Off by default so
   *  SourceStage's reuse of this tree is unaffected. */
  hideOrganization?: boolean;
  /** Adds a "Connections (N)" section below the catalog tree — same
   *  external-connection browser as Catalog Explorer's Connections section,
   *  reusing the same discovery hook and data source (useIntegrationStatus)
   *  as WarehouseClient. Off by default: SourceStage's "Pull dataset(s)"
   *  flow only picks from the catalog, so it never opts in. */
  showConnections?: boolean;
};

export default function CatalogTree({ searchTerm, onPickObject, selectedTableIds, onToggleTable, hideOrganization, showConnections }: CatalogTreeProps) {
  const multiSelect = Boolean(onToggleTable);
  const { organization: activeOrg } = useOrganization();
  const orgLabel = activeOrg?.name || 'Personal';
  const { user } = useUser();
  // Only feeds the fetch its userId when this instance actually renders a
  // Connections section — useIntegrationStatus fires GET /api/integrations/
  // status/all as soon as it has one, and SourceStage's reuse of this tree
  // (showConnections unset) has no use for that call.
  const { credentialsByService } = useIntegrationStatus(showConnections ? user?.id : undefined);
  const connections = useMemo<LiteConnection[]>(
    () => showConnections
      ? Object.entries(credentialsByService).flatMap(([serviceType, instances]) =>
          instances.map((inst) => ({
            id: inst.id,
            name: inst.name || IntegrationRegistry.getById(serviceType)?.name || serviceType,
            serviceType,
          })))
      : [],
    [showConnections, credentialsByService],
  );

  const [catalogs, setCatalogs] = useState<WhCatalog[]>([]);
  const [loading, setLoading] = useState(true);
  const [openOrg, setOpenOrg] = useState(true);
  // Collapsed by default (lazy) — only meaningful in hideOrganization mode,
  // which is where this section header exists at all.
  const [databasesSectionOpen, setDatabasesSectionOpen] = useState(false);
  const [connectionsSectionOpen, setConnectionsSectionOpen] = useState(true);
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
    const name = l.display_name || l.name;
    const qualifiedName = `${cat.name}.${schema.name}.${l.name}`;
    const Icon = leafIcon(kind);
    // Non-table leaves carry no tier and so can't become a Dataset artifact
    // — same TierBadge/kind==='table' gate — they render inert in
    // multi-select mode rather than a checkbox that would promise
    // something "Pull dataset(s)" can't actually do for them.
    const isCheckableHere = multiSelect && kind === 'table';
    return (
      <Row
        key={id}
        depth={depth}
        ariaLevel={ariaLevel}
        icon={<Icon size={16} className={styles.icon} />}
        label={highlight(name, term)}
        selected={selectedId === id}
        tierColor={tier ? TIER_META[tier].color : undefined}
        onSelect={multiSelect ? undefined : () => setSelectedId(id)}
        onPick={multiSelect ? undefined : () => {
          setSelectedId(id);
          onPickObject?.(qualifiedName, id);
        }}
        checkable={isCheckableHere}
        checked={isCheckableHere && selectedTableIds?.has(id)}
        checkId={id}
        onCheck={isCheckableHere ? () => onToggleTable?.({ id, qualifiedName, name, tier }) : undefined}
      />
    );
  }

  // Connections are never affected by the catalog search box — same posture
  // as WarehouseTreeSidebar's own Connections section, which sits below the
  // Databases tree and stays fully visible regardless of what's typed there.
  const connectionsSection = showConnections && (
    <div className={styles.explorerSection}>
      <button
        type="button"
        className={styles.sectionToggle}
        aria-expanded={connectionsSectionOpen}
        onClick={() => setConnectionsSectionOpen((v) => !v)}
      >
        {connectionsSectionOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <span>Connections ({connections.length})</span>
      </button>
      {connectionsSectionOpen && (
        connections.length === 0 ? (
          <p className={styles.emptyState}>No connections yet.</p>
        ) : (
          connections.map((conn) => (
            <ConnectionRow key={conn.id} connection={conn} depth={0} expanded={expanded} toggle={toggle} />
          ))
        )
      )}
    </div>
  );

  if (term) {
    if (loading) {
      return (
        <div className={styles.tree} role="tree" aria-label="Loading catalog">
          <LoadingRows depth={0} count={2} />
          {connectionsSection}
        </div>
      );
    }
    if (!filtered || filtered.length === 0) {
      return (
        <div className={styles.tree} role="tree" aria-label="Search results">
          <p className={styles.emptyState}>No matches for &ldquo;{searchTerm.trim()}&rdquo;.</p>
          {connectionsSection}
        </div>
      );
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
        {connectionsSection}
      </div>
    );
  }

  // hideOrganization drops the root row entirely and shifts everything
  // below it up one depth/ariaLevel — `d` is that offset (0 collapsed away).
  // In that same mode, a "Databases (N)" section header (collapsed by
  // default, same lazy foldout as Connections) replaces the org row's own
  // toggle as what gates visibility.
  const d = hideOrganization ? 0 : 1;
  const open = hideOrganization ? databasesSectionOpen : openOrg;

  const catalogsListing = (
    <>
      {open && loading && <LoadingRows depth={d} count={3} />}
      {open && !loading && catalogs.length === 0 && <p className={styles.emptyState}>No catalogs in the Warehouse.</p>}

      {open &&
        catalogs.map((cat) => {
          const catId = cat.id;
          const catExpanded = expanded.has(catId);
          return (
            <div key={catId}>
              <Row
                depth={d}
                ariaLevel={d + 1}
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
                        depth={d + 1}
                        ariaLevel={d + 2}
                        expandable
                        isExpanded={schemaExpanded}
                        onToggle={() => toggle(schemaId)}
                        icon={<Folder size={16} className={styles.icon} />}
                        label={schema.name}
                      />
                      {schemaExpanded && leaves.length === 0 && (
                        <p className={styles.emptyStateNested} style={{ paddingInlineStart: 8 + (d + 2) * 20 + 24 }}>
                          Empty
                        </p>
                      )}
                      {schemaExpanded && leaves.map((entry) => renderLeafRow(cat, schema, entry, d + 2, d + 3, ''))}
                    </div>
                  );
                })}
            </div>
          );
        })}
    </>
  );

  return (
    <div className={styles.tree} role="tree" aria-label="Warehouse catalog">
      {!hideOrganization && (
        <Row
          depth={0}
          ariaLevel={1}
          expandable
          isExpanded={openOrg}
          onToggle={() => setOpenOrg((v) => !v)}
          icon={<Enterprise size={16} className={styles.icon} />}
          label={orgLabel}
        />
      )}

      {hideOrganization ? (
        <div className={styles.explorerSection}>
          <button
            type="button"
            className={styles.sectionToggle}
            aria-expanded={databasesSectionOpen}
            onClick={() => setDatabasesSectionOpen((v) => !v)}
          >
            {databasesSectionOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            <span>Databases ({catalogs.length})</span>
          </button>
          {catalogsListing}
        </div>
      ) : (
        catalogsListing
      )}

      {connectionsSection}
    </div>
  );
}
