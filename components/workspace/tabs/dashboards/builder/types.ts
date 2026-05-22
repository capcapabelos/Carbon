// components/workspace/tabs/dashboards/builder/types.ts
/**
 * Dashboard Builder — Shared type definitions
 *
 * Central type file for the hybrid data model:
 *   - DashboardDataset: a named dataset within a dashboard (query-based or reference-based)
 *   - Widget types, filter types, etc.
 *   - PlanNode for SQL EXPLAIN plans
 *   - QueryHistoryEntry for query history tracking
 *
 * NOTE: Dashboards only support SQL and only consume `dataset` and `object_type`
 * sources. Cypher/graph queries live in the Graphs tab, not here.
 */

import type { AttachedSource, SourceField } from '../data';

// ============================================================================
// DASHBOARD DATASET — the core of the hybrid model
// ============================================================================

/**
 * A dataset defined within a dashboard.
 *
 * Two flavors:
 *   1. "query" — defined by SQL or Cypher, result cached after execution
 *   2. "reference" — points to an existing platform source (dataset, object_type, etc.)
 *
 * Widgets bind to these by datasetId, not to raw platform sources.
 */
export interface DashboardDataset {
  id: string;
  name: string;                          // user-chosen name, e.g. "sales_by_region"
  type: 'query' | 'reference';

  // ── Query-based datasets (SQL only) ──
  query?: string;
  queryStatus?: 'idle' | 'running' | 'success' | 'error';
  queryError?: string;

  // ── Query parameters (user-defined $param values) ──
  queryParams?: Record<string, string>;

  // ── Reference-based datasets (attached sources) ──
  sourceId?: string;
  sourceType?: 'dataset' | 'object_type';
  attachedSource?: AttachedSource;

  // ── Result schema (populated after first run or from source schema) ──
  resultSchema: DatasetColumn[];
  resultRowCount?: number;
  lastExecutedAt?: string;

  // ── Cached preview rows (stored in dashboard metadata for instant load) ──
  cachedPreviewRows?: Record<string, any>[];

  // ── Calculated fields (3.F) ──
  // Per-row derived columns evaluated client-side after the API returns
  // rows. Expressions support arithmetic (+ - * / %), parens, numeric
  // literals, and field references. They appear as additional columns in
  // resultSchema with role='measure' and calculated=true so panel selectors
  // treat them like any other measure. NULL on bad eval (missing field,
  // div-by-zero) — never throws.
  calculatedFields?: CalculatedField[];

  // ── Ontology metadata (5.A) ──
  // Populated only when sourceType === 'object_type'. Snapshot of the
  // semantic schema from object_types + object_type_properties, taken at
  // attach/refresh time. Lets widgets render with display names, role-aware
  // hints, identity badges, and the type's icon/color/plural_name without
  // re-fetching at render time. Untouched for raw datasets.
  ontology?: OntologyMeta;
}

export interface CalculatedField {
  name: string;        // identifier, must be unique within the dataset
  expression: string;  // e.g. "(revenue - cost) / revenue * 100"
  displayName?: string;
}

// ============================================================================
// ONTOLOGY METADATA (5.A) — denormalized snapshot of object_type semantics
// ============================================================================

/**
 * Visual + semantic identity of an object_type, captured at attach time.
 * Refreshed by DashboardBuilder's mount-time sync against the latest server
 * state. Camel-cased on the client; the API returns snake_case and we
 * translate at the AttachedSource boundary.
 */
export interface OntologyMeta {
  primaryKeyColumn: string | null;
  titleColumn: string | null;
  icon: string | null;
  color: string | null;
  pluralName: string | null;
  description: string | null;
  properties: OntologyProperty[];
}

export interface OntologyProperty {
  columnName: string;
  displayName: string | null;
  dataType: string | null;
  /** Semantic role assigned in Model Manager — overrides the inferred role
   *  from the raw SQL type. */
  role: 'dimension' | 'measure' | 'temporal' | null;
}

export interface DatasetColumn {
  name: string;
  type: string;                          // 'text' | 'bigint' | 'numeric' | 'boolean' | 'timestamp' | etc.
  displayName?: string;
  role?: 'dimension' | 'measure' | 'temporal';
  /** True when the column is a calculated field — a client-side derived
   *  column, not a real column in the underlying dataset. */
  calculated?: boolean;
}

// ============================================================================
// EXPLAIN / PROFILE — query plan types
// ============================================================================

/**
 * Node in a SQL EXPLAIN/ANALYZE plan tree.
 */
export interface PlanNode {
  operatorType: string;
  arguments?: Record<string, any>;
  identifiers?: string[];
  rows?: number | null;
  estRows?: number | null;
  children?: PlanNode[];
}

// ============================================================================
// QUERY HISTORY
// ============================================================================

export interface QueryHistoryEntry {
  id: string;
  query: string;
  executedAt: string;
  executionTimeMs: number;
  rowCount: number;
  status: 'success' | 'error';
  error?: string;
}

