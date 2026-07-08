// ═══════════════════════════════════════════════════════════════════
// components/workspace/shared/WarehousePickerModal.tsx
// ═══════════════════════════════════════════════════════════════════
// Warehouse data picker — same taxonomy, size and layout as
// FileBrowserModal (modelmanager/FileBrowserModal.tsx), mapped onto the
// Warehouse hierarchy instead of Project & Files:
//   catalogs → schemas → {datasets, volumes, unstructuredDatasets}
//   (project)  (folder)  (file)
//
// Single-column breadcrumb drill-down (Warehouse › Catalog › Schema),
// same search bar / selection pills / footer as FileBrowserModal — no
// split-pane detail view.
//
// Modes:  single | multi  (parity with FileBrowserModal).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';
import { isDatasetAllowed, tierNotice, type TierConsumer } from '@/lib/datasets/tier-policy';
import styles from './WarehousePickerModal.module.css';

// ============================================================================
// TYPES
// ============================================================================

/** The three leaf kinds a schema can hold in the Warehouse tree. */
export type WarehouseLeafKind = 'dataset' | 'media_set' | 'unstructured_dataset';

// ── Warehouse catalog tree (mirror of GET /api/dataspace/catalog) ──────
interface WhLeaf {
  id: string;                 // datasets.id — the facade key
  name: string;
  display_name?: string | null;
  service?: string;
  tier?: DatasetTier | string | null;  // medallion tier (solo tablas)
  schema_id?: string;
  file_id?: string | null;    // project_files satellite (may be null for warehouse-native)
  row_count?: number | null;
  column_count?: number | null;
}
interface WhSchema {
  id: string;
  name: string;
  comment?: string | null;
  datasets?: WhLeaf[];
  volumes?: WhLeaf[];
  unstructuredDatasets?: WhLeaf[];
}
interface WhCatalog { id: string; name: string; comment?: string | null; schemas: WhSchema[] }

/** A leaf flattened with its coordinate + kind, for search results. */
interface FlatLeaf {
  leaf: WhLeaf;
  kind: WarehouseLeafKind;
  catalog: string;
  schema: string;
}

/**
 * What the modal emits on confirm. A deliberate SUPERSET so it maps
 * cleanly onto both legacy selection contracts:
 *   • FileBrowserModal `BrowsedItem`  → { id, name, displayName, type, projectName, sourceId }
 *   • pipelines `SelectedDataset`     → { id, datasetId, sourceId, projectName, columnCount }
 * Consumers wiring this in can adapt with a one-liner.
 */
export interface WarehousePick {
  /** datasets.id — the Warehouse identity every building block addresses by. */
  datasetId: string;
  /** file_id || datasets.id — satellite / canvas-node id (backward-compat). */
  id: string;
  /** datasets.id mirror — so `sourceId || id` (BrowsedItem idiom) resolves to the facade key. */
  sourceId: string;
  name: string;
  displayName: string;
  type: WarehouseLeafKind;
  catalog: string;
  schema: string;
  /** `catalog.schema.table` — the fully-qualified Warehouse coordinate. */
  qualifiedName: string;
  /** `catalog.schema` — matches the `projectName` slot of the legacy contracts. */
  projectName: string;
  columnCount?: number;
  rowCount?: number;
  /** Medallion tier del dataset (solo tablas). SSOT: lib/datasets/tier.ts. */
  tier?: DatasetTier;
  metadata?: Record<string, any> | null;
}

interface Props {
  /** single: one pick, confirmed on Select. multi: cart of picks + count. */
  mode?: 'single' | 'multi';
  title?: string;
  confirmLabel?: string;
  /** Which leaf kinds are selectable. Others render dimmed. Default: all. */
  selectableTypes?: WarehouseLeafKind[];
  /** Servicio que abre el picker → aplica la política de tier medallion
   *  (lib/datasets/tier-policy.ts): 'require' bloquea tablas por debajo del
   *  tier; 'prefer' las deja seleccionables con aviso. Omitir → 'generic'
   *  (sin gating; solo se pinta el dot de tier). */
  consumer?: TierConsumer;
  /** datasetId / file_id already attached — rendered as "Already added". */
  excludeIds?: string[];
  /** Pre-checked picks (multi mode), keyed by datasetId. */
  initialSelection?: WarehousePick[];
  /** Gate the confirm button while the consumer has an action in flight. */
  disabled?: boolean;
  onConfirm: (picks: WarehousePick[]) => void;
  onClose: () => void;
}

