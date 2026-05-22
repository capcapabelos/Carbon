// lib/dashboards/ontology-adapter.ts
/**
 * Ontology → Dashboard Adapter  (Subtask 1)
 *
 * A pure, side-effect-free transformation layer that converts the semantic
 * graph schema (`ObjectTypeDTO` + its property descriptors) into the unified
 * `DashboardDataset` contract consumed by the dashboard visualisation engine.
 *
 * Design principles:
 *   - Zero side effects — no network calls, no state mutations, no logging.
 *   - Strict TypeScript — no `any` escapes; every edge case is typed.
 *   - Column-name fidelity — raw column names are never mangled; only
 *     `displayName` is user-facing.
 *   - Role precedence — Model-Manager–assigned semantic roles always win over
 *     the SQL-type-inferred fallback so cross-filter field matching stays exact.
 *   - Ontology snapshot — all identity tokens (icon, color, pluralName) are
 *     captured at call time so the rendering layer never has to re-fetch.
 *
 * Entry point:
 *   `adaptObjectTypeToDataset(ot, properties, datasetSchema?, options?)`
 *
 * Companion helpers (exported for testing):
 *   `inferColumnRole(dataType)`
 *   `buildOntologyMeta(ot, properties)`
 *   `buildResultSchema(datasetSchema, rolesByCol, displayByCol)`
 */

import type { ObjectTypeDTO } from '@/lib/ontology/types';
import type {
  DashboardDataset,
  DatasetColumn,
  OntologyMeta,
  OntologyProperty,
} from '@/components/workspace/tabs/dashboards/builder/types';
// Re-export the canonical role-inference function so there is a single
// authoritative implementation across the whole dashboard subsystem.
// The local alias `inferColumnRole` is kept for public API stability.
import { inferRole as inferColumnRole } from '@/components/workspace/tabs/dashboards/builder/types';
export { inferColumnRole };

// ============================================================================
// SUPPLEMENTARY INPUT TYPES
// ============================================================================
// These mirror the raw API shapes returned by:
//   GET /api/dashboards/data?source=object_type   (properties + dataset_schema)
//   lib/ontology/queries.ts → ObjectTypePropertyRow
//
// They are defined locally so this file has no hard dependency on either
// the API or the Supabase query layer, keeping it purely transformational.

/**
 * A single property descriptor from `object_type_properties`.
 * Mirrors `ObjectTypePropertyRow` from lib/ontology/queries.ts but is
 * intentionally widened (all fields optional except `columnName`) so callers
 * can pass partial enrichment data without needing to first hydrate every
 * field.
 */
export interface OntologyPropertyDescriptor {
  /** The real database column name — must match the column in the backing dataset. */
  columnName: string;
  /** Human-readable label set in Model Manager (may be absent for auto-discovered columns). */
  displayName?: string | null;
  /** PostgreSQL / BigQuery data type string, e.g. `'timestamp with time zone'`. */
  dataType?: string | null;
  /**
   * Semantic role explicitly assigned in Model Manager.
   * `null` / `undefined` → adapter falls back to `inferColumnRole(dataType)`.
   */
  role?: 'dimension' | 'measure' | 'temporal' | null;
}

/**
 * A column descriptor from the backing dataset's schema
 * (e.g. the `dataset_schema` array returned by the dashboard data API).
 *
 * Accepts both `name`/`column_name` so callers don't need to normalise.
 */
export interface DatasetSchemaColumn {
  name?: string | null;
  column_name?: string | null;
  display_name?: string | null;
  data_type?: string | null;
  /** Alias used by some endpoints (`type` instead of `data_type`). */
  type?: string | null;
}

/**
 * Options that control adapter behaviour without mutating inputs.
 */
export interface AdaptOptions {
  /**
   * Pre-computed unique ID to assign to the resulting `DashboardDataset`.
   * When absent the adapter generates one from the ObjectTypeDTO id + timestamp,
   * which is stable within a single JS turn but not across sessions — callers
   * that need persistence should supply their own ID.
   */
  datasetId?: string;
  /**
   * Override the user-facing dataset name.
   * Falls back to `ot.plural ?? ot.name`.
   */
  datasetName?: string;
}

// ============================================================================
// ROLE INFERENCE
// ============================================================================
// `inferColumnRole` is a re-export of the canonical `inferRole` from
// builder/types.ts — there is intentionally only ONE implementation.
// The alias is kept here so external consumers (tests, Subtask 2 panel)
// can import from this module without reaching into the component tree.

// ============================================================================
// ONTOLOGY META BUILDER
// ============================================================================