// ============================================================================
// WIDGET TYPES
// ============================================================================

export type WidgetType =
  | 'kpi' | 'bar' | 'line' | 'area' | 'pie' | 'scatter'
  | 'table' | 'heatmap' | 'funnel' | 'text' | 'donut'
  | 'point_map' | 'choropleth';

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  config: Record<string, any>;
  x?: number;              // grid column position (0-based)
  y?: number;              // grid row position
  w: number;
  h: number;
  datasetId?: string;           // → DashboardDataset.id
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fieldSize?: string;           // scatter dot sizing
  fieldLat?: string;            // latitude for map widgets
  fieldLng?: string;            // longitude for map widgets
  aggregation?: string;
  /**
   * Drill-down hierarchy (3.E). Ordered list of dimension columns; the
   * widget shows hierarchy[currentDrillLevel] as its X axis. When set, a
   * click on a datum drills into the next level instead of emitting a
   * cross-filter to other widgets. Empty/undefined = no drill, click
   * cross-filters as before.
   */
  hierarchy?: string[];
}

// ============================================================================
// DASHBOARD
// ============================================================================

export interface Dashboard {
  id: string;
  fileId?: string;
  projectId?: string;
  name: string;
  description: string;
  status: 'draft' | 'published' | 'archived';
  widgets: DashboardWidget[];
  datasets: DashboardDataset[];          // NEW: embedded datasets
  attachedSources: AttachedSource[];     // KEPT: for backward compat + graph/knowledge preview
  dismissedNodeIds: string[];
  layout: string;
  createdAt: string;
  updatedAt: string;
  starred: boolean;
  tags: string[];
}

// ============================================================================
// FILTERS
// ============================================================================

export interface WidgetFilter {
  field: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'contains' | 'between';
  value: any;
}

// ============================================================================
// HELPERS
// ============================================================================

/** Infer column role from data type */
export function inferRole(dataType: string): 'dimension' | 'measure' | 'temporal' {
  const t = dataType.toLowerCase();
  if (t.includes('timestamp') || t.includes('date') || t.includes('time')) return 'temporal';
  if (t.includes('int') || t.includes('float') || t.includes('real') || t.includes('numeric') ||
      t.includes('bigint') || t.includes('double') || t === 'number' || t.includes('decimal')) return 'measure';
  return 'dimension';
}

/** Generate a unique ID */
export function uid(prefix = 'ds'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Migrate legacy widgets that still carry a top-level `sourceId` (pre-hybrid
 * model) to the canonical `datasetId` binding. Reads `sourceId` defensively
 * via cast — the field no longer exists on `DashboardWidget` but may persist
 * in stored JSON for old dashboards.
 *
 * Returns null when no migration is needed so callers can short-circuit.
 */
export function migrateWidgetsToDatasets(
  widgets: DashboardWidget[],
  attachedSources: AttachedSource[],
  existingDatasets: DashboardDataset[],
): { widgets: DashboardWidget[]; datasets: DashboardDataset[]; orphanedWidgetIds: string[] } | null {
  const needsMigration = widgets.some(w => !w.datasetId && (w as any).sourceId);
  if (!needsMigration) return null;

  const datasetBySourceId = new Map<string, string>();

  for (const ds of existingDatasets) {
    if (ds.sourceId) datasetBySourceId.set(ds.sourceId, ds.id);
  }

  const additionalDatasets: DashboardDataset[] = [];
  const orphanedWidgetIds: string[] = [];

  const migratedWidgets = widgets.map(w => {
    const legacySourceId = (w as any).sourceId as string | undefined;
    if (w.datasetId || !legacySourceId) {
      const { sourceId: _drop, ...clean } = w as any;
      return clean as DashboardWidget;
    }

    let dsId = datasetBySourceId.get(legacySourceId);
    if (!dsId) {
      const src = attachedSources.find(s => s.id === legacySourceId);
      if (src) {
        const newDsId = uid('ref');
        const newDs: DashboardDataset = {
          id: newDsId,
          name: src.displayName || src.name,
          type: 'reference',
          sourceId: src.id,
          sourceType: src.type,
          attachedSource: src,
          resultSchema: src.fields.map(f => ({
            name: f.name,
            type: f.dataType,
            displayName: f.displayName,
            role: f.role,
          })),
          ontology: src.type === 'object_type' && src.meta?.ontology
            ? src.meta.ontology
            : undefined,
        };
        additionalDatasets.push(newDs);
        datasetBySourceId.set(legacySourceId, newDsId);
        dsId = newDsId;
      } else {
        orphanedWidgetIds.push(w.id);
      }
    }

    const { sourceId: _drop, ...clean } = w as any;
    return dsId ? { ...clean, datasetId: dsId } as DashboardWidget : clean as DashboardWidget;
  });

  return { widgets: migratedWidgets, datasets: [...existingDatasets, ...additionalDatasets], orphanedWidgetIds };
}