// ============================================================================
// FORMAT HELPERS
// ============================================================================

const KIND_LABEL: Record<WarehouseLeafKind, string> = {
  dataset: 'Dataset',
  media_set: 'Volume',
  unstructured_dataset: 'Raw dataset',
};

/** Icon + colour per leaf kind — matches WarehouseTab / AddDataModal canon.
 *  Tables carry their medallion tier as the ICON colour itself (bronze/
 *  silver/gold); untiered/normal tables keep the default green. No separate
 *  dot badge — the icon color IS the tier indicator. */
function leafIcon(kind: WarehouseLeafKind, tier?: DatasetTier | string | null, size = 16): React.ReactNode {
  if (kind === 'media_set') return renderIconByName('box', size, '#a371f7');
  if (kind === 'unstructured_dataset') return renderIconByName('th', size, '#8A9BA8');
  const t = tierOrNull(tier);
  return renderIconByName('th', size, t ? TIER_META[t].color : '#2D8659');
}

const ChevronRight = () => (
  <svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="var(--ws-text-quaternary)" strokeWidth="1.5">
    <path d="M4.5 2.5l4 3.5-4 3.5" />
  </svg>
);

/** Build a WarehousePick from a flattened tree leaf. */
function toPick(fl: FlatLeaf): WarehousePick {
  const { leaf, kind, catalog, schema } = fl;
  return {
    datasetId: leaf.id,
    id: leaf.file_id || leaf.id,
    sourceId: leaf.id,
    name: leaf.name,
    displayName: leaf.display_name || leaf.name,
    type: kind,
    catalog,
    schema,
    qualifiedName: `${catalog}.${schema}.${leaf.name}`,
    projectName: `${catalog}.${schema}`,
    columnCount: typeof leaf.column_count === 'number' ? leaf.column_count : undefined,
    rowCount: typeof leaf.row_count === 'number' ? leaf.row_count : undefined,
    tier: kind === 'dataset' ? (tierOrNull(leaf.tier) ?? undefined) : undefined,
    metadata: null,
  };
}

// ============================================================================
// COMPONENT
// ============================================================================