/**
 * Snapshot the semantic identity of an ObjectType into an `OntologyMeta` object.
 *
 * The snapshot is taken at call time so the dashboard can render tooltips,
 * axis labels, and entity badges without re-fetching server state at render.
 *
 * Null-safe throughout: every field from the DTO is `| null` and is forwarded
 * verbatim so consumers can decide how to handle absent metadata.
 */
export function buildOntologyMeta(
  ot: ObjectTypeDTO,
  properties: readonly OntologyPropertyDescriptor[],
  options?: {
    primaryKeyColumn?: string | null;
    titleColumn?: string | null;
  },
): OntologyMeta {
  const ontologyProperties: OntologyProperty[] = properties.map(
    (p): OntologyProperty => ({
      columnName: p.columnName,
      displayName: p.displayName ?? null,
      dataType: p.dataType ?? null,
      role: p.role ?? null, // preserve explicit null — caller may need to distinguish
    }),
  );

  return {
    // Visual identity tokens — consumed by WidgetChart.tsx and <ChartTooltip>
    icon:        ot.icon    ?? null,
    color:       ot.color   ?? null,
    pluralName:  ot.plural  ?? null,
    description: ot.description ?? null,

    // Structural anchors — used for `__display_<xKey>` resolution (5.B)
    primaryKeyColumn: options?.primaryKeyColumn ?? null,
    titleColumn:      options?.titleColumn      ?? null,

    // Full property list for role-aware field pickers in WidgetConfigPanel
    properties: ontologyProperties,
  };
}

// ============================================================================
// RESULT SCHEMA BUILDER
// ============================================================================

/**
 * Build the `DatasetColumn[]` array (the `resultSchema` field of a
 * `DashboardDataset`) from the backing dataset's raw schema, merging in the
 * semantic roles and display names from Model Manager properties.
 *
 * When no `datasetSchema` is provided the adapter falls back to synthesising
 * `DatasetColumn` entries directly from the `properties` descriptors.  This
 * covers the case where an ObjectType has no backing dataset yet but the
 * semantic schema is already defined.
 *
 * Role precedence (highest wins):
 *   1. Explicit Model Manager role (`properties[].role`)
 *   2. SQL-type inference from `datasetSchema[].data_type`
 *   3. Default: 'dimension'
 */
export function buildResultSchema(
  datasetSchema: readonly DatasetSchemaColumn[] | null | undefined,
  rolesByCol: ReadonlyMap<string, 'dimension' | 'measure' | 'temporal'>,
  displayByCol: ReadonlyMap<string, string>,
): DatasetColumn[] {
  if (datasetSchema && datasetSchema.length > 0) {
    return datasetSchema.map((col): DatasetColumn => {
      const colName = (col.name ?? col.column_name ?? '').trim();
      const rawType = (col.data_type ?? col.type ?? 'text').trim() || 'text';
      const displayName = displayByCol.get(colName) || col.display_name || undefined;

      // Semantic role: explicit > sql-type inference
      const role: DatasetColumn['role'] =
        rolesByCol.get(colName) ?? inferColumnRole(rawType);

      return {
        name:        colName,
        type:        rawType,
        displayName: displayName || undefined,
        role,
      };
    }).filter(col => col.name.length > 0); // drop blank-named phantom columns
  }

  // Fallback: synthesise from properties only (no backing dataset schema).
  // Iterate the UNION of rolesByCol and displayByCol so that properties
  // carrying only a displayName (but no dataType or explicit role) are still
  // emitted as 'dimension' columns — they must not be silently dropped.
  const allCols = new Set([...rolesByCol.keys(), ...displayByCol.keys()]);
  return Array.from(allCols).map((colName): DatasetColumn => ({
    name:        colName,
    type:        'text', // unknown without dataset schema
    displayName: displayByCol.get(colName) || undefined,
    role:        rolesByCol.get(colName) ?? 'dimension',
  }));
}

// ============================================================================
// PRIMARY ENTRY POINT
// ============================================================================

