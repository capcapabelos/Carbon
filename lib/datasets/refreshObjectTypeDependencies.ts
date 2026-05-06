// lib/datasets/refreshObjectTypeDependencies.ts
//
// Reads the canonical state of an object_type (PK column, title
// column, every property's column_name, every backing dataset) and
// re-asserts schema_dependencies for each (object_type, dataset)
// pair. The column_refs union is computed server-side rather than
// trusted from the caller, so the same helper works for create,
// property updates, dataset-binding changes, and Phase B re-binds.
//
// Idempotent — `registerSchemaDependency` upserts on the unique
// (consumer_kind, consumer_id, dataset_id) tuple, so calling this
// after every mutation is the right pattern. Best-effort: errors
// are logged, never thrown — the dependency layer is observability,
// not a correctness gate.
//
// Extracted from app/api/model/route.ts so /api/object-type-properties/
// [id]/rebind can call the same canonical refresh path.

import supabaseAdmin from '@/lib/db/client';
import { registerSchemaDependency } from './schemaDependencies';

export async function refreshObjectTypeDependencies(
  objectTypeId: string,
  workspaceId: string,
): Promise<void> {
  const [{ data: ot }, { data: props }, { data: bindings }] = await Promise.all([
    supabaseAdmin
      .from('object_types')
      .select('primary_key_column, title_column')
      .eq('id', objectTypeId)
      .maybeSingle(),
    supabaseAdmin
      .from('object_type_properties')
      .select('column_name')
      .eq('object_type_id', objectTypeId),
    supabaseAdmin
      .from('object_type_datasets')
      .select('dataset_id')
      .eq('object_type_id', objectTypeId),
  ]);

  if (!ot) return;
  const datasetIds = (bindings ?? [])
    .map((b: { dataset_id: string | null }) => b.dataset_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  if (datasetIds.length === 0) return;

  const refs = new Set<string>();
  if (ot.primary_key_column) refs.add(String(ot.primary_key_column));
  if (ot.title_column) refs.add(String(ot.title_column));
  for (const p of (props ?? []) as Array<{ column_name: string | null }>) {
    if (p.column_name) refs.add(String(p.column_name));
  }
  const columnRefs = Array.from(refs);

  await Promise.all(
    datasetIds.map((datasetId) =>
      registerSchemaDependency({
        workspaceId,
        consumerKind: 'object_type',
        consumerId: objectTypeId,
        datasetId,
        columnRefs,
        followMode: 'auto_compatible',
      }),
    ),
  );
}
