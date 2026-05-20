// lib/workers/pipelines/dataset-output-materialiser.ts
// ═══════════════════════════════════════════════════════════════════
// Materialise a `pipeline_output` node of kind='dataset'.
//
// Reads the user's edits (typeOverrides / excludedColumns / columnNames
// / addedColumns) off the canvas spec, resolves the effective upstream
// schema, computes the produced schema, creates (first deploy) or
// truncates-and-reuses (re-deploy) the produced dataset, and runs the
// INSERT-SELECT through a JSONB projection CTE.
//
// Mirrors the Phase A/B pattern from `lib/pipelines/transformPaths.ts`
// — same dataset_rows shape, same CTE strategy, same create-once /
// reuse contract so downstream consumers never see reference rot.
//
// The materialise lives inside a SAVEPOINT supplied by the caller; on
// throw, the caller rolls back the savepoint (preserving the output
// dataset row but reverting its rows) and stamps the deployed_pipelines
// row as failed.
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { SQL_CAST, JSONB_BASE_TYPES } from '@/lib/pipelines/sourceCte';

export interface DatasetOutputNodeSpec {
  outputId: string;
  name: string;
  sourceDatasetId: string;
  typeOverrides?: Record<string, string>;
  excludedColumns?: string[];
  columnNames?: Record<string, string>;
  addedColumns?: Array<{ name: string; type: string }>;
  /** Set on re-deploys — the dataset row produced by the prior run.
   *  When present + still resolvable, it's truncated and re-filled;
   *  when null / missing, a fresh row is created. */
  producedDatasetId?: string | null;
}

export interface MaterialiseDatasetOutputInput {
  client: PoolClient;
  workspaceId: string;
  /** Pipeline's project_id. Used as the produced dataset's
   *  `project_id` whenever the user explicitly assigned an output
   *  location (custom folder or project root) — the picked folder
   *  lives in the pipeline's project, so the dataset must land in
   *  the same project to be discoverable in the Files tab. */
  pipelineProjectId: string;
  deployedBy: string;
  output: DatasetOutputNodeSpec;
  /** Override for the produced dataset's project_files.parent_id.
   *    `undefined` → no override; use the source dataset's parent
   *                  folder (current default — outputs land next to
   *                  the dataset they were derived from, in the
   *                  source's project).
   *    `null`      → place outputs at the pipeline's project root.
   *    `<uuid>`    → use that folder as the parent. The caller is
   *                  expected to have already verified the folder
   *                  exists + belongs to the pipeline's project. */
  outputParentId?: string | null;
}

export interface MaterialiseDatasetOutputResult {
  producedDatasetId: string;
  outputSchema: SchemaColumn[];
  rowCount: number;
}

interface DatasetRow {
  id: string;
  workspace_id: string;
  project_id: string;
  file_id: string;
  schema: SchemaColumn[] | null;
}

interface TransformPathOwnerRow {
  output_schema: SchemaColumn[] | null;
}


// ──────────────────────────────────────────────────────────────────
// Public entry point
// ──────────────────────────────────────────────────────────────────

