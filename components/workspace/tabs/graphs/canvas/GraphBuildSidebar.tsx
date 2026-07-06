// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/GraphBuildSidebar.tsx
// ═══════════════════════════════════════════════════════════════════
// Right-edge "build" drawer. Edits the schema of whichever single
// node is currently selected on the canvas:
//   • Label (free text input)
//   • Properties (dataset binding + property mappings — first phase
//     wires the dataset dropdown only, the table editor lands next)
//   • Constraints / Indexes (placeholders for the next phases)
//
// Two structural rules:
//   1. The sidebar is purely a controlled view of the parent's
//      canvas state. Every mutation goes through `onUpdate` so the
//      data graph (source of truth) and the autosave both stay in
//      sync.
//   2. Edge selection has a different config surface, so when more
//      than one node is selected (or the selection is an edge) we
//      bail to the empty state instead of pretending to edit.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { validateCatalog, compileCatalog } from '@/lib/graphs/persistence';
import {
  DATASET_TYPES as CANONICAL_TYPES,
  normalizeDbType,
  getTypeMeta,
  type BaseTypeEntry,
} from '@/lib/types/base-types';
import WarehousePickerModal, {
  type WarehousePick,
} from '@/components/workspace/shared/WarehousePickerModal';
import styles from './graphBuildSidebar.module.css';

// ─── Types ────────────────────────────────────────────────────────

/** A property mapped onto a node from a dataset column. */
export interface NodeProperty {
  /** Display name shown in the canvas / property table. Defaults to
   *  the source column name on first map; the user can rename later. */
  name: string;
  /** Logical type — defaults to whatever the column type was. */
  type: string;
  /** Source column the property is bound to (the join key into the
   *  dataset row). Acts as the stable identity of the property. */
  column: string;
  /** Whether this property is part of the node's ID (composite key
   *  allowed — multiple properties can have isId=true). Optional so
   *  legacy persisted nodes without the field default to false. */
  isId?: boolean;
}

/** A schema constraint declared on a node. UNIQUE and NOT NULL only
 *  in this phase — CHECK / DOMAIN deferred to a later iteration.
 *  Constraints derived from the ID (NODE KEY) are computed in render
 *  and never live in this array; only ADDITIONAL constraints persist. */
export interface NodeConstraint {
  /** Discriminator. UNIQUE = no two nodes share these values;
   *  NOT_NULL = these properties must be present. */
  kind: 'unique' | 'not_null';
  /** Property names this constraint applies to. For UNIQUE, the
   *  combination is the unique tuple (composite alternate key). For
   *  NOT_NULL, each listed property is independently required. */
  properties: string[];
}

/** A secondary index declared on a node. Phase 1 only carries the
 *  generic 'regular' kind — fulltext / vector / spatial deferred.
 *  The unique index that backs the ID is computed in render and is
 *  not stored here, just like the implicit constraints. */
export interface NodeIndex {
  /** Discriminator. Reserved for future kinds — for now just the
   *  default B-tree-style index that the engine picks. */
  kind: 'regular';
  /** Property names covered by this index. Multiple properties =
   *  composite index (matters for filters that combine fields). */
  properties: string[];
}

/** For an edge bound to a join-table-style dataset, this records
 *  which columns of the row carry the source/target node IDs. The
 *  ingest pipeline uses these to resolve the dataset rows back into
 *  real graph relationships. */
export interface EdgeNodeMapping {
  fromColumn: string | null;
  toColumn: string | null;
}

interface SelectionBase {
  id: string;
  /** Display name. For nodes the sidebar surfaces this as "Label";
   *  for edges as "Relationship type". The persistent attr name on
   *  the data graph is `label` in both cases for consistency. */
  label: string;
  datasetId: string | null;
  properties: NodeProperty[];
  constraints: NodeConstraint[];
  indexes: NodeIndex[];
}

export type EdgeCardinality = '1:1' | '1:N' | 'N:1' | 'N:M';

export type GraphBuildSidebarSelection =
  | (SelectionBase & { kind: 'node' })
  | (SelectionBase & {
      kind: 'edge';
      /** Display label of the source endpoint, just for the header
       *  read-out — the canvas owns the actual binding. */
      sourceNodeLabel: string | null;
      targetNodeLabel: string | null;
      /** ID-property names declared on the source endpoint node. */
      sourceNodeIdProps: string[];
      /** ID-property names declared on the target endpoint node. */
      targetNodeIdProps: string[];
      nodeMapping: EdgeNodeMapping;
      cardinality: EdgeCardinality;
    });

export interface GraphBuildSidebarProps {
  open: boolean;
  onClose: () => void;
  /** Single-selection projection from the canvas. Null when nothing
   *  (or more than one item) is selected. The selection is a
   *  discriminated union — the sidebar branches on `kind` to render
   *  the right UI without coupling its state to whichever side of
   *  the canvas is currently active. */
  selection: GraphBuildSidebarSelection | null;
  /** Patch attributes on the currently selected item. Owned by the
   *  parent so the data graph + autosave stay authoritative. The
   *  parent dispatches to the right handler (node vs edge) based on
   *  the active selection — the sidebar doesn't have to know. */
  onUpdate: (patch: {
    label?: string;
    datasetId?: string | null;
    properties?: NodeProperty[];
    constraints?: NodeConstraint[];
    indexes?: NodeIndex[];
    nodeMapping?: EdgeNodeMapping;
    cardinality?: EdgeCardinality;
  }) => void;
  /** Identity needed to talk to /api/graphs and /api/datasets. */
  userId?: string | null;
  graphId?: string | null;
  /** @deprecated Retained for prop-compat with the canvas. Node/edge
   *  dataset binding no longer scopes to a credential — datasets are
   *  picked cross-catalog from the Warehouse (Data lake). */
  credentialId?: string | null;
  /** Catalog compilation status. Drives the status badge. */
  catalogStatus?: import('@/lib/graphs/catalog-types').CatalogStatus;
  /** Diagnostics scoped to the currently selected node/edge. */
  catalogDiagnostics?: import('@/lib/graphs/catalog-types').Diagnostic[];
  /** True when the current selection was part of the last export
   *  (i.e. it's in the validator's "validated" set). Items added
   *  after export are false here and must not show inline errors. */
  selectionValidated?: boolean;
  /** Callback to update canvas-level catalog state after validate/compile. */
  onCatalogUpdate?: (
    status: import('@/lib/graphs/catalog-types').CatalogStatus,
    diagnostics: import('@/lib/graphs/catalog-types').Diagnostic[],
  ) => void;
}

interface ColumnDef {
  name: string;
  type?: string;
  nullable?: boolean;
}

/** Wrapper: normalise a raw DB column type to a canonical base type.
 *  Delegates to the global normalizeDbType from lib/types/base-types. */
function normalizeBaseType(raw: string | undefined): string {
  return normalizeDbType(raw ?? '');
}

