// components/workspace/tabs/dashboards/builder/types.ts
/**
 * Dashboard Builder — Shared type definitions
 *
 * Central type file for the hybrid data model:
 *   - DashboardDataset: a named dataset within a dashboard (query-based or reference-based)
 *   - Widget types, filter types, etc.
 *   - PlanNode for EXPLAIN/PROFILE query plans
 *   - QueryHistoryEntry for query history tracking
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

  // ── Query-based datasets ──
  queryLanguage?: 'sql' | 'cypher';      // which editor mode
  query?: string;                        // the SQL or Cypher text
  queryStatus?: 'idle' | 'running' | 'success' | 'error';
  queryError?: string;

  // ── Query parameters (user-defined $param values) ──
  queryParams?: Record<string, string>;

  // ── Reference-based datasets (attached sources) ──
  sourceId?: string;                     // platform source UUID
  sourceType?: 'dataset' | 'object_type' | 'objects' | 'link_type' | 'knowledge' | 'twin_graph';
  attachedSource?: AttachedSource;       // full source metadata

  // ── Result schema (populated after first run or from source schema) ──
  resultSchema: DatasetColumn[];
  resultRowCount?: number;
  lastExecutedAt?: string;

  // ── Cached preview rows (stored in dashboard metadata for instant load) ──
  cachedPreviewRows?: Record<string, any>[];
}

export interface DatasetColumn {
  name: string;
  type: string;                          // 'text' | 'bigint' | 'numeric' | 'boolean' | 'timestamp' | etc.
  displayName?: string;
  role?: 'dimension' | 'measure' | 'temporal';
}

// ============================================================================
// EXPLAIN / PROFILE — query plan types
// ============================================================================

/**
 * Node in an EXPLAIN/PROFILE plan tree.
 * Works for both SQL (EXPLAIN ANALYZE) and Cypher (EXPLAIN/PROFILE).
 */
export interface PlanNode {
  operatorType: string;                  // e.g. 'NodeByLabelScan', 'Seq Scan', 'Filter'
  arguments?: Record<string, any>;       // operator-specific args
  identifiers?: string[];                // variables in scope
  dbHits?: number | null;                // Neo4j: db hits (PROFILE only)
  rows?: number | null;                  // actual rows processed (PROFILE only)
  estRows?: number | null;               // estimated rows (EXPLAIN)
  children?: PlanNode[];                 // child operators
}

// ============================================================================
// QUERY HISTORY
// ============================================================================

export interface QueryHistoryEntry {
  id: string;
  query: string;
  language: 'sql' | 'cypher';
  executedAt: string;                    // ISO timestamp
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
  datasetId?: string;           // → DashboardDataset.id (NEW: replaces sourceId)
  sourceId?: string;            // DEPRECATED: kept for backward compat migration
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fieldSize?: string;           // scatter dot sizing
  fieldTooltip?: string;        // extra tooltip field
  fieldLat?: string;            // latitude for map widgets
  fieldLng?: string;            // longitude for map widgets
  aggregation?: string;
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

export interface GlobalFilter {
  id: string;
  datasetId: string;            // which dataset this filter targets
  field: string;
  label: string;
  type: 'single_select' | 'multi_select' | 'date_range' | 'number_range';
  value: any;
  options?: string[];           // for select filters: available values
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

/** Migrate old sourceId-based widgets to datasetId */
export function migrateWidgetsToDatasets(
  widgets: DashboardWidget[],
  attachedSources: AttachedSource[],
  existingDatasets: DashboardDataset[],
): { widgets: DashboardWidget[]; datasets: DashboardDataset[] } {
  const datasets = [...existingDatasets];
  const datasetBySourceId = new Map<string, string>();

  // Index existing datasets by sourceId
  for (const ds of datasets) {
    if (ds.sourceId) datasetBySourceId.set(ds.sourceId, ds.id);
  }

  // For each widget with sourceId but no datasetId, create a reference dataset
  const migratedWidgets = widgets.map(w => {
    if (w.datasetId || !w.sourceId) return w;

    let dsId = datasetBySourceId.get(w.sourceId);
    if (!dsId) {
      const src = attachedSources.find(s => s.id === w.sourceId);
      if (src) {
        const newDs: DashboardDataset = {
          id: uid('ref'),
          name: src.displayName || src.name,
          type: 'reference',
          sourceId: src.id,
          sourceType: src.type as any,
          attachedSource: src,
          resultSchema: src.fields.map(f => ({
            name: f.name,
            type: f.dataType,
            displayName: f.displayName,
            role: f.role,
          })),
        };
        datasets.push(newDs);
        datasetBySourceId.set(w.sourceId, newDs.id);
        dsId = newDs.id;
      }
    }

    return dsId ? { ...w, datasetId: dsId } : w;
  });

  return { widgets: migratedWidgets, datasets };
}