export async function materialiseDatasetOutput(
  input: MaterialiseDatasetOutputInput,
): Promise<MaterialiseDatasetOutputResult> {
  const { client, workspaceId, pipelineProjectId, deployedBy, output, outputParentId } = input;

  if (!output.sourceDatasetId) {
    throw new Error(`Output "${output.name}": no source dataset wired`);
  }

  // 1. Load the source dataset row (workspace check + project_id +
  //    file_id for the create path + schema as fallback).
  const sourceDataset = await loadSourceDataset(client, output.sourceDatasetId);
  if (!sourceDataset) {
    throw new Error(`Output "${output.name}": source dataset not found`);
  }
  if (sourceDataset.workspace_id !== workspaceId) {
    throw new Error(`Output "${output.name}": source dataset is cross-workspace`);
  }

  // 2. Resolve the effective upstream schema. Mirrors the rule used by
  //    /api/datasets/<id>/effective-schema: prefer transform_paths.
  //    output_schema (artifact output, set atomically with compile),
  //    fallback to datasets.schema (raw or pre-apply artifact).
  const upstreamSchema = await resolveUpstreamSchema(
    client, output.sourceDatasetId, sourceDataset.schema ?? [],
  );
  if (upstreamSchema.length === 0) {
    throw new Error(`Output "${output.name}": upstream dataset has no schema`);
  }

  // 3. Apply the user's edits → produced output schema.
  const outputSchema = applySchemaEdits(upstreamSchema, output);
  if (outputSchema.length === 0) {
    throw new Error(`Output "${output.name}": all columns excluded — nothing to materialise`);
  }

  // 4. Resolve or create the output dataset. Re-deploys reuse the same
  //    id so downstream consumers (other pipelines, dashboards) keep
  //    their references intact across builds.
  let producedDatasetId = output.producedDatasetId ?? null;
  if (producedDatasetId) {
    const stillThere = await datasetExists(client, producedDatasetId, workspaceId);
    if (!stillThere) producedDatasetId = null;
  }
  if (!producedDatasetId) {
    producedDatasetId = await createOutputDataset(
      client, workspaceId, pipelineProjectId, sourceDataset, output, outputSchema, deployedBy,
      outputParentId,
    );
  } else if (outputParentId !== undefined) {
    // Re-deploy with an explicit folder choice: align the existing
    // dataset's project_files row to the current `outputParentId`
    // AND to the pipeline's project. Without the project_id sync,
    // a row created during the legacy "default = source parent"
    // path would still carry the source's project_id, leaving the
    // file orphaned to the Files tab of the user's pipeline project.
    // `IS DISTINCT FROM` keeps both UPDATEs no-ops when nothing
    // changed (no useless updated_at bumps on every re-deploy).
    await client.query(
      `UPDATE project_files
          SET parent_id  = $1,
              project_id = $2
        WHERE id = (SELECT file_id FROM datasets WHERE id = $3)
          AND (parent_id IS DISTINCT FROM $1 OR project_id IS DISTINCT FROM $2)`,
      [outputParentId, pipelineProjectId, producedDatasetId],
    );
    // Keep the datasets row's project_id in sync too — the column is
    // denormalised from project_files for fast list queries; if they
    // drift, the dataset surfaces in one project's view but not the
    // other's.
    await client.query(
      `UPDATE datasets
          SET project_id = $1
        WHERE id = $2 AND project_id IS DISTINCT FROM $1`,
      [pipelineProjectId, producedDatasetId],
    );
  }

  // 5. Refresh schema on the dataset row + truncate previous rows.
  //    The caller's SAVEPOINT rolls these back if the INSERT fails,
  //    so the previous materialisation survives a re-deploy crash.
  await client.query(
    `UPDATE datasets SET schema = $1::jsonb, column_count = $2 WHERE id = $3`,
    [JSON.stringify(outputSchema), outputSchema.length, producedDatasetId],
  );
  await client.query(
    `DELETE FROM dataset_rows WHERE dataset_id = $1`,
    [producedDatasetId],
  );

  // 6. INSERT-SELECT via the JSONB projection. Two CTEs:
  //    __source__ unpacks upstream JSONB → typed columns; __final__
  //    selects them under their renamed identifiers (so to_jsonb()
  //    emits the renamed keys directly). Single statement → single
  //    Postgres snapshot, so concurrent writes to the upstream don't
  //    leak partial data into the output.
  const sourceProjections = upstreamSchema
    .map((c) => sourceProjection(c))
    .join(',\n    ');
  const outputProjections = buildOutputProjection(upstreamSchema, output);

  const txnId = randomUUID();
  const fullSql =
    `WITH __source__ AS (\n` +
    `  SELECT\n    ${sourceProjections}\n` +
    `  FROM dataset_rows\n` +
    `  WHERE dataset_id = $1\n` +
    `),\n` +
    `__final__ AS (\n` +
    `  SELECT\n    ${outputProjections}\n` +
    `  FROM __source__\n` +
    `)\n` +
    `INSERT INTO dataset_rows (dataset_id, transaction_id, row_index, data)\n` +
    `SELECT $2::uuid, $3::uuid,\n` +
    `       (row_number() OVER () - 1)::int,\n` +
    `       to_jsonb(__final__.*)\n` +
    `FROM __final__`;

  const insertRes = await client.query(fullSql, [
    output.sourceDatasetId,
    producedDatasetId,
    txnId,
  ]);
  const rowCount = insertRes.rowCount ?? 0;

  // Bring the dataset to the same "fresh + active" state ingest /
  // polling-sync use, so the Datasets tab freshness indicator and
  // status filters treat it equivalently to any other first-class
  // dataset. `status='active'` is the ingest writer convention;
  // `last_sync_at = now()` keeps the "N min ago" chip accurate.
  await client.query(
    `UPDATE datasets
        SET row_count    = $1,
            status       = 'active',
            sync_error   = NULL,
            last_sync_at = now()
      WHERE id = $2`,
    [rowCount, producedDatasetId],
  );

  return { producedDatasetId, outputSchema, rowCount };
}