/** Group the canonical types by their group for the dropdown. */
const TYPE_GROUPS: { group: string; types: BaseTypeEntry[] }[] = [];
{
  const seen = new Map<string, BaseTypeEntry[]>();
  for (const t of CANONICAL_TYPES) {
    let arr = seen.get(t.group);
    if (!arr) { arr = []; seen.set(t.group, arr); }
    arr.push(t);
  }
  for (const [group, types] of seen) {
    TYPE_GROUPS.push({ group, types });
  }
}

// Resolved metadata for the dataset a node/edge is bound to. The binding key
// is `datasetId` (the facade key); we resolve it → its column `schema` (drives
// the property mapper) + its qualified `catalog.schema.table` (for display),
// server-resolved fresh via GET /api/datasets?datasetId=…
interface BoundDatasetMeta {
  schema: ColumnDef[];
  qualifiedName: string | null;
  displayName: string;
}

type Tab = 'properties' | 'constraints' | 'indexes';

// ─── Component ────────────────────────────────────────────────────

export default function GraphBuildSidebar({
  open,
  onClose,
  selection,
  onUpdate,
  userId,
  graphId,
  catalogStatus = 'draft',
  catalogDiagnostics = [],
  selectionValidated = false,
  onCatalogUpdate,
}: GraphBuildSidebarProps) {
  const [activeTab, setActiveTab] = useState<Tab>('properties');

  // Inline errors only appear for items the validator actually
  // processed in the last export. Either (a) the selection carries
  // server diagnostics we already know about, or (b) the canvas has
  // told us the item is in its validated set — which catches the
  // case where a fully-valid item has since been broken locally.
  const validated =
    catalogStatus !== 'draft' &&
    (catalogDiagnostics.length > 0 || selectionValidated);

  // Local label buffer so the user can type without round-tripping
  // through the parent on every keystroke. Committed on blur (or
  // Enter) via onUpdate. Reset whenever the selection changes so we
  // never show a stale buffer when switching nodes.
  const [labelDraft, setLabelDraft] = useState<string>('');
  useEffect(() => {
    setLabelDraft(selection?.label ?? '');
  }, [selection?.id, selection?.label]);

  // Filter out server diagnostics that the user has already resolved
  // in the current selection — no need to re-export to clear them.
  const liveDiagnostics = validated
    ? catalogDiagnostics.filter((d) => {
        if (!selection) return true;
        switch (d.code) {
          case 'LABEL_EMPTY':
          case 'EDGE_LABEL_EMPTY':
            return !labelDraft.trim();
          case 'NO_DATASET':
          case 'EDGE_NO_DATASET':
            return !selection.datasetId;
          case 'NO_PROPERTIES':
            return selection.properties.length === 0;
          case 'NO_ID_PROPERTY':
            return !selection.properties.some((p) => p.isId);
          case 'EDGE_MISSING_MAPPING':
            return selection.kind === 'edge' && (
              !selection.nodeMapping.fromColumn || !selection.nodeMapping.toColumn
            );
          default:
            return true;
        }
      })
    : [];

  // ── Warehouse dataset binding ─────────────────────────────────
  // The node/edge is bound to a Warehouse dataset picked from the
  // WarehousePickerModal (catalog.schema.table → datasetId, the facade
  // key). The legacy credential-scoped `/api/datasets?credentialId` list is
  // SUPPRESSED — datasets are addressed cross-catalog from the Data lake, not
  // from whichever credential the graph happens to be bound to.
  const [pickerOpen, setPickerOpen] = useState(false);
  const [datasetMeta, setDatasetMeta] = useState<BoundDatasetMeta | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [datasetError, setDatasetError] = useState<string | null>(null);

  // Resolve the bound datasetId → its column schema + qualified coordinate.
  // The single-dataset endpoint server-resolves the coordinate fresh, so the
  // displayed `catalog.schema.table` never goes stale if the table is moved.
  const boundDatasetId = selection?.datasetId ?? null;
  useEffect(() => {
    if (!boundDatasetId) {
      setDatasetMeta(null);
      setDatasetError(null);
      return;
    }
    let cancelled = false;
    setDatasetLoading(true);
    setDatasetError(null);
    fetch(`/api/datasets?datasetId=${encodeURIComponent(boundDatasetId)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (cancelled) return;
        const ds = data?.dataset;
        setDatasetMeta({
          schema: Array.isArray(ds?.schema) ? ds.schema : [],
          qualifiedName: data?.qualifiedName ?? null,
          displayName: ds?.display_name || ds?.name || '',
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setDatasetError(err?.message || 'Failed to load dataset');
        setDatasetMeta(null);
      })
      .finally(() => {
        if (!cancelled) setDatasetLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [boundDatasetId]);

  // On pick: bind the new datasetId (clearing the stale property mapping) and
  // optimistically show the qualified name until the by-id fetch resolves the
  // column schema.
  const handlePickDataset = useCallback(
    (picks: WarehousePick[]) => {
      const p = picks[0];
      if (p) {
        onUpdate({ datasetId: p.datasetId, properties: [] });
        setDatasetMeta({
          schema: [],
          qualifiedName: p.qualifiedName,
          displayName: p.displayName,
        });
      }
      setPickerOpen(false);
    },
    [onUpdate],
  );

  // ── Map-properties menu state ────────────────────────────────
  // Open/close + a draft Set of selected column names. The draft is
  // local so checking/unchecking does NOT mutate the node until the
  // user hits Done — Cancel just throws the draft away. Initialised
  // from the node's existing properties whenever the menu opens, so
  // re-opening the menu pre-checks what was previously mapped.
  const [mapMenuOpen, setMapMenuOpen] = useState(false);
  const [mapDraft, setMapDraft] = useState<Set<string>>(new Set());
  // Ref to the dataset row + floating menu wrapper so we can detect
  // outside clicks and close the menu without a backdrop. The menu
  // is rendered as an absolute child of this wrapper, so anything
  // clicked outside it (including elsewhere inside the sidebar)
  // counts as "click out" and dismisses.
  const mapMenuWrapRef = useRef<HTMLDivElement | null>(null);

  // ── ID multi-select state ───────────────────────────────────
  // Same pattern as the map menu: an open flag, an inline search
  // query, and a wrapper ref for click-outside dismissal. The chip
  // input is the anchor, the dropdown floats just below it.
  const [idDropdownOpen, setIdDropdownOpen] = useState(false);
  const [idQuery, setIdQuery] = useState('');
  const idWrapRef = useRef<HTMLDivElement | null>(null);

  // ── Add-constraint form state ───────────────────────────────
  // The form is a collapsed inline panel under the additional list.
  // When open, the user picks a kind (UNIQUE / NOT_NULL) and toggles
  // properties via checkboxes; Save commits to the constraints array,
  // Cancel discards. Closing the form clears the draft so the next
  // open starts from scratch.
  const [constraintFormOpen, setConstraintFormOpen] = useState(false);
  const [constraintDraftKind, setConstraintDraftKind] =
    useState<NodeConstraint['kind']>('unique');
  const [constraintDraftProps, setConstraintDraftProps] = useState<Set<string>>(
    new Set(),
  );

  // ── Add-index form state ────────────────────────────────────
  // Mirrors the constraint form. Phase 1 only supports kind='regular'
  // so the kind selector is hidden — when fulltext / vector arrive,
  // it slots in here without changing the surrounding shape.
  const [indexFormOpen, setIndexFormOpen] = useState(false);
  const [indexDraftProps, setIndexDraftProps] = useState<Set<string>>(
    new Set(),
  );

  // The bound dataset's column list drives the property mapper. It comes
  // from the by-id resolution (datasetMeta), not a credential-scoped list.
  const datasetColumns = datasetMeta?.schema ?? [];

  // Reset the menu whenever selection or dataset changes underneath
  // the open menu so the user never sees stale columns from another
  // node / table.
  useEffect(() => {
    setMapMenuOpen(false);
  }, [selection?.id, selection?.datasetId]);

  // ── Handlers ─────────────────────────────────────────────────
  const commitLabel = () => {
    if (!selection) return;
    if (labelDraft === selection.label) return;
    onUpdate({ label: labelDraft });
  };

  const toggleMapMenu = () => {
    if (mapMenuOpen) {
      setMapMenuOpen(false);
      return;
    }
    if (!selection?.datasetId || datasetColumns.length === 0) return;
    // Pre-check whatever's already mapped on the node so the menu
    // round-trips edits instead of asking the user to reselect.
    const initial = new Set<string>(
      (selection.properties ?? []).map((p) => p.column),
    );
    setMapDraft(initial);
    setMapMenuOpen(true);
  };

  const cancelMapMenu = () => setMapMenuOpen(false);

  // Close the floating menu on any click that lands outside the
  // wrapper (the dataset row + the menu itself). The button + the
  // menu are both inside mapMenuWrapRef so this leaves their own
  // interactions alone. Re-bound on every open so we don't pay the
  // listener cost while the menu is closed.
  useEffect(() => {
    if (!mapMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const root = mapMenuWrapRef.current;
      if (!root) return;
      if (root.contains(e.target as Node)) return;
      setMapMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [mapMenuOpen]);

  // Same click-outside dance for the ID multi-select dropdown.
  useEffect(() => {
    if (!idDropdownOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const root = idWrapRef.current;
      if (!root) return;
      if (root.contains(e.target as Node)) return;
      setIdDropdownOpen(false);
      setIdQuery('');
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [idDropdownOpen]);

  const toggleMapColumn = (col: string) => {
    setMapDraft((prev) => {
      const next = new Set(prev);
      if (next.has(col)) next.delete(col);
      else next.add(col);
      return next;
    });
  };

  const allChecked =
    datasetColumns.length > 0 &&
    datasetColumns.every((c) => mapDraft.has(c.name));
  const toggleSelectAll = () => {
    setMapDraft(
      allChecked ? new Set() : new Set(datasetColumns.map((c) => c.name)),
    );
  };

  const commitMapMenu = () => {
    if (!selection) return;

    // Set of column names this dataset exposes — anything outside it
    // is treated as a manual / orphan property and stays untouched.
    const datasetColNames = new Set(datasetColumns.map((c) => c.name));

    // Pass 1 — survivors. Two sources keep their place in the table:
    //   • manual properties (no column, or column not in this dataset)
    //   • dataset-bound properties whose column is still checked in
    //     the draft (preserves any inline rename / retype the user
    //     already applied to the row)
    const survivors: NodeProperty[] = selection.properties.filter((p) => {
      if (!datasetColNames.has(p.column)) return true;
      return mapDraft.has(p.column);
    });

    // Pass 2 — additions. Newly-checked columns that the survivors
    // pass didn't already cover get appended to the end of the table
    // with default name + normalised type.
    const survivorColumns = new Set(survivors.map((p) => p.column));
    const additions: NodeProperty[] = datasetColumns
      .filter((c) => mapDraft.has(c.name) && !survivorColumns.has(c.name))
      .map((c) => ({
        name: c.name,
        type: normalizeBaseType(c.type),
        column: c.name,
      }));

    onUpdate({ properties: [...survivors, ...additions] });
    setMapMenuOpen(false);
  };

  // ── Property table handlers ─────────────────────────────────
  const updateProperty = (index: number, patch: Partial<NodeProperty>) => {
    if (!selection) return;
    const next = selection.properties.map((p, i) =>
      i === index ? { ...p, ...patch } : p,
    );
    onUpdate({ properties: next });
  };

  const removeProperty = (index: number) => {
    if (!selection) return;
    const next = selection.properties.filter((_, i) => i !== index);
    onUpdate({ properties: next });
  };

  // ── ID multi-select handlers ────────────────────────────────
  // The ID picker addresses properties by name (the user-visible
  // identity in the chip), not by array index. Set/clear by name so
  // the chip list and the dropdown stay in lockstep with the
  // property table even after reorders / renames.
  const setIsIdByName = (name: string, isId: boolean) => {
    if (!selection) return;
    const next = selection.properties.map((p) =>
      p.name === name ? { ...p, isId } : p,
    );
    onUpdate({ properties: next });
  };

  const clearAllIds = () => {
    if (!selection) return;
    if (!selection.properties.some((p) => p.isId)) return;
    const next = selection.properties.map((p) => ({ ...p, isId: false }));
    onUpdate({ properties: next });
  };

  // ── Constraint handlers ─────────────────────────────────────
  const openConstraintForm = () => {
    setConstraintDraftKind('unique');
    setConstraintDraftProps(new Set());
    setConstraintFormOpen(true);
  };

  const cancelConstraintForm = () => {
    setConstraintFormOpen(false);
    setConstraintDraftProps(new Set());
  };

  const toggleConstraintDraftProp = (name: string) => {
    setConstraintDraftProps((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const saveConstraint = () => {
    if (!selection) return;
    if (constraintDraftProps.size === 0) return;
    // Preserve the order of properties as they appear in the table
    // so the chip list reads consistently across re-renders.
    const draftSet = constraintDraftProps;
    const orderedNames = selection.properties
      .filter((p) => draftSet.has(p.name))
      .map((p) => p.name);
    const next: NodeConstraint = {
      kind: constraintDraftKind,
      properties: orderedNames,
    };
    onUpdate({ constraints: [...selection.constraints, next] });
    cancelConstraintForm();
  };

  const removeConstraint = (index: number) => {
    if (!selection) return;
    const next = selection.constraints.filter((_, i) => i !== index);
    onUpdate({ constraints: next });
  };

  // ── Index handlers ──────────────────────────────────────────
  const openIndexForm = () => {
    setIndexDraftProps(new Set());
    setIndexFormOpen(true);
  };

  const cancelIndexForm = () => {
    setIndexFormOpen(false);
    setIndexDraftProps(new Set());
  };

  const toggleIndexDraftProp = (name: string) => {
    setIndexDraftProps((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const saveIndex = () => {
    if (!selection) return;
    if (indexDraftProps.size === 0) return;
    const draftSet = indexDraftProps;
    const orderedNames = selection.properties
      .filter((p) => draftSet.has(p.name))
      .map((p) => p.name);
    const next: NodeIndex = {
      kind: 'regular',
      properties: orderedNames,
    };
    onUpdate({ indexes: [...selection.indexes, next] });
    cancelIndexForm();
  };

  const removeIndex = (index: number) => {
    if (!selection) return;
    const next = selection.indexes.filter((_, i) => i !== index);
    onUpdate({ indexes: next });
  };

  // The + button adds an empty manual property — distinct from
  // "Map properties" which pulls rows from the bound dataset. We pick
  // the next available "new_property" name (suffixed with _2, _3, …
  // when collisions exist) so consecutive clicks never overwrite
  // each other and the user can rename them inline afterwards.
  const addProperty = () => {
    if (!selection) return;
    const used = new Set(selection.properties.map((p) => p.name));
    const base = 'new_property';
    let candidate = base;
    let counter = 2;
    while (used.has(candidate)) {
      candidate = `${base}_${counter++}`;
    }
    const next: NodeProperty[] = [
      ...selection.properties,
      { name: candidate, type: 'string', column: '' },
    ];
    onUpdate({ properties: next });
  };

  // ─── Catalog actions ───────────────────────────────────────────
  const [catalogLoading, setCatalogLoading] = useState(false);

  const handleValidate = useCallback(async () => {
    if (!graphId || !userId) return;
    setCatalogLoading(true);
    try {
      const result = await validateCatalog(graphId, userId);
      onCatalogUpdate?.(
        result.valid ? 'valid' : 'invalid',
        result.diagnostics,
      );
    } catch (err) {
      console.warn('[GraphBuildSidebar] validate failed', err);
      const msg = err instanceof Error ? err.message : 'Network error';
      onCatalogUpdate?.('invalid', [
        {
          level: 'error',
          code: 'DATASET_NOT_FOUND',
          message: `Validation failed: ${msg}`,
          target: { kind: 'node', id: '' },
        },
      ]);
    } finally {
      setCatalogLoading(false);
    }
  }, [graphId, userId, onCatalogUpdate]);

  const handleCompile = useCallback(async () => {
    if (!graphId || !userId) return;
    setCatalogLoading(true);
    try {
      const catalog = await compileCatalog(graphId, userId);
      onCatalogUpdate?.(catalog.status, catalog.diagnostics);
    } catch (err) {
      console.warn('[GraphBuildSidebar] compile failed', err);
      const msg = err instanceof Error ? err.message : 'Network error';
      onCatalogUpdate?.('invalid', [
        {
          level: 'error',
          code: 'DATASET_NOT_FOUND',
          message: `Compilation failed: ${msg}`,
          target: { kind: 'node', id: '' },
        },
      ]);
    } finally {
      setCatalogLoading(false);
    }
  }, [graphId, userId, onCatalogUpdate]);

  // ─── Render ────────────────────────────────────────────────────

  return (
    <aside
      className={`${styles.root} ${open ? styles.open : styles.closed}`}
      aria-hidden={!open}
    >
      {/* ── Header ─────────────────────────────────────────────── */}
      <header className={styles.header}>
        <div>
          <div className={styles.eyebrow}>Canvas</div>
          <h2 className={styles.title}>Build</h2>
        </div>
        <button
          type="button"
          className={styles.closeBtn}
          onClick={onClose}
          title="Close panel"
          aria-label="Close panel"
        >
          ›
        </button>
      </header>

      {/* ── Body ───────────────────────────────────────────────── */}
      <div className={styles.body}>
        {!selection ? (
          <div className={styles.placeholder}>
            Select a single node or relationship to edit its schema.
          </div>
        ) : (
          <>
            {/* ── Label / Relationship type section ────────── */}
            {/* Same input shape, only the heading + placeholder
                + aria text change between node and edge selection. */}
            <section className={styles.section}>
              <div className={styles.sectionTitle}>
                {selection.kind === 'edge' ? 'Relationship type' : 'Label'}
              </div>
              {selection.kind === 'edge' && (
                <div className={styles.subSectionHint}>
                  {selection.sourceNodeLabel || '—'}{' '}
                  <span className={styles.relArrow}>→</span>{' '}
                  {selection.targetNodeLabel || '—'}
                </div>
              )}
              <input
                type="text"
                className={`${styles.input} ${validated && !labelDraft.trim() ? styles.inputError : ''}`}
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onBlur={commitLabel}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitLabel();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                placeholder={
                  selection.kind === 'edge' ? 'Relationship type' : 'Enter Label'
                }
                aria-label={
                  selection.kind === 'edge' ? 'Relationship type' : 'Node label'
                }
              />
              {validated && !labelDraft.trim() && (
                <div className={styles.fieldError}>
                  <span className={styles.fieldErrorDot} />
                  Cannot be empty
                </div>
              )}
              {selection.kind === 'edge' && (
                <>
                  <label
                    className={styles.fieldLabel}
                    htmlFor="bs-cardinality"
                  >
                    Cardinality
                  </label>
                  <select
                    id="bs-cardinality"
                    className={styles.select}
                    value={selection.cardinality}
                    onChange={(e) =>
                      onUpdate({
                        cardinality: e.target.value as EdgeCardinality,
                      })
                    }
                    aria-label="Relationship cardinality"
                  >
                    <option value="N:M">N : M</option>
                    <option value="1:N">1 : N</option>
                    <option value="N:1">N : 1</option>
                    <option value="1:1">1 : 1</option>
                  </select>
                </>
              )}
            </section>

            {/* ── Server diagnostics for this selection ───── */}
            {liveDiagnostics.length > 0 && (
              <div className={styles.section}>
                {liveDiagnostics.map((d, i) => (
                  <div
                    key={`${d.code}-${d.target.property ?? ''}-${i}`}
                    className={styles.validationBanner}
                  >
                    <span className={styles.validationBannerIcon}>!</span>
                    {d.message}
                  </div>
                ))}
              </div>
            )}

            {/* ── Tabs ─────────────────────────────────────── */}
            <div className={styles.tabs} role="tablist">
              <TabButton
                active={activeTab === 'properties'}
                onClick={() => setActiveTab('properties')}
                label="Properties"
                error={validated && (
                  !selection.datasetId ||
                  selection.properties.length === 0 ||
                  (selection.kind === 'edge' && selection.datasetId != null && (
                    !selection.nodeMapping.fromColumn || !selection.nodeMapping.toColumn
                  ))
                )}
              />
              <TabButton
                active={activeTab === 'constraints'}
                onClick={() => setActiveTab('constraints')}
                label="Constraints"
              />
              <TabButton
                active={activeTab === 'indexes'}
                onClick={() => setActiveTab('indexes')}
                label="Indexes"
              />
            </div>

            {/* ── Tab body ─────────────────────────────────── */}
            {activeTab === 'properties' && (
              <section className={styles.section}>
                <div className={styles.sectionHead}>
                  <div className={styles.sectionTitle}>Properties</div>
                  <button
                    type="button"
                    className={styles.iconBtn}
                    onClick={addProperty}
                    title="Add empty property"
                    aria-label="Add empty property"
                  >
                    +
                  </button>
                </div>
                <label
                  className={styles.fieldLabel}
                  htmlFor="bs-dataset"
                >
                  Dataset
                </label>
                {/* Select + Map properties button row. The wrapper
                    is the anchor for the floating menu — the menu
                    spawns absolutely positioned just below it so it
                    never pushes the property table or any other
                    section content out of the way. */}
                <div className={styles.rowWrap} ref={mapMenuWrapRef}>
                  <div className={styles.row}>
                    <button
                      type="button"
                      id="bs-dataset"
                      className={`${styles.select} ${validated && !selection.datasetId ? styles.inputError : ''}`}
                      style={{
                        textAlign: 'left',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        cursor: 'pointer',
                      }}
                      onClick={() => setPickerOpen(true)}
                      title={
                        datasetMeta?.qualifiedName ||
                        'Select a dataset from the Data lake'
                      }
                    >
                      {datasetLoading
                        ? 'Loading…'
                        : selection.datasetId
                        ? datasetMeta?.qualifiedName ||
                          datasetMeta?.displayName ||
                          'Dataset'
                        : 'Select dataset from the Data lake'}
                    </button>
                    <button
                      type="button"
                      className={styles.actionBtn}
                      onClick={toggleMapMenu}
                      disabled={
                        !selection.datasetId || datasetColumns.length === 0
                      }
                      title={
                        !selection.datasetId
                          ? 'Pick a dataset first'
                          : datasetColumns.length === 0
                          ? 'Selected dataset has no schema'
                          : 'Map properties from the dataset'
                      }
                      aria-expanded={mapMenuOpen}
                    >
                      Map properties
                    </button>
                  </div>

                  {/* ── Floating Map properties menu ────────── */}
                  {mapMenuOpen && (
                    <div
                      className={styles.mapMenu}
                      role="dialog"
                      aria-label="Map properties"
                    >
                      <div className={styles.mapMenuHead}>
                        <label className={styles.mapMenuAll}>
                          <input
                            type="checkbox"
                            checked={allChecked}
                            onChange={toggleSelectAll}
                            aria-label="Select all columns"
                          />
                          <span>Select all</span>
                        </label>
                        <span className={styles.mapMenuCount}>
                          {mapDraft.size} / {datasetColumns.length}
                        </span>
                      </div>
                      <ul className={styles.mapMenuList}>
                        {datasetColumns.map((col) => {
                          const checked = mapDraft.has(col.name);
                          return (
                            <li key={col.name} className={styles.mapMenuRow}>
                              <label className={styles.mapMenuLabel}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleMapColumn(col.name)}
                                />
                                <span className={styles.mapMenuColName}>
                                  {col.name}
                                </span>
                                {col.type && (
                                  <span className={styles.mapMenuColType}>
                                    {col.type}
                                  </span>
                                )}
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                      <div className={styles.mapMenuFoot}>
                        <button
                          type="button"
                          className={styles.btnGhost}
                          onClick={cancelMapMenu}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className={styles.btnPrimary}
                          onClick={commitMapMenu}
                        >
                          Done
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                {validated && !selection.datasetId && (
                  <div className={styles.fieldError}>
                    <span className={styles.fieldErrorDot} />
                    Must be specified
                  </div>
                )}
                {datasetError && (
                  <div className={styles.errorText}>{datasetError}</div>
                )}

                {/* ── Warehouse dataset picker ─────────────────── */}
                {/* catalog.schema.table → datasetId (the facade key).
                    Portals to <body>, so it renders correctly from
                    inside the drawer. */}
                {pickerOpen && (
                  <WarehousePickerModal
                    mode="single"
                    title={
                      selection.kind === 'edge'
                        ? 'Select a dataset for this relationship'
                        : 'Select a dataset for this node'
                    }
                    selectableTypes={['dataset']}
                    onConfirm={handlePickDataset}
                    onClose={() => setPickerOpen(false)}
                  />
                )}

                {/* ── No-properties banner (nodes only) ──────────
                    Properties are MANDATORY on nodes (the node's
                    identity is defined by its isId properties) but
                    OPTIONAL on edges — a relationship is valid as
                    long as it has a bound dataset and a complete
                    nodeMapping; the source/target endpoints carry
                    identity via their own ID properties. This
                    mirrors the server validator (schema-validator.ts
                    NO_PROPERTIES is only emitted for nodes) and the
                    canvas tick logic (LOCAL_EDGE_CHECKS deliberately
                    omits NO_PROPERTIES). Previously the banner
                    rendered for ANY selection with zero properties,
                    flagging perfectly valid property-less edges in
                    red — this gate brings the sidebar in line with
                    the rest of the validation stack. */}
                {validated &&
                  selection.kind === 'node' &&
                  selection.properties.length === 0 && (
                    <div className={styles.validationBanner}>
                      <span className={styles.validationBannerIcon}>!</span>
                      No properties are defined. A node requires at least
                      one property.
                    </div>
                  )}

                {/* ── Edge-only: Node mapping ───────────────── */}
                {/* Tells the ingest pipeline which columns of the
                    bound dataset carry the source/target node IDs.
                    Disabled until a dataset is bound and exposes a
                    schema. Stored as `nodeMapping: { fromColumn,
                    toColumn }` on the edge attrs. */}
                {selection.kind === 'edge' && (
                  <div className={styles.subSection}>
                    <div className={styles.subSectionTitle}>
                      Node mapping
                    </div>
                    <div className={styles.subSectionHint}>
                      Map dataset columns to the source and target
                      node identifiers.
                    </div>
                    <div className={styles.nodeMappingTable}>
                      {/* Header */}
                      <div className={styles.nmHeader}>
                        <span />
                        <span>Node</span>
                        <span>ID</span>
                        <span>ID column</span>
                      </div>
                      {/* Source row */}
                      <div className={styles.nmRow}>
                        <span className={styles.nmEndpoint}>Source</span>
                        <span className={styles.nmNode}>
                          {selection.sourceNodeLabel || 'undefined'}
                        </span>
                        <span className={styles.nmIdProps}>
                          {selection.sourceNodeIdProps.length > 0
                            ? selection.sourceNodeIdProps.map((p) => (
                                <span key={p} className={styles.nmIdChip}>
                                  {p}
                                </span>
                              ))
                            : <span className={styles.nmUndefined}>undefined</span>}
                        </span>
                        <div>
                          <select
                            id="bs-from-col"
                            className={`${styles.select} ${validated && selection.datasetId && !selection.nodeMapping.fromColumn ? styles.inputError : ''}`}
                            value={selection.nodeMapping.fromColumn ?? ''}
                            onChange={(e) =>
                              onUpdate({
                                nodeMapping: {
                                  fromColumn: e.target.value || null,
                                  toColumn: selection.nodeMapping.toColumn,
                                },
                              })
                            }
                            disabled={
                              !selection.datasetId || datasetColumns.length === 0
                            }
                          >
                            <option value="">
                              {!selection.datasetId
                                ? '—'
                                : datasetColumns.length === 0
                                ? 'No schema'
                                : '—'}
                            </option>
                            {datasetColumns.map((c) => (
                              <option key={c.name} value={c.name}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          {validated && selection.datasetId && !selection.nodeMapping.fromColumn && (
                            <div className={styles.fieldError}>
                              <span className={styles.fieldErrorDot} />
                              Must be specified
                            </div>
                          )}
                        </div>
                      </div>
                      {/* Target row */}
                      <div className={styles.nmRow}>
                        <span className={styles.nmEndpoint}>Target</span>
                        <span className={styles.nmNode}>
                          {selection.targetNodeLabel || 'undefined'}
                        </span>
                        <span className={styles.nmIdProps}>
                          {selection.targetNodeIdProps.length > 0
                            ? selection.targetNodeIdProps.map((p) => (
                                <span key={p} className={styles.nmIdChip}>
                                  {p}
                                </span>
                              ))
                            : <span className={styles.nmUndefined}>undefined</span>}
                        </span>
                        <div>
                          <select
                            id="bs-to-col"
                            className={`${styles.select} ${validated && selection.datasetId && !selection.nodeMapping.toColumn ? styles.inputError : ''}`}
                            value={selection.nodeMapping.toColumn ?? ''}
                            onChange={(e) =>
                              onUpdate({
                                nodeMapping: {
                                  fromColumn: selection.nodeMapping.fromColumn,
                                  toColumn: e.target.value || null,
                                },
                              })
                            }
                            disabled={
                              !selection.datasetId || datasetColumns.length === 0
                            }
                          >
                            <option value="">
                              {!selection.datasetId
                                ? '—'
                                : datasetColumns.length === 0
                                ? 'No schema'
                                : '—'}
                            </option>
                            {datasetColumns.map((c) => (
                              <option key={c.name} value={c.name}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                          {selection.datasetId && !selection.nodeMapping.toColumn && (
                            <div className={styles.fieldError}>
                              <span className={styles.fieldErrorDot} />
                              Must be specified
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ── Mapped property table ─────────────────── */}
                {selection.properties.length > 0 && (
                  <div
                    className={styles.propTable}
                    role="table"
                    aria-label="Mapped properties"
                  >
                    {/* Sticky header lives outside the scroll wrapper
                        so the column titles stay visible no matter how
                        many rows the user maps. Each row keeps its own
                        grid template, so alignment between header and
                        body cells stays exact even though they live in
                        different DOM containers. */}
                    <div
                      className={`${styles.propTableRow} ${styles.propTableHead}`}
                      role="row"
                    >
                      <span className={styles.propTableCheckCol} aria-hidden />
                      <span role="columnheader">Name</span>
                      <span role="columnheader">Type</span>
                      <span role="columnheader">Column</span>
                      <span className={styles.propTableActionsCol} aria-hidden />
                    </div>
                    <div className={styles.propTableScroll}>
                      {selection.properties.map((prop, idx) => (
                        <PropertyRow
                          key={`${prop.column}-${idx}`}
                          property={prop}
                          columns={datasetColumns}
                          onChange={(patch) => updateProperty(idx, patch)}
                          onRemove={() => removeProperty(idx)}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {/* ── ID sub-section ─────────────────────────── */}
                {/* Multi-select chip input. The user picks one or more
                    of the existing properties as the node's ID
                    (composite key allowed). Selected props become
                    chips inside the input; available props live in a
                    floating dropdown that opens on click of the input
                    (or the chevron). The flag rides on each
                    NodeProperty so persistence + hydrate already
                    round-trip it via attrs.properties. */}
                {selection.properties.length > 0 && (() => {
                  const idProps = selection.properties.filter((p) => p.isId);
                  const availableProps = selection.properties.filter(
                    (p) => !p.isId,
                  );
                  const filteredAvailable = idQuery
                    ? availableProps.filter((p) =>
                        p.name
                          .toLowerCase()
                          .includes(idQuery.toLowerCase()),
                      )
                    : availableProps;
                  return (
                    <div className={styles.subSection}>
                      <div className={styles.subSectionTitle}>
                        ID
                        {selection.kind === 'edge' && (
                          <span className={styles.subSectionOptional}>
                            {' '}(optional)
                          </span>
                        )}
                      </div>
                      <div className={styles.subSectionHint}>
                        One or more properties that uniquely identify
                        the {selection.kind === 'edge' ? 'relationship' : 'node'}.
                      </div>
                      <div className={styles.idMultiselect} ref={idWrapRef}>
                        <div
                          className={styles.idMultiselectBox}
                          onClick={() => {
                            setIdDropdownOpen(true);
                          }}
                        >
                          {idProps.map((prop) => (
                            <span key={prop.name} className={styles.idChip}>
                              <span className={styles.idChipName}>
                                {prop.name}
                              </span>
                              <button
                                type="button"
                                className={styles.idChipRemove}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setIsIdByName(prop.name, false);
                                }}
                                title={`Remove ${prop.name} from ID`}
                                aria-label={`Remove ${prop.name} from ID`}
                              >
                                ×
                              </button>
                            </span>
                          ))}
                          <input
                            type="text"
                            className={styles.idMultiselectInput}
                            value={idQuery}
                            onChange={(e) => {
                              setIdQuery(e.target.value);
                              if (!idDropdownOpen) setIdDropdownOpen(true);
                            }}
                            onFocus={() => setIdDropdownOpen(true)}
                            placeholder={
                              idProps.length === 0
                                ? 'Select properties…'
                                : ''
                            }
                            aria-label="Search ID properties"
                          />
                        </div>
                        <button
                          type="button"
                          className={styles.idMultiselectAction}
                          onClick={(e) => {
                            e.stopPropagation();
                            clearAllIds();
                            setIdQuery('');
                          }}
                          disabled={idProps.length === 0}
                          title="Clear all"
                          aria-label="Clear all IDs"
                        >
                          ×
                        </button>
                        <span className={styles.idMultiselectDivider} aria-hidden />
                        <button
                          type="button"
                          className={styles.idMultiselectAction}
                          onClick={(e) => {
                            e.stopPropagation();
                            setIdDropdownOpen((v) => !v);
                          }}
                          title={idDropdownOpen ? 'Close' : 'Open'}
                          aria-expanded={idDropdownOpen}
                          aria-label="Toggle dropdown"
                        >
                          ⌄
                        </button>

                        {idDropdownOpen && (
                          <div className={styles.idDropdown} role="listbox">
                            {filteredAvailable.length === 0 ? (
                              <div className={styles.idDropdownEmpty}>
                                {availableProps.length === 0
                                  ? 'All properties are already IDs'
                                  : 'No matches'}
                              </div>
                            ) : (
                              filteredAvailable.map((prop) => (
                                <button
                                  type="button"
                                  key={prop.name}
                                  className={styles.idDropdownItem}
                                  onClick={() => {
                                    setIsIdByName(prop.name, true);
                                    setIdQuery('');
                                  }}
                                  role="option"
                                >
                                  <span className={styles.idDropdownItemName}>
                                    {prop.name}
                                  </span>
                                  {prop.type && (
                                    <span className={styles.idDropdownItemType}>
                                      {prop.type}
                                    </span>
                                  )}
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                      {validated && selection.kind === 'node' && idProps.length === 0 && (
                        <div className={styles.fieldError}>
                          <span className={styles.fieldErrorDot} />
                          At least one property must be marked as ID
                        </div>
                      )}
                    </div>
                  );
                })()}

              </section>
            )}

            {activeTab === 'constraints' && (() => {
              const idPropNames = selection.properties
                .filter((p) => p.isId)
                .map((p) => p.name);
              const hasId = idPropNames.length > 0;
              return (
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>Constraints</div>

                  {/* ── Implicit (from ID) ──────────────────── */}
                  {/* Read-only cards. Two derived constraints — UNIQUE
                      + NOT NULL — over the property set the user marked
                      as ID. They re-derive on every render so removing
                      a property from the ID makes them disappear, no
                      stale state. */}
                  {hasId && (
                    <div className={styles.constraintGroup}>
                      <div className={styles.constraintGroupTitle}>
                        Implicit{' '}
                        <span className={styles.constraintGroupHint}>
                          from ID
                        </span>
                      </div>
                      <ConstraintCard
                        kind="unique"
                        properties={idPropNames}
                        readOnly
                      />
                      <ConstraintCard
                        kind="not_null"
                        properties={idPropNames}
                        readOnly
                      />
                    </div>
                  )}

                  {/* ── Additional (editable) ───────────────── */}
                  <div className={styles.constraintGroup}>
                    <div className={styles.constraintGroupTitle}>
                      Additional
                    </div>

                    {selection.constraints.length === 0 &&
                      !constraintFormOpen && (
                        <div className={styles.constraintEmpty}>
                          No additional constraints yet.
                        </div>
                      )}

                    {selection.constraints.map((c, idx) => (
                      <ConstraintCard
                        key={`${c.kind}-${idx}`}
                        kind={c.kind}
                        properties={c.properties}
                        onRemove={() => removeConstraint(idx)}
                      />
                    ))}

                    {/* ── Add form (collapsed by default) ───── */}
                    {constraintFormOpen ? (
                      <div className={styles.constraintForm}>
                        <label className={styles.fieldLabel}>Kind</label>
                        <select
                          className={styles.select}
                          value={constraintDraftKind}
                          onChange={(e) =>
                            setConstraintDraftKind(
                              e.target.value as NodeConstraint['kind'],
                            )
                          }
                        >
                          <option value="unique">UNIQUE</option>
                          <option value="not_null">NOT NULL</option>
                        </select>

                        <label className={styles.fieldLabel}>
                          Properties
                        </label>
                        {selection.properties.length === 0 ? (
                          <div className={styles.constraintEmpty}>
                            Map at least one property first.
                          </div>
                        ) : (
                          <ul className={styles.constraintFormList}>
                            {selection.properties.map((prop) => {
                              const checked = constraintDraftProps.has(
                                prop.name,
                              );
                              return (
                                <li
                                  key={prop.name}
                                  className={styles.constraintFormRow}
                                >
                                  <label
                                    className={styles.constraintFormLabel}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        toggleConstraintDraftProp(prop.name)
                                      }
                                    />
                                    <span className={styles.idName}>
                                      {prop.name}
                                    </span>
                                    {prop.type && (
                                      <span className={styles.idType}>
                                        {prop.type}
                                      </span>
                                    )}
                                  </label>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        <div className={styles.constraintFormFoot}>
                          <button
                            type="button"
                            className={styles.btnGhost}
                            onClick={cancelConstraintForm}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className={styles.btnPrimary}
                            onClick={saveConstraint}
                            disabled={constraintDraftProps.size === 0}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={styles.constraintAddBtn}
                        onClick={openConstraintForm}
                        disabled={selection.properties.length === 0}
                        title={
                          selection.properties.length === 0
                            ? 'Map at least one property first'
                            : 'Add a constraint'
                        }
                      >
                        + Add constraint
                      </button>
                    )}
                  </div>
                </section>
              );
            })()}

            {activeTab === 'indexes' && (() => {
              const idPropNames = selection.properties
                .filter((p) => p.isId)
                .map((p) => p.name);
              const hasId = idPropNames.length > 0;
              return (
                <section className={styles.section}>
                  <div className={styles.sectionTitle}>Indexes</div>

                  {/* ── Implicit (from ID) ──────────────────── */}
                  {/* The unique index that backs the ID's UNIQUE
                      constraint. Mechanically required — every base
                      that enforces UNIQUE keeps an index behind it.
                      Re-derived on every render so toggling the ID
                      updates this card automatically. */}
                  {hasId && (
                    <div className={styles.constraintGroup}>
                      <div className={styles.constraintGroupTitle}>
                        Implicit{' '}
                        <span className={styles.constraintGroupHint}>
                          from ID
                        </span>
                      </div>
                      <IndexCard
                        properties={idPropNames}
                        unique
                        readOnly
                      />
                    </div>
                  )}

                  {/* ── Additional (editable) ───────────────── */}
                  <div className={styles.constraintGroup}>
                    <div className={styles.constraintGroupTitle}>
                      Additional
                    </div>

                    {selection.indexes.length === 0 && !indexFormOpen && (
                      <div className={styles.constraintEmpty}>
                        No additional indexes yet.
                      </div>
                    )}

                    {selection.indexes.map((idx, i) => (
                      <IndexCard
                        key={`${idx.kind}-${i}`}
                        properties={idx.properties}
                        onRemove={() => removeIndex(i)}
                      />
                    ))}

                    {/* ── Add form (collapsed by default) ───── */}
                    {indexFormOpen ? (
                      <div className={styles.constraintForm}>
                        <label className={styles.fieldLabel}>Properties</label>
                        {selection.properties.length === 0 ? (
                          <div className={styles.constraintEmpty}>
                            Map at least one property first.
                          </div>
                        ) : (
                          <ul className={styles.constraintFormList}>
                            {selection.properties.map((prop) => {
                              const checked = indexDraftProps.has(prop.name);
                              return (
                                <li
                                  key={prop.name}
                                  className={styles.constraintFormRow}
                                >
                                  <label
                                    className={styles.constraintFormLabel}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        toggleIndexDraftProp(prop.name)
                                      }
                                    />
                                    <span className={styles.idName}>
                                      {prop.name}
                                    </span>
                                    {prop.type && (
                                      <span className={styles.idType}>
                                        {prop.type}
                                      </span>
                                    )}
                                  </label>
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        <div className={styles.constraintFormFoot}>
                          <button
                            type="button"
                            className={styles.btnGhost}
                            onClick={cancelIndexForm}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className={styles.btnPrimary}
                            onClick={saveIndex}
                            disabled={indexDraftProps.size === 0}
                          >
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={styles.constraintAddBtn}
                        onClick={openIndexForm}
                        disabled={selection.properties.length === 0}
                        title={
                          selection.properties.length === 0
                            ? 'Map at least one property first'
                            : 'Add an index'
                        }
                      >
                        + Add index
                      </button>
                    )}
                  </div>
                </section>
              );
            })()}
          </>
        )}
      </div>
    </aside>
  );
}

// ─── Sub-components ──────────────────────────────────────────────

// Single constraint card. Renders a kind label + property chips.
// Read-only mode (used for the implicit "from ID" cards) drops the
// remove button and tags the card with a subtle "implicit" hint.
function ConstraintCard({
  kind,
  properties,
  readOnly,
  onRemove,
}: {
  kind: NodeConstraint['kind'];
  properties: string[];
  readOnly?: boolean;
  onRemove?: () => void;
}) {
  const kindLabel = kind === 'unique' ? 'UNIQUE' : 'NOT NULL';
  return (
    <div
      className={`${styles.constraintCard} ${
        readOnly ? styles.constraintCardReadOnly : ''
      }`}
    >
      <div className={styles.constraintCardHead}>
        <span className={styles.constraintKindBadge}>{kindLabel}</span>
        {!readOnly && onRemove && (
          <button
            type="button"
            className={styles.propRemoveBtn}
            onClick={onRemove}
            title="Remove constraint"
            aria-label="Remove constraint"
          >
            ×
          </button>
        )}
      </div>
      <div className={styles.constraintCardChips}>
        {properties.map((p) => (
          <span key={p} className={styles.constraintChip}>
            {p}
          </span>
        ))}
      </div>
    </div>
  );
}

// Single index card. Mirrors ConstraintCard structure but lives as
// its own component so the kind discrimination + badge styling stay
// scoped to indexes. The unique-from-ID variant uses a distinct
// "UNIQUE" badge so the user reads it as "this index doubles as the
// uniqueness enforcement", not just a regular lookup index.
function IndexCard({
  properties,
  unique,
  readOnly,
  onRemove,
}: {
  properties: string[];
  /** When true, render the badge as "UNIQUE" — used for the implicit
   *  index that backs the ID's uniqueness constraint. */
  unique?: boolean;
  readOnly?: boolean;
  onRemove?: () => void;
}) {
  const badgeLabel = unique ? 'UNIQUE' : 'INDEX';
  return (
    <div
      className={`${styles.constraintCard} ${
        readOnly ? styles.constraintCardReadOnly : ''
      }`}
    >
      <div className={styles.constraintCardHead}>
        <span className={styles.constraintKindBadge}>{badgeLabel}</span>
        {!readOnly && onRemove && (
          <button
            type="button"
            className={styles.propRemoveBtn}
            onClick={onRemove}
            title="Remove index"
            aria-label="Remove index"
          >
            ×
          </button>
        )}
      </div>
      <div className={styles.constraintCardChips}>
        {properties.map((p) => (
          <span key={p} className={styles.constraintChip}>
            {p}
          </span>
        ))}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  label,
  error,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  error?: boolean;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      className={`${styles.tab} ${active ? styles.tabActive : ''}`}
      onClick={onClick}
    >
      {error && <span className={styles.fieldErrorDot} />}
      {label}
    </button>
  );
}

// One row of the mapped property table. Holds a local name buffer so
// the user can type without round-tripping through the parent on
// every keystroke; commits on blur (or Enter). Type and Column use
// native selects since they're discrete enums and commit straight
// through onChange.
function PropertyRow({
  property,
  columns,
  onChange,
  onRemove,
}: {
  property: NodeProperty;
  columns: ColumnDef[];
  onChange: (patch: Partial<NodeProperty>) => void;
  onRemove: () => void;
}) {
  const [nameDraft, setNameDraft] = useState(property.name);
  useEffect(() => {
    setNameDraft(property.name);
  }, [property.name]);

  const commitName = () => {
    if (nameDraft === property.name) return;
    onChange({ name: nameDraft });
  };

  // Resolve the column definition for the bound column (if any).
  // When a column is bound, its type is authoritative — the Type
  // dropdown locks to it. Only unbound rows (created via +) allow
  // free type selection.
  const boundCol = property.column
    ? columns.find((c) => c.name === property.column) ?? null
    : null;
  const typeLocked = !!boundCol;
  const resolvedType = boundCol
    ? normalizeBaseType(boundCol.type)
    : property.type;

  // When column selection changes, auto-set the type to match.
  const handleColumnChange = (colName: string) => {
    if (!colName) {
      // Unbound — keep current type, clear column.
      onChange({ column: '' });
      return;
    }
    const col = columns.find((c) => c.name === colName);
    const newType = col ? normalizeBaseType(col.type) : property.type;
    onChange({ column: colName, type: newType });
  };

  return (
    <div className={styles.propTableRow} role="row">
      <input
        type="checkbox"
        className={styles.propTableCheck}
        aria-label={`Select ${property.name}`}
      />
      <input
        type="text"
        className={styles.propNameInput}
        value={nameDraft}
        onChange={(e) => setNameDraft(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitName();
            (e.target as HTMLInputElement).blur();
          }
        }}
        aria-label="Property name"
      />
      <select
        className={styles.propSelect}
        value={resolvedType}
        onChange={(e) => onChange({ type: e.target.value })}
        disabled={typeLocked}
        title={
          typeLocked
            ? `Type derived from column "${property.column}" (${boundCol?.type ?? ''})`
            : 'Select property type'
        }
        aria-label="Property type"
      >
        {typeLocked ? (
          <option value={resolvedType}>{resolvedType}</option>
        ) : (
          <>
            {TYPE_GROUPS.map((g) => (
              <optgroup key={g.group} label={g.group}>
                {g.types.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label ?? t.value}
                  </option>
                ))}
              </optgroup>
            ))}
            {!CANONICAL_TYPES.some((t) => t.value === property.type) && (
              <option value={property.type}>{property.type}</option>
            )}
          </>
        )}
      </select>
      <select
        className={styles.propSelect}
        value={property.column}
        onChange={(e) => handleColumnChange(e.target.value)}
        aria-label="Source column"
      >
        <option value="">—</option>
        {columns.map((c) => (
          <option key={c.name} value={c.name}>
            {c.name}
          </option>
        ))}
        {property.column &&
          !columns.find((c) => c.name === property.column) && (
            <option value={property.column}>
              {property.column} (missing)
            </option>
          )}
      </select>
      <button
        type="button"
        className={styles.propRemoveBtn}
        onClick={onRemove}
        title="Remove property"
        aria-label="Remove property"
      >
        ×
      </button>
    </div>
  );
}
