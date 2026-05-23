// lib/workers/pipelines/object-type-output-materialiser.ts
// ═══════════════════════════════════════════════════════════════════
// Materialise a pipeline_output node of kind='object_type'.
//
// Translates the user's canvas-side configuration (sourceDatasetId +
// typeOverrides / excludedColumns / columnNames / addedColumns) into:
//
//   1. An `object_types` row     — the class definition (name, plural,
//      icon, color, primary_key_column, title_column, status='active').
//   2. `object_type_properties` rows — the formal schema (one per
//      ontology-allowed property, with role='primary'/'title' on the
//      PK and title columns).
//   3. An `object_type_datasets` link row — declares the dataset
//      that backs this type (used by the Model Manager for the
//      Datasources tab + by `refreshObjectTypeDependencies`).
//   4. A `project_files` row of type='object_type' — so the type
//      shows up in the Files tab tree alongside datasets.
//   5. Object instances via `syncDatasetToObjects` — the existing
//      production-grade sync that streams dataset_rows in keyset-
//      paginated batches and upserts into `objects` with the
//      (workspace, type, pk) unique guard. Re-deploys hit the
//      ON CONFLICT path → updates instead of duplicating.
//
// Why we reuse `syncDatasetToObjects` instead of writing a parallel
// INSERT path: it's already wired for million-row datasets, handles
// merge semantics for shared PKs across multiple source datasets, and
// is the same code path the Model Manager's "create object type"
// uses. Two writers, one sync — no drift.
//
// Filters columns whose effective type has `ontologyAllowed === false`
// (Object / Array / Binary / Vector / Geo* / TimeSeries). These are
// silently dropped from the property schema — the canvas detail view
// already warns the user about them so the materialiser doesn't need
// to surface a second-order error.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import { performance } from 'node:perf_hooks';
import supabaseAdmin from '@/lib/db/client';
import { isOntologyAllowed } from '@/lib/types/base-types';
import { detectPrimaryKeyIndex } from '@/lib/schema/detectPrimaryKey';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { workerLogger } from '@/lib/logger';
import { resolveWriteMode, type WriteMode } from '@/lib/pipelines/writeMode';
import { applySchemaEdits } from './dataset-output-materialiser';
import { resolveObjectTypeStrategy } from './object-type-write-strategies';
import type { WriteResult } from './object-type-write-strategies/types';
import {
  validateObjectTypePkColumn,
  validatePkColumnUnchanged,
} from './object-type-write-strategies/pk-validation';
import { assertWorkspaceMatch } from './workspace-guards';

const DEFAULT_ICON  = 'cube';
const DEFAULT_COLOR = '#E07B39'; // Matches the amber the canvas output node uses.

export interface ObjectTypeOutputNodeSpec {
  outputId: string;
  name: string;
  sourceDatasetId: string;
  typeOverrides?: Record<string, string>;
  excludedColumns?: string[];
  columnNames?: Record<string, string>;
  addedColumns?: Array<{ name: string; type: string }>;
  /** User-customised display fields (picked via the IconColorPicker
   *  + name inputs in the detail view). Persisted on the canvas
   *  spec and threaded through to the `object_types` row so the
   *  Model Manager / Files tab / Ontology surfaces all show the
   *  same identity. Each falls back to a kind-family default when
   *  the user hasn't overridden it. */
  iconName?: string | null;
  iconColor?: string | null;
  pluralName?: string | null;
  /** Set on re-deploys — the object_type row produced by the prior
   *  run. When present + still resolvable, the materialiser updates
   *  it in place; when null / missing, a fresh row is created. */
  producedObjectTypeId?: string | null;
  /** Which object-type write strategy commits the rows. See
   *  `lib/pipelines/writeMode.ts`. Unset / unknown values resolve
   *  to `'default'` via `resolveWriteMode(raw, 'object_type')`. */
  writeMode?: import('@/lib/pipelines/writeMode').WriteMode;
  /** User-picked primary-key column(s) from the Configure write
   *  mode popover. Single-element array by UI constraint (`max: 1`
   *  on the picker); when empty, the materialiser falls back to
   *  the heuristic (`detectPrimaryKeyIndex`). */
  writeModePrimaryKeys?: string[];
}

export interface MaterialiseObjectTypeOutputInput {
  client: PoolClient;
  workspaceId: string;
  pipelineProjectId: string;
  deployedBy: string;
  output: ObjectTypeOutputNodeSpec;
}

