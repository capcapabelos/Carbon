// lib/datasets/delete-dataset.ts
// ═══════════════════════════════════════════════════════════════════
// Shared dataset cascade-delete used by:
//   • `DELETE /api/datasets` — explicit user delete from the Files tab.
//   • `DELETE /api/pipelines/[id]` — pipeline removal that cascades
//     produced datasets (so the canvas doesn't leave orphans).
//   • Canvas-side `cleanupProducedArtifact` calls this via the
//     `/api/datasets` endpoint when a single pipeline_output node is
//     removed (see lib/pipelines/cleanup-produced-artifact.ts).
//
// Order matters — children before parents, project_file last so that
// CASCADE constraints don't yank a row out from under another delete.
// ═══════════════════════════════════════════════════════════════════
//
//   1. Archive `objects` rows that listed this dataset in
//      `source_dataset_ids` (preserves history rather than deleting
//      user data the dataset just *contributed* to).
//   2. Remove `object_type_datasets` link rows.
//   3. Clear `object_types.dataset_id` references (so the OT survives
//      with its rows but stops claiming a backing dataset).
//   5. Delete `dataset_transactions`.
//   6. Delete the `datasets` row itself.
//   7. Delete the satellite `project_files` row (auditable shape).
//
// Returns the count of archived linked objects so callers can surface
// it (the Files-tab toast says "12 linked objects archived" today).
// ═══════════════════════════════════════════════════════════════════

import type { SupabaseClient } from '@supabase/supabase-js';

export interface DeleteDatasetResult {
  archivedObjects: number;
}

/** Deletes a dataset + all its row / transaction / link satellites and
 *  the backing `project_files` row. Throws if the dataset can't be
 *  found under the active RLS context. Pass the same client the
 *  caller uses for the rest of its request (supabaseRLS in routes,
 *  the admin pool in workers) so the workspace check rides on the
 *  same auth context. */
export async function deleteDatasetCascade(
  client: SupabaseClient,
  datasetId: string,
): Promise<DeleteDatasetResult> {
  const { data: dataset, error: dsErr } = await client
    .from('datasets')
    .select('id, file_id')
    .eq('id', datasetId)
    .single();

  if (dsErr || !dataset) {
    throw new DatasetNotFoundError(datasetId);
  }

  // 1. Archive linked objects (preserve history; never destroy)
  const { data: linkedObjects } = await client
    .from('objects')
    .select('id')
    .contains('source_dataset_ids', [datasetId]);

  if (linkedObjects && linkedObjects.length > 0) {
    await client
      .from('objects')
      .update({ status: 'archived' })
      .in('id', linkedObjects.map(o => o.id));
  }

  // 2. Remove object_type ↔ dataset link rows
  await client
    .from('object_type_datasets')
    .delete()
    .eq('dataset_id', datasetId);

  // 3. Clear dataset_id on object_types that still point here
  await client
    .from('object_types')
    .update({ dataset_id: null, dataset_name: null })
    .eq('dataset_id', datasetId);

  // 4. D·1 · El borrado de filas del plano legacy se fue con el plano. El DROP de la
  //    tabla Iceberg del dataset es de la otra spec (§7) — hasta entonces, borrar un
  //    dataset deja su tabla huérfana en el catálogo.

  // 5. Delete transactions
  await client.from('dataset_transactions').delete().eq('dataset_id', datasetId);

  // 6. Delete dataset
  await client.from('datasets').delete().eq('id', datasetId);

  // 7. Delete project_file last (the file_id row owns the audit trail)
  if (dataset.file_id) {
    await client.from('project_files').delete().eq('id', dataset.file_id);
  }

  return { archivedObjects: linkedObjects?.length ?? 0 };
}

export class DatasetNotFoundError extends Error {
  readonly datasetId: string;
  constructor(datasetId: string) {
    super(`Dataset not found: ${datasetId}`);
    this.name = 'DatasetNotFoundError';
    this.datasetId = datasetId;
  }
}
