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
import supabaseAdmin from '@/lib/db/client';
import { syncDatasetToObjects } from '@/app/api/model/objects/sync';
import { isOntologyAllowed } from '@/lib/types/base-types';
import { detectPrimaryKeyIndex } from '@/lib/schema/detectPrimaryKey';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { applySchemaEdits } from './dataset-output-materialiser';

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
  /** Set on re-deploys — the object_type row produced by the prior
   *  run. When present + still resolvable, the materialiser updates
   *  it in place; when null / missing, a fresh row is created. */
  producedObjectTypeId?: string | null;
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
  /** Counters returned by `syncDatasetToObjects`. Surfaced so the
   *  worker can include them in logs / future telemetry. */
  syncResult: {
    created: number;
    updated: number;
    matched: number;
    skipped: number;
    errors: string[];
  };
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

  // 1. Load the source dataset (workspace check + schema fallback +
  //    name for the dataset_name field on the type).
  const source = await loadSourceDataset(client, output.sourceDatasetId);
  if (!source) {
    throw new Error(`Output "${output.name}": source dataset not found`);
  }
  if (source.workspace_id !== workspaceId) {
    throw new Error(`Output "${output.name}": source dataset is cross-workspace`);
  }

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

  // 4. Detect the primary key. The detail view shows the same chip;
  //    if the heuristic finds nothing the user can't deploy until
  //    they reshape upstream (no PK = no identity = no objects).
  const pkIdx = detectPrimaryKeyIndex(propertySchema);
  if (pkIdx < 0) {
    throw new Error(
      `Output "${output.name}": no primary key column detected. Add or expose an \`id\` / \`<x>_id\` column on the upstream dataset.`,
    );
  }
  const pkProperty = propertySchema[pkIdx];

  // Resolve the UPSTREAM column name the dataset_rows.data JSONB
  // actually carries — `syncDatasetToObjects` reads `data[keyColumn]`,
  // so the value MUST match the raw upstream key, not the user's
  // display rename. We map back via columnNames inverse lookup.
  const upstreamPkColumn = upstreamColumnForOutputName(pkProperty.name, output, upstreamSchema)
    ?? pkProperty.name;

  // 5. Create-or-reuse the object_type row.
  let producedObjectTypeId = output.producedObjectTypeId ?? null;
  if (producedObjectTypeId) {
    const stillThere = await objectTypeExists(producedObjectTypeId, workspaceId);
    if (!stillThere) producedObjectTypeId = null;
  }

  if (!producedObjectTypeId) {
    producedObjectTypeId = await createObjectTypeRow({
      workspaceId,
      projectId: pipelineProjectId,
      deployedBy,
      name: output.name,
      sourceDatasetId: source.id,
      sourceDatasetName: source.name,
      primaryKeyColumn: upstreamPkColumn,
      titleColumn: upstreamPkColumn,
    });
  } else {
    // Re-deploy: keep the type id stable but realign its primary_key
    // / title / name to the current canvas state.
    await supabaseAdmin
      .from('object_types')
      .update({
        name: output.name,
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

  // 8. Files-tab citizenship. Only on first deploy — re-deploys keep
  //    the existing project_files row + just refresh its metadata.
  await upsertObjectTypeProjectFile({
    objectTypeId: producedObjectTypeId,
    workspaceId,
    sourceProjectId: source.project_id,
    sourceFileId: source.file_id,
    deployedBy,
    name: output.name,
  });

  // 9. Stream the dataset rows into `objects` via the production-
  //    grade sync. This is the heavy step — batched, upsert-based,
  //    handles millions of rows. Uses supabaseAdmin internally.
  const syncResult = await syncDatasetToObjects({
    objectTypeId: producedObjectTypeId,
    userId: deployedBy,
    datasetId: source.id,
    keyColumn: upstreamPkColumn,
  });
  if (syncResult.errors.length > 0) {
    throw new Error(
      `Output "${output.name}": ${syncResult.errors[0]}`,
    );
  }

  return { producedObjectTypeId, syncResult };
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

async function loadSourceDataset(
  client: PoolClient,
  sourceDatasetId: string,
): Promise<SourceDatasetRow | null> {
  const { rows } = await client.query<SourceDatasetRow>(
    `SELECT id, workspace_id, project_id, file_id, name, schema
       FROM datasets
      WHERE id = $1`,
    [sourceDatasetId],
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

async function objectTypeExists(
  objectTypeId: string,
  workspaceId: string,
): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('object_types')
    .select('id, workspace_id')
    .eq('id', objectTypeId)
    .maybeSingle<{ id: string; workspace_id: string }>();
  return !!data && data.workspace_id === workspaceId;
}

async function createObjectTypeRow(input: {
  workspaceId: string;
  projectId: string;
  deployedBy: string;
  name: string;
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
      plural_name:  pluralize(input.name),
      description:  '',
      icon:         DEFAULT_ICON,
      color:        DEFAULT_COLOR,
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
}): Promise<void> {
  // Use the OBJECT TYPE id as the project_files.source_id discriminator —
  // matches what `handleCreateObjectType` does in app/api/model/route.ts,
  // so the Files tab + Model Manager surfaces lookup converge on the
  // same join key. The lookup also lets us skip re-creating if a prior
  // deploy already inserted one.
  const { data: existing } = await supabaseAdmin
    .from('project_files')
    .select('id')
    .eq('type', 'object_type')
    .eq('source_id', input.objectTypeId)
    .maybeSingle<{ id: string }>();
  if (existing) return;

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
      metadata: {
        object_type_id: input.objectTypeId,
        objectTypeId:   input.objectTypeId,
        icon:           DEFAULT_ICON,
        color:          DEFAULT_COLOR,
        sourceService:  'pipeline_output',
      },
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