export interface MaterialiseObjectTypeOutputResult {
  producedObjectTypeId: string;
  /** Row counts from the strategy run. Same shape as the dataset
   *  family's `WriteResult`:
   *    rowsWritten   — new objects created
   *    rowsPreserved — existing objects merged (snapshot_replace) /
   *                    0 (append_new, since we left them alone)
   *    rowsSkipped   — PK collisions (append_new) + null-PK rows */
  writeResult: WriteResult;
  /** Mode that actually ran. May differ from `output.writeMode` when
   *  `resolveWriteMode` downgraded a legacy / kind-incompatible value
   *  to `default`. Worth surfacing so the log line and any future
   *  SSE event use the same source of truth. */
  effectiveWriteMode: WriteMode;
}

interface SourceDatasetRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  name: string;
  schema: SchemaColumn[] | null;
}


// ──────────────────────────────────────────────────────────────────
// Public entry point
// ──────────────────────────────────────────────────────────────────

export async function materialiseObjectTypeOutput(
  input: MaterialiseObjectTypeOutputInput,
): Promise<MaterialiseObjectTypeOutputResult> {
  const { client, workspaceId, pipelineProjectId, deployedBy, output } = input;

  if (!output.sourceDatasetId) {
    throw new Error(`Output "${output.name}": no source dataset wired`);
  }

  // 1. Load the source dataset. The loader filters by `workspace_id`
  //    at SELECT time (defense-in-depth layer 1 — cross-workspace
  //    source ids surface as `null` without ever leaving the DB).
  //    `assertWorkspaceMatch` below is the redundant belt — fires
  //    loudly if the SELECT filter is ever removed by mistake.
  const source = await loadSourceDataset(client, output.sourceDatasetId, workspaceId);
  if (!source) {
    throw new Error(
      `Output "${output.name}": source dataset not found (or not in this workspace)`,
    );
  }
  assertWorkspaceMatch(
    source.workspace_id,
    workspaceId,
    'source dataset',
    output.name,
  );

  // 2. Resolve effective upstream schema. Same rule as the dataset
  //    materialiser: prefer transform_paths.output_schema, fallback
  //    to datasets.schema.
  const upstreamSchema = await resolveUpstreamSchema(
    client, output.sourceDatasetId, source.schema ?? [],
  );
  if (upstreamSchema.length === 0) {
    throw new Error(`Output "${output.name}": upstream dataset has no schema`);
  }

  // 3. Apply the user's edits (renames, type overrides, exclusions,
  //    added columns) → produced property schema, then filter to
  //    ontology-allowed types only.
  const editedSchema = applySchemaEdits(upstreamSchema, output);
  const propertySchema = editedSchema.filter((c) => isOntologyAllowed(c.type));
  if (propertySchema.length === 0) {
    throw new Error(
      `Output "${output.name}": no ontology-compatible properties — every column was excluded or its type isn't supported by the ontology.`,
    );
  }

  // 4. Resolve write mode + primary key. The user's pick from the
  //    Configure write mode popover overrides the auto-detection
  //    heuristic; when no override is set, we fall through to the
  //    legacy `detectPrimaryKeyIndex` behaviour. Validation throws
  //    `WriteModeConfigError` (caught by the deploy task wrapper)
  //    so missing PK columns surface with a "fix the popover"
  //    message instead of an opaque SQL failure later.
  const effectiveWriteMode = resolveWriteMode(output.writeMode, 'object_type');
  const userPickedPks = output.writeModePrimaryKeys ?? [];

  let pkProperty: SchemaColumn;
  const userPickedPk = validateObjectTypePkColumn(
    userPickedPks, propertySchema, output.name,
  );
  if (userPickedPk) {
    pkProperty = userPickedPk;
  } else {
    const heuristicIdx = detectPrimaryKeyIndex(propertySchema);
    if (heuristicIdx < 0) {
      throw new Error(
        `Output "${output.name}": no primary key column detected. Pick one in the Configure write mode popover, or expose an \`id\` / \`<x>_id\` column on the upstream dataset.`,
      );
    }
    pkProperty = propertySchema[heuristicIdx];
  }
  // Stable PK position in the projected schema. Used downstream when
  // building `object_type_properties` rows so the right property
  // carries `role: 'primary'`. Computed AFTER `pkProperty` is settled
  // (whether it came from the user's pick or the heuristic) so both
  // branches converge on a single source of truth.
  const pkIdx = propertySchema.indexOf(pkProperty);

  // Resolve the UPSTREAM column name the dataset_rows.data JSONB
  // actually carries — `syncDatasetToObjects` reads `data[keyColumn]`,
  // so the value MUST match the raw upstream key, not the user's
  // display rename. We map back via columnNames inverse lookup.
  const upstreamPkColumn = upstreamColumnForOutputName(pkProperty.name, output, upstreamSchema)
    ?? pkProperty.name;

  // Resolve user-customised display fields with fall-back to the
  // family defaults. Every later write to `object_types` (+ project
  // _files) reads from these so a single source of truth governs
  // the Model Manager's view of the type.
  const effectiveIcon       = output.iconName  ?? DEFAULT_ICON;
  const effectiveColor      = output.iconColor ?? DEFAULT_COLOR;
  const effectivePluralName = (output.pluralName && output.pluralName.trim())
    ? output.pluralName.trim()
    : pluralize(output.name);

  // 5. Create-or-reuse the object_type row.
  let producedObjectTypeId = output.producedObjectTypeId ?? null;
  if (producedObjectTypeId) {
    const stillThere = await objectTypeExists(producedObjectTypeId, workspaceId);
    if (!stillThere) producedObjectTypeId = null;
  }

  // 5a. Append_new re-deploys: block when the PK column changed since
  //     the previous deploy. The stored `object_types.primary_key_column`
  //     is the source of truth for which upstream field historical
  //     objects' `primary_key` strings were extracted from; switching
  //     it now would orphan those objects from the new identity space
  //     and silently break the "append only new PKs" guarantee. We
  //     fail fast with a `WriteModeConfigError` that the deploy panel
  //     can route to the "go re-pick the PK or switch to snapshot
  //     replace" UI affordance. First deploys (producedObjectTypeId
  //     still null) and snapshot_replace re-deploys skip this entirely.
  if (producedObjectTypeId && effectiveWriteMode === 'append_new') {
    const previousPkColumn = await fetchPrimaryKeyColumn(producedObjectTypeId);
    validatePkColumnUnchanged(upstreamPkColumn, previousPkColumn, output.name);
  }

  if (!producedObjectTypeId) {
    producedObjectTypeId = await createObjectTypeRow({
      workspaceId,
      projectId: pipelineProjectId,
      deployedBy,
      name: output.name,
      pluralName: effectivePluralName,
      icon: effectiveIcon,
      color: effectiveColor,
      sourceDatasetId: source.id,
      sourceDatasetName: source.name,
      primaryKeyColumn: upstreamPkColumn,
      titleColumn: upstreamPkColumn,
    });
  } else {
    // Re-deploy: keep the type id stable but realign every user-
    // editable display field to the current canvas state. Without
    // syncing icon / color / plural the Model Manager would freeze
    // at whatever the first deploy stamped.
    await supabaseAdmin
      .from('object_types')
      .update({
        name: output.name,
        plural_name: effectivePluralName,
        icon: effectiveIcon,
        color: effectiveColor,
        primary_key_column: upstreamPkColumn,
        title_column: upstreamPkColumn,
        dataset_id: source.id,
        dataset_name: source.name,
      })
      .eq('id', producedObjectTypeId);
  }

  // 6. Materialise the property definitions. Full replace each
  //    deploy — the canvas is the source of truth for the schema,
  //    so we don't try to merge with whatever happened to exist.
  await supabaseAdmin
    .from('object_type_properties')
    .delete()
    .eq('object_type_id', producedObjectTypeId);

  const propertyRows = propertySchema.map((c, idx) => {
    const upstreamName = upstreamColumnForOutputName(c.name, output, upstreamSchema) ?? c.name;
    const isPk = idx === pkIdx;
    return {
      object_type_id: producedObjectTypeId,
      column_name: upstreamName,
      display_name: c.name,
      data_type: c.type,
      raw_type: null,
      role: isPk ? 'primary' : null,
      enabled: true,
      searchable: isPk,
      sort_order: idx,
      source: 'dataset',
      source_dataset_id: source.id,
    };
  });
  if (propertyRows.length > 0) {
    const { error: propErr } = await supabaseAdmin
      .from('object_type_properties')
      .insert(propertyRows);
    if (propErr) {
      throw new Error(
        `Output "${output.name}": failed to write property definitions — ${propErr.message}`,
      );
    }
  }

  // 7. Upsert the object_type ↔ dataset link. `onConflict` keeps
  //    re-deploys idempotent. Without this row the Datasources tab
  //    of the Model Manager wouldn't list the backing dataset and
  //    refreshObjectTypeDependencies wouldn't pick it up.
  const { error: otdErr } = await supabaseAdmin
    .from('object_type_datasets')
    .upsert({
      object_type_id: producedObjectTypeId,
      dataset_id: source.id,
      role: 'primary',
      key_column: upstreamPkColumn,
      dataset_name: source.name,
      source_service: 'pipeline_output',
      priority: 0,
    }, { onConflict: 'object_type_id,dataset_id' });
  if (otdErr) {
    throw new Error(
      `Output "${output.name}": failed to link backing dataset — ${otdErr.message}`,
    );
  }

  // 8. Files-tab citizenship. Idempotent — first deploy inserts the
  //    project_files row; re-deploys realign its name / metadata so
  //    icon + colour changes (and renames) show up in the Files tab.
  await upsertObjectTypeProjectFile({
    objectTypeId: producedObjectTypeId,
    workspaceId,
    sourceProjectId: source.project_id,
    sourceFileId: source.file_id,
    deployedBy,
    name: output.name,
    icon: effectiveIcon,
    color: effectiveColor,
  });

  // 9. Stream the dataset rows into `objects` via the resolved
  //    write strategy. The strategy wraps `syncDatasetToObjects`
  //    with its mode flag (`upsert` for snapshot_replace/default,
  //    `insert_only` for append_new) so the heavy keyset-paginated
  //    sync stays single-sourced — only the post-Step-C update path
  //    differs between modes. Wrapped in a perf timer so the deploy
  //    panel + worker logs get a structured `[object-type-write-
  //    strategy] applied` line per output.
  const strategy = resolveObjectTypeStrategy(effectiveWriteMode);
  const t0 = performance.now();
  const writeResult = await strategy.apply({
    objectTypeId: producedObjectTypeId,
    workspaceId,
    userId: deployedBy,
    datasetId: source.id,
    keyColumn: upstreamPkColumn,
    outputName: output.name,
  });
  const durationMs = Math.round(performance.now() - t0);
  workerLogger.info(
    {
      outputId: output.outputId,
      outputName: output.name,
      writeMode: effectiveWriteMode,
      pkColumn: upstreamPkColumn,
      rowsWritten: writeResult.rowsWritten,
      rowsSkipped: writeResult.rowsSkipped,
      rowsPreserved: writeResult.rowsPreserved,
      durationMs,
    },
    '[object-type-write-strategy] applied',
  );

  return { producedObjectTypeId, writeResult, effectiveWriteMode };
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

/** Load the source dataset only if it belongs to the deploy's
 *  workspace. The `AND workspace_id = $2` filter is the first layer
 *  of defense-in-depth — a cross-workspace source id never leaves
 *  the DB. The caller still calls `assertWorkspaceMatch` as the
 *  belt-and-suspenders check. */
async function loadSourceDataset(
  client: PoolClient,
  sourceDatasetId: string,
  workspaceId: string,
): Promise<SourceDatasetRow | null> {
  const { rows } = await client.query<SourceDatasetRow>(
    `SELECT id, workspace_id, project_id, file_id, name, schema
       FROM datasets
      WHERE id = $1 AND workspace_id = $2`,
    [sourceDatasetId, workspaceId],
  );
  return rows[0] ?? null;
}

async function resolveUpstreamSchema(
  client: PoolClient,
  sourceDatasetId: string,
  fallback: SchemaColumn[],
): Promise<SchemaColumn[]> {
  const { rows } = await client.query<{ output_schema: SchemaColumn[] | null }>(
    `SELECT output_schema
       FROM transform_paths
      WHERE output_dataset_id = $1
      LIMIT 1`,
    [sourceDatasetId],
  );
  const owner = rows[0];
  if (owner?.output_schema && owner.output_schema.length > 0) {
    return owner.output_schema;
  }
  return fallback;
}

/** Does this object_type exist AND belong to the given workspace?
 *  Workspace filter is at the query level — cross-workspace
 *  `objectTypeId` lookups surface as `false`, never as a row in
 *  worker memory. Used by the re-deploy idempotency check to decide
 *  whether to reuse the previously-produced object_type or create
 *  a fresh one. */
async function objectTypeExists(
  objectTypeId: string,
  workspaceId: string,
): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('object_types')
    .select('id')
    .eq('id', objectTypeId)
    .eq('workspace_id', workspaceId)
    .maybeSingle<{ id: string }>();
  return !!data;
}