/**
 * Adapt an `ObjectTypeDTO` into a `DashboardDataset` with `type: 'reference'`.
 *
 * This is the canonical entry point for Subtask 1. It is pure:
 *   - Reads from `ot`, `properties`, and `datasetSchema`.
 *   - Writes to a new object — no mutation of inputs.
 *   - No async operations, no I/O, no side effects.
 *
 * @param ot           - The ObjectTypeDTO from the API.
 * @param properties   - Semantic schema descriptors from the `object_type_properties` table,
 *                       fetched separately (e.g. via `getObjectTypeWithProperties()`).
 *                       NOTE: `ObjectTypeDTO` itself carries NO `properties` field — this
 *                       array is the result of an independent enrichment query.
 *                       Pass `[]` when properties have not yet been fetched —
 *                       the adapter will still produce a valid (albeit role-less)
 *                       `DashboardDataset`.
 * @param datasetSchema - Raw column schema from the backing dataset.
 *                       `null` / `undefined` → adapter synthesises from properties.
 * @param primaryKeyColumn - PK column name for `__display_<xKey>` resolution.
 * @param titleColumn      - Title/name column name for display alias resolution.
 * @param options          - Overrides for datasetId and datasetName.
 *
 * @returns A fully-formed `DashboardDataset` ready to be pushed into
 *          `dashboard.datasets[]`.
 */
export function adaptObjectTypeToDataset(
  ot: ObjectTypeDTO,
  properties: readonly OntologyPropertyDescriptor[],
  datasetSchema?: readonly DatasetSchemaColumn[] | null,
  primaryKeyColumn?: string | null,
  titleColumn?: string | null,
  options?: AdaptOptions,
): DashboardDataset {
  // ── Step 1: Build index maps for O(1) look-ups during schema traversal ──
  const rolesByCol = new Map<string, 'dimension' | 'measure' | 'temporal'>();
  const displayByCol = new Map<string, string>();

  for (const p of properties) {
    const col = p.columnName?.trim();
    if (!col) continue; // skip malformed descriptors defensively

    // Semantic role: only index when explicitly set; inference happens later
    if (p.role) {
      rolesByCol.set(col, p.role);
    }
    // Infer + cache for columns without an explicit role (used in fallback path)
    else if (p.dataType) {
      rolesByCol.set(col, inferColumnRole(p.dataType));
    }

    // Display name: index when non-empty
    const disp = p.displayName?.trim();
    if (disp) {
      displayByCol.set(col, disp);
    }
  }

  // ── Step 2: Build the resultSchema ──
  const resultSchema = buildResultSchema(datasetSchema, rolesByCol, displayByCol);

  // ── Step 3: Snapshot the ontology meta ──
  const ontology = buildOntologyMeta(ot, properties, {
    primaryKeyColumn: primaryKeyColumn ?? null,
    titleColumn:      titleColumn      ?? null,
  });

  // ── Step 4: Determine the user-facing dataset name ──
  // Priority: caller override > plural name > singular name
  const name =
    options?.datasetName?.trim() ||
    (ot.plural?.trim() ? ot.plural : null) ||
    ot.name;

  // ── Step 5: Stable dataset ID ──
  // Callers supplying an ID get exactly that (e.g. for idempotent re-attach).
  // Absent: derive from the ObjectType id so the same type always maps to the
  // same reference dataset ID within a session.
  // Guard against a blank ot.id (malformed DTO) to prevent silent collisions.
  const id =
    options?.datasetId?.trim() ||
    (ot.id ? `ref-ot-${ot.id}` : `ref-ot-fallback-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);

  // ── Step 6: Assemble the DashboardDataset ──
  const dataset: DashboardDataset = {
    // ── Identity ──
    id,
    name,
    type: 'reference', // mandated by Subtask 1 DoD

    // ── Reference binding ──
    sourceId:   ot.id,
    sourceType: 'object_type',

    // ── Schema ──
    resultSchema,

    // ── Ontology snapshot (5.A) ──
    // Lets WidgetChart / ChartTooltip resolve display names, icons, and
    // semantic headers without re-fetching at render time.
    ontology,

    // ── Calculated fields start empty; consumers may append post-attach ──
    calculatedFields: [],

    // query* fields are intentionally absent: reference datasets are never
    // SQL-authored. Leaving them undefined keeps the discriminated union clean.
  };

  return dataset;
}

// ============================================================================
// CONVENIENCE OVERLOAD — minimal signature for callers with no schema yet
// ============================================================================

/**
 * Minimal adapter variant used when only the ObjectTypeDTO is available
 * (e.g., just after creation, before properties or a backing dataset are set).
 *
 * Produces a valid `DashboardDataset` with an empty `resultSchema`; callers
 * should refresh after the backing schema is hydrated.
 */
export function adaptObjectTypeToDraftDataset(
  ot: ObjectTypeDTO,
  options?: AdaptOptions,
): DashboardDataset {
  return adaptObjectTypeToDataset(
    ot,
    [],    // no properties yet
    null,  // no dataset schema yet
    null,  // no primary key column
    null,  // no title column
    options,
  );
}