export default function WarehousePickerModal({
  mode = 'single',
  title,
  confirmLabel,
  selectableTypes,
  consumer,
  excludeIds,
  initialSelection,
  disabled,
  onConfirm,
  onClose,
}: Props) {
  const selectableKinds = useMemo<Set<WarehouseLeafKind>>(
    () => new Set(selectableTypes || ['dataset', 'media_set', 'unstructured_dataset']),
    [selectableTypes],
  );
  const defaultTitle = 'Select a dataset from the Warehouse';
  const defaultConfirm = mode === 'single' ? 'Select' : 'Confirm selection';

  const [catalogs, setCatalogs] = useState<WhCatalog[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Navigation — 2 fixed levels (catalog → schema), mirrors FileBrowserModal's
  // (project → folder) drill-down.
  const [navCatalogId, setNavCatalogId] = useState<string | null>(null);
  const [navSchemaId, setNavSchemaId] = useState<string | null>(null);

  // Search
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const isInSearch = query.trim().length > 0;

  // Selection (keyed by datasetId)
  const [selected, setSelected] = useState<Map<string, WarehousePick>>(
    () => new Map((initialSelection || []).map((p) => [p.datasetId, p])),
  );

  const excludeSet = useMemo(() => new Set(excludeIds || []), [excludeIds]);
  const isExcluded = useCallback(
    (l: WhLeaf) => excludeSet.has(l.id) || (!!l.file_id && excludeSet.has(l.file_id)),
    [excludeSet],
  );

  const [fetchError, setFetchError] = useState<string | null>(null);

  // ── Fetch the Warehouse catalog tree (single round-trip; the whole tree
  // fits comfortably in memory — same assumption WarehouseTab makes). ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoading(true);
      setFetchError(null);
      try {
        const r = await fetch('/api/dataspace/catalog', { cache: 'no-store' });
        if (!r.ok) {
          const body = await r.text().catch(() => '');
          if (!cancelled) { setCatalogs([]); setFetchError(`HTTP ${r.status}${body ? ` — ${body.slice(0, 200)}` : ''}`); }
          return;
        }
        const d = await r.json();
        if (!cancelled) setCatalogs(Array.isArray(d?.catalogs) ? d.catalogs : []);
      } catch (e: any) {
        if (!cancelled) { setCatalogs([]); setFetchError(e?.message || 'network error'); }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // ── ESC closes, autofocus search ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => { searchInputRef.current?.focus(); }, []);

  const navCatalog = useMemo(() => catalogs.find((c) => c.id === navCatalogId) || null, [catalogs, navCatalogId]);
  const navSchema = useMemo(() => navCatalog?.schemas.find((s) => s.id === navSchemaId) || null, [navCatalog, navSchemaId]);

  // ── Navigation ──
  const openCatalog = (c: WhCatalog) => { setNavCatalogId(c.id); setNavSchemaId(null); setQuery(''); };
  const openSchema = (s: WhSchema) => { setNavSchemaId(s.id); };
  const goRoot = () => { setNavCatalogId(null); setNavSchemaId(null); };
  const goCatalog = () => { setNavSchemaId(null); };

  const schemaLeaves = useCallback((s: WhSchema): FlatLeaf[] => {
    if (!navCatalog) return [];
    const out: FlatLeaf[] = [];
    for (const l of s.datasets || []) out.push({ leaf: l, kind: 'dataset', catalog: navCatalog.name, schema: s.name });
    for (const l of s.volumes || []) out.push({ leaf: l, kind: 'media_set', catalog: navCatalog.name, schema: s.name });
    for (const l of s.unstructuredDatasets || []) out.push({ leaf: l, kind: 'unstructured_dataset', catalog: navCatalog.name, schema: s.name });
    return out;
  }, [navCatalog]);

  // ── Flat search across the WHOLE tree (leaves only — the useful case for
  // a data picker is "find the table", not "find the folder"). ──
  const allLeaves = useMemo<FlatLeaf[]>(() => {
    const out: FlatLeaf[] = [];
    for (const c of catalogs) {
      for (const s of c.schemas) {
        for (const l of s.datasets || []) out.push({ leaf: l, kind: 'dataset', catalog: c.name, schema: s.name });
        for (const l of s.volumes || []) out.push({ leaf: l, kind: 'media_set', catalog: c.name, schema: s.name });
        for (const l of s.unstructuredDatasets || []) out.push({ leaf: l, kind: 'unstructured_dataset', catalog: c.name, schema: s.name });
      }
    }
    return out;
  }, [catalogs]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return allLeaves.filter((fl) => (fl.leaf.display_name || fl.leaf.name).toLowerCase().includes(q));
  }, [allLeaves, query]);

  // ── Selection ──
  const toggleSelect = useCallback((fl: FlatLeaf) => {
    if (!selectableKinds.has(fl.kind) || isExcluded(fl.leaf)) return;
    // Gate de tier: un consumidor con política 'require' no puede seleccionar
    // una tabla por debajo de su tier (defensa; el render ya la deshabilita).
    if (fl.kind === 'dataset' && !isDatasetAllowed(consumer, fl.leaf.tier)) return;
    const pick = toPick(fl);
    setSelected((prev) => {
      const n = new Map(prev);
      if (mode === 'single') {
        if (n.has(pick.datasetId)) n.delete(pick.datasetId);
        else { n.clear(); n.set(pick.datasetId, pick); }
      } else {
        n.has(pick.datasetId) ? n.delete(pick.datasetId) : n.set(pick.datasetId, pick);
      }
      return n;
    });
  }, [mode, selectableKinds, isExcluded, consumer]);

  const removeSelected = useCallback((datasetId: string) => {
    setSelected((prev) => { if (!prev.has(datasetId)) return prev; const n = new Map(prev); n.delete(datasetId); return n; });
  }, []);

  const isItemSelected = (id: string) => selected.has(id);
  const selectionArray = useMemo(() => Array.from(selected.values()), [selected]);

  // ── Breadcrumb ──
  const breadcrumbs: Array<{ label: string; onClick: () => void; isCurrent: boolean }> = [];
  breadcrumbs.push({ label: 'Warehouse', onClick: goRoot, isCurrent: !navCatalogId });
  if (navCatalog) {
    breadcrumbs.push({ label: navCatalog.name, onClick: goCatalog, isCurrent: !navSchemaId });
    if (navSchema) breadcrumbs.push({ label: navSchema.name, onClick: () => {}, isCurrent: true });
  }
  const currentPath = navCatalog ? `/${navCatalog.name}${navSchema ? '/' + navSchema.name : ''}` : '/';

  // ── Leaf row (dataset / volume / unstructured dataset) ──
  const renderLeafRow = (fl: FlatLeaf, showPath: boolean) => {
    const { leaf, kind } = fl;
    const excluded = isExcluded(leaf);
    const selectable = selectableKinds.has(kind);
    const isSel = isItemSelected(leaf.id);
    // Gate de tier (solo tablas): un consumidor 'require' deshabilita las que no
    // llegan a su tier; 'prefer' solo avisa. SSOT: lib/datasets/tier-policy.ts.
    const notice = kind === 'dataset' ? tierNotice(consumer, leaf.tier) : null;
    const blockedByTier = kind === 'dataset' && !isDatasetAllowed(consumer, leaf.tier);
    const isDisabled = excluded || !selectable || blockedByTier;
    return (
      <div
        key={leaf.id}
        className={[styles.fbRow, isSel ? styles.fbRowSelected : '', isDisabled ? styles.fbRowDisabled : ''].join(' ')}
        onClick={() => { if (!isDisabled) toggleSelect(fl); }}
        title={notice?.message}
      >
        {!isDisabled && selectable && (
          <span className={`${styles.fbCheck} ${isSel ? styles.fbCheckActive : ''}`}>
            {isSel && <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round"><polyline points="20 6 9 17 4 12" /></svg>}
          </span>
        )}
        <span
          className={styles.fbRowIcon}
          title={kind === 'dataset' && tierOrNull(leaf.tier) ? `${TIER_META[tierOrNull(leaf.tier)!].label} — ${TIER_META[tierOrNull(leaf.tier)!].description}` : undefined}
        >
          {leafIcon(kind, leaf.tier)}
        </span>
        <div className={styles.fbRowInfo}>
          <span className={styles.fbRowName}>{leaf.display_name || leaf.name}</span>
          {showPath && <span className={styles.fbRowPath}>{fl.catalog}.{fl.schema}</span>}
        </div>
        {excluded ? (
          <span className={styles.fbRowType}>Already added</span>
        ) : notice ? (
          <span className={styles.fbRowType} style={{ color: notice.level === 'block' ? '#d29922' : 'var(--ws-text-tertiary)', fontStyle: 'italic' }} title={notice.message}>
            {notice.level === 'block' ? '⛔ ' : '⚠ '}{notice.message}
          </span>
        ) : (
          <span className={styles.fbRowType}>{KIND_LABEL[kind]}</span>
        )}
        {mode === 'single' && isSel && (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#2d72d2" strokeWidth="2.5" strokeLinecap="round" style={{ flexShrink: 0 }}>
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </div>
    );
  };

  return createPortal(
    <div className={styles.fbOverlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.fbModal} role="dialog" aria-label={title || defaultTitle}>
        {/* ── Header ── */}
        <div className={styles.fbHeader}>
          <span className={styles.fbTitle}>{title || defaultTitle}</span>
          <button type="button" className={styles.fbClose} onClick={onClose} aria-label="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {/* ── Search bar ── */}
        <div className={styles.fbSearch}>
          <svg className={styles.fbSearchIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
          <input
            ref={searchInputRef}
            className={styles.fbSearchInput}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search datasets…"
            spellCheck={false}
          />
          {query && (
            <button type="button" className={styles.fbSearchClear} onClick={() => setQuery('')}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>

        {/* ── Breadcrumb bar (hidden during search) ── */}
        {!isInSearch && (
          <div className={styles.fbBreadcrumb}>
            {breadcrumbs.map((bc, i) => (
              <React.Fragment key={i}>
                {i > 0 && <span className={styles.fbBreadSep}>›</span>}
                {bc.isCurrent ? (
                  <span className={styles.fbBreadCurrent}>{bc.label}</span>
                ) : (
                  <button type="button" className={styles.fbBreadLink} onClick={bc.onClick}>{bc.label}</button>
                )}
              </React.Fragment>
            ))}
          </div>
        )}

        {/* ── Selection pills (multi mode) ── */}
        {mode === 'multi' && selectionArray.length > 0 && (
          <div className={styles.fbPills}>
            {selectionArray.map((p) => (
              <span key={p.datasetId} className={styles.fbPill}>
                <span className={styles.fbPillIcon}>{leafIcon(p.type, p.tier, 12)}</span>
                <span className={styles.fbPillName}>{p.displayName}</span>
                <button type="button" className={styles.fbPillX} onClick={() => removeSelected(p.datasetId)}>
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </span>
            ))}
            <span className={styles.fbPillCount}>{selectionArray.length} selected</span>
          </div>
        )}

        {/* ── Main list ── */}
        <div className={styles.fbList}>
          {isInSearch ? (
            searchResults.length === 0 ? (
              <div className={styles.fbEmpty}>No results for "{query}"</div>
            ) : (
              searchResults.map((fl) => renderLeafRow(fl, true))
            )
          ) : isLoading ? (
            <div className={styles.fbEmpty}>Loading Warehouse…</div>
          ) : !navCatalog ? (
            /* ── Root: catalogs (≈ projects) ── */
            catalogs.length === 0 ? (
              <div className={styles.fbEmpty}>{fetchError ? `Couldn't load the Warehouse (${fetchError})` : 'No catalogs in the Warehouse.'}</div>
            ) : catalogs.map((c) => (
              <div key={c.id} className={styles.fbRow} onClick={() => openCatalog(c)}>
                <span className={styles.fbRowIcon}>{renderIconByName('cubes', 18, '#a0522d')}</span>
                <div className={styles.fbRowInfo}>
                  <span className={styles.fbRowName}>{c.name}</span>
                  {c.comment && <span className={styles.fbRowDesc}>{c.comment}</span>}
                </div>
                <ChevronRight />
              </div>
            ))
          ) : !navSchema ? (
            /* ── Catalog level: schemas (≈ folders) ── */
            navCatalog.schemas.length === 0 ? (
              <div className={styles.fbEmpty}>No schemas in this catalog.</div>
            ) : navCatalog.schemas.map((s) => (
              <div key={s.id} className={styles.fbRow} onClick={() => openSchema(s)}>
                <span className={styles.fbRowIcon}>{renderIconByName('curly-braces', 18, 'var(--ws-text-secondary)')}</span>
                <div className={styles.fbRowInfo}>
                  <span className={styles.fbRowName}>{s.name}</span>
                </div>
                <span className={styles.fbRowType}>Schema</span>
                <ChevronRight />
              </div>
            ))
          ) : (
            /* ── Schema level: items (≈ files) ── */
            schemaLeaves(navSchema).length === 0 ? (
              <div className={styles.fbEmpty}>This schema is empty.</div>
            ) : schemaLeaves(navSchema).map((fl) => renderLeafRow(fl, false))
          )}
        </div>

        {/* ── Footer ── */}
        <div className={styles.fbFooter}>
          <span className={styles.fbPath}>{isInSearch ? `Search: "${query}"` : currentPath}</span>
          <div className={styles.fbFooterActions}>
            <button type="button" className={styles.fbCancelBtn} onClick={onClose}>Cancel</button>
            <button
              type="button"
              className={styles.fbConfirmBtn}
              onClick={() => onConfirm(selectionArray)}
              disabled={disabled || selectionArray.length === 0}
            >
              {confirmLabel || defaultConfirm}
              {mode === 'multi' && selectionArray.length > 0 && ` (${selectionArray.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