/** Fetch the currently-stored `primary_key_column` for an existing
 *  object_type row. Returns `null` when the row is missing or the
 *  field is unset — callers treat that as "no previous PK to compare
 *  against" (first deploy semantics). Used by `append_new`
 *  re-deploys to detect a PK-column swap before the materialiser's
 *  UPDATE step would overwrite the old value. */
async function fetchPrimaryKeyColumn(objectTypeId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('object_types')
    .select('primary_key_column')
    .eq('id', objectTypeId)
    .maybeSingle<{ primary_key_column: string | null }>();
  return data?.primary_key_column ?? null;
}

async function createObjectTypeRow(input: {
  workspaceId: string;
  projectId: string;
  deployedBy: string;
  name: string;
  pluralName: string;
  icon: string;
  color: string;
  sourceDatasetId: string;
  sourceDatasetName: string;
  primaryKeyColumn: string;
  titleColumn: string;
}): Promise<string> {
  const { data, error } = await supabaseAdmin
    .from('object_types')
    .insert({
      workspace_id: input.workspaceId,
      created_by:   input.deployedBy,
      project_id:   input.projectId,
      name:         input.name,
      plural_name:  input.pluralName,
      description:  '',
      icon:         input.icon,
      color:        input.color,
      source_id:    null,
      source_service: 'pipeline_output',
      dataset_id:   input.sourceDatasetId,
      dataset_name: input.sourceDatasetName,
      primary_key_column: input.primaryKeyColumn,
      title_column:       input.titleColumn,
      status: 'active',
    })
    .select('id')
    .single<{ id: string }>();

  if (error || !data) {
    throw new Error(`Failed to create object type: ${error?.message ?? 'unknown'}`);
  }
  return data.id;
}