// ──────────────────────────────────────────────────────────────────
// Schema resolution
// ──────────────────────────────────────────────────────────────────

async function loadSourceDataset(
  client: PoolClient,
  sourceDatasetId: string,
): Promise<DatasetRow | null> {
  const { rows } = await client.query<DatasetRow>(
    `SELECT id, workspace_id, project_id, file_id, schema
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
  const { rows } = await client.query<TransformPathOwnerRow>(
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


// ──────────────────────────────────────────────────────────────────
// User-edit projection
// ──────────────────────────────────────────────────────────────────

export function applySchemaEdits(
  upstream: SchemaColumn[],
  output: DatasetOutputNodeSpec,
): SchemaColumn[] {
  const excluded = new Set(output.excludedColumns ?? []);
  const renames = output.columnNames ?? {};
  const overrides = output.typeOverrides ?? {};
  const added = output.addedColumns ?? [];

  const result: SchemaColumn[] = [];
  for (const col of upstream) {
    if (excluded.has(col.name)) continue;
    const renamed = (renames[col.name] ?? '').trim();
    result.push({
      name: renamed || col.name,
      type: overrides[col.name] ?? col.type,
      nullable: col.nullable,
      isPrimaryKey: col.isPrimaryKey,
    });
  }
  for (const add of added) {
    if (!add?.name) continue;
    if (excluded.has(add.name)) continue;
    // Added columns are inherently nullable — they're projected as
    // NULL until the user wires a default / expression upstream.
    result.push({ name: add.name, type: add.type || 'String', nullable: true });
  }
  return result;
}

function buildOutputProjection(
  upstream: SchemaColumn[],
  output: DatasetOutputNodeSpec,
): string {
  const excluded = new Set(output.excludedColumns ?? []);
  const renames = output.columnNames ?? {};
  const overrides = output.typeOverrides ?? {};
  const added = output.addedColumns ?? [];

  const parts: string[] = [];
  for (const col of upstream) {
    if (excluded.has(col.name)) continue;
    const renamed = (renames[col.name] ?? '').trim();
    const outName = renamed || col.name;
    const outType = overrides[col.name] ?? col.type;
    parts.push(passthroughProjection(col.name, outName, outType));
  }
  for (const add of added) {
    if (!add?.name) continue;
    if (excluded.has(add.name)) continue;
    parts.push(nullProjection(add.name, add.type || 'String'));
  }
  return parts.join(',\n    ');
}

/** Project an upstream column into the output. The source CTE
 *  (`__source__`) already projects upstream JSONB → typed columns
 *  under their UPSTREAM names; here we just alias to the output
 *  name (rename) and optionally re-cast (type override). */
function passthroughProjection(
  upstreamName: string,
  outName: string,
  outType: string,
): string {
  const srcIdent = quoteIdent(upstreamName);
  const outIdent = quoteIdent(outName);
  if (JSONB_BASE_TYPES.has(outType)) {
    return `${srcIdent} AS ${outIdent}`;
  }
  const cast = SQL_CAST[outType];
  if (!cast) {
    // Unknown / unmodelled type — leave untouched. The downstream
    // to_jsonb() will still serialise it; we don't want to error
    // out a deploy because we can't recognise a parametric type.
    return `${srcIdent} AS ${outIdent}`;
  }
  return `${srcIdent}::${cast} AS ${outIdent}`;
}

function nullProjection(name: string, type: string): string {
  const ident = quoteIdent(name);
  if (JSONB_BASE_TYPES.has(type)) {
    return `NULL::jsonb AS ${ident}`;
  }
  const cast = SQL_CAST[type] ?? 'text';
  return `NULL::${cast} AS ${ident}`;
}

function sourceProjection(col: SchemaColumn): string {
  const ident = quoteIdent(col.name);
  const safeKey = col.name.replace(/'/g, "''");
  if (JSONB_BASE_TYPES.has(col.type)) {
    return `(data->'${safeKey}') AS ${ident}`;
  }
  const cast = SQL_CAST[col.type] ?? 'text';
  return `(data->>'${safeKey}')::${cast} AS ${ident}`;
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}


// ──────────────────────────────────────────────────────────────────
// Output dataset create / lookup
// ──────────────────────────────────────────────────────────────────

async function datasetExists(
  client: PoolClient,
  datasetId: string,
  workspaceId: string,
): Promise<boolean> {
  const { rows } = await client.query<{ workspace_id: string }>(
    `SELECT workspace_id FROM datasets WHERE id = $1`,
    [datasetId],
  );
  const row = rows[0];
  return !!row && row.workspace_id === workspaceId;
}

async function createOutputDataset(
  client: PoolClient,
  workspaceId: string,
  pipelineProjectId: string,
  source: DatasetRow,
  output: DatasetOutputNodeSpec,
  outputSchema: SchemaColumn[],
  deployedBy: string,
  outputParentId: string | null | undefined,
): Promise<string> {
  // Three-tier parent + project resolution. The `project_id` MUST
  // match the parent folder's project — otherwise the Files tab
  // (which filters by project_id + parent_id) silently hides the
  // row, even though it exists in BD and shows up in the Datasets
  // tab (which only filters by project_id).
  //   undefined → legacy default: parent = source dataset's parent,
  //               project = source's project (outputs land next to
  //               the dataset they were derived from).
  //   uuid      → user picked a folder → parent = that folder,
  //               project = pipeline's project (the folder was
  //               validated against pipeline.project_id upstream).
  //   null      → folder gone since the user picked it → parent
  //               = project root, project = pipeline's project.
  let parentId: string | null;
  let projectId: string;
  if (outputParentId === undefined) {
    const sourceFileRes = await client.query<{ parent_id: string | null }>(
      `SELECT parent_id FROM project_files WHERE id = $1`,
      [source.file_id],
    );
    parentId = sourceFileRes.rows[0]?.parent_id ?? null;
    projectId = source.project_id;
  } else {
    parentId = outputParentId;
    projectId = pipelineProjectId;
  }

  console.log('[PipelineDeploy] createOutputDataset:', {
    outputName: output.name,
    outputId: output.outputId,
    outputParentId,
    resolvedParentId: parentId,
    resolvedProjectId: projectId,
    sourceProjectId: source.project_id,
    pipelineProjectId,
  });

  const newFileRes = await client.query<{ id: string }>(
    `INSERT INTO project_files
       (project_id, workspace_id, created_by, parent_id, name, type, source_id, metadata)
     VALUES ($1, $2, $3, $4, $5, 'dataset', '', $6)
     RETURNING id`,
    [
      projectId,
      workspaceId,
      deployedBy,
      parentId,
      output.name,
      JSON.stringify({
        service: 'pipeline_output',
        pipeline_output_id: output.outputId,
        source_dataset_id: source.id,
      }),
    ],
  );
  const newFileId = newFileRes.rows[0].id;

  const newDsRes = await client.query<{ id: string }>(
    `INSERT INTO datasets
       (workspace_id, created_by, project_id, file_id, service,
        name, display_name, schema, column_count, status)
     VALUES ($1, $2, $3, $4, 'pipeline_output', $5, $5, $6, $7, 'active')
     RETURNING id`,
    [
      workspaceId,
      deployedBy,
      projectId,
      newFileId,
      output.name,
      JSON.stringify(outputSchema),
      outputSchema.length,
    ],
  );
  return newDsRes.rows[0].id;
}