async function upsertObjectTypeProjectFile(input: {
  objectTypeId: string;
  workspaceId: string;
  sourceProjectId: string;
  sourceFileId: string;
  deployedBy: string;
  name: string;
  icon: string;
  color: string;
}): Promise<void> {
  // Use the OBJECT TYPE id as the project_files.source_id discriminator —
  // matches what `handleCreateObjectType` does in app/api/model/route.ts,
  // so the Files tab + Model Manager surfaces lookup converge on the
  // same join key.
  const { data: existing } = await supabaseAdmin
    .from('project_files')
    .select('id')
    .eq('type', 'object_type')
    .eq('source_id', input.objectTypeId)
    .maybeSingle<{ id: string }>();

  const metadata = {
    object_type_id: input.objectTypeId,
    objectTypeId:   input.objectTypeId,
    icon:           input.icon,
    color:          input.color,
    sourceService:  'pipeline_output',
  };

  if (existing) {
    // Re-deploy: update name + metadata so the Files tab tile +
    // header chip reflect the user's latest icon / color / rename.
    await supabaseAdmin
      .from('project_files')
      .update({ name: input.name, metadata })
      .eq('id', existing.id);
    return;
  }

  // First deploy — drop next to the source dataset's parent folder,
  // matching the dataset-output convention (no folder picker in this
  // flow, by design).
  const { data: parent } = await supabaseAdmin
    .from('project_files')
    .select('parent_id')
    .eq('id', input.sourceFileId)
    .maybeSingle<{ parent_id: string | null }>();
  const parentId = parent?.parent_id ?? null;

  await supabaseAdmin
    .from('project_files')
    .insert({
      workspace_id: input.workspaceId,
      created_by:   input.deployedBy,
      project_id:   input.sourceProjectId,
      parent_id:    parentId,
      name:         input.name,
      type:         'object_type',
      url:          '',
      source_id:    input.objectTypeId,
      metadata,
    });
}

/** Reverse the user's columnNames map (UPSTREAM → DISPLAY) to find
 *  the upstream column name a given display-name property maps from.
 *  Returns null when no rename exists OR when the property is an
 *  added column (which has no upstream backing — value will be NULL
 *  in synced objects until the user wires an expression). */
function upstreamColumnForOutputName(
  displayName: string,
  output: ObjectTypeOutputNodeSpec,
  upstream: SchemaColumn[],
): string | null {
  const renames = output.columnNames ?? {};
  for (const [upstreamName, renamed] of Object.entries(renames)) {
    if ((renamed ?? '').trim() === displayName) return upstreamName;
  }
  // No rename → the display name IS the upstream name (if it exists
  // in upstream). Added columns don't match any upstream and return
  // null.
  const direct = upstream.find((c) => c.name === displayName);
  return direct ? direct.name : null;
}

function pluralize(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'Objects';
  if (trimmed.endsWith('s') || trimmed.endsWith('S')) return trimmed;
  return `${trimmed}s`;
}
