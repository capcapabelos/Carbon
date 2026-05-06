// lib/datasets/refreshLinkTypeDependencies.ts
//
// Re-asserts schema_dependencies for a single link_type. Runs
// after any link_type create / update / FK rebind so the dep row
// reflects the link's current shape:
//
//   · join_method = 'fk' (default) → register one dep against the
//     source object_type's primary backing dataset, with column_refs
//     = [foreign_key_column].
//   · join_method = 'backing_object' → no dep registered. The
//     backing OT's own deps cover the schema reach; tracking it
//     twice would just create stale duplicates.
//   · join_method = 'join_table' → out of scope for Phase E. We
//     unregister any previously-registered fk dep so the link
//     doesn't carry phantom health from a prior shape.
//
// Idempotent: calls registerSchemaDependency (which upserts on the
// (consumer_kind, consumer_id, dataset_id) unique key) for the
// surviving dataset and unregisterSchemaDependency for any others.

import supabaseAdmin from '@/lib/db/client';
import {
  registerSchemaDependency,
  unregisterSchemaDependency,
  listConsumerDependencies,
} from './schemaDependencies';

export async function refreshLinkTypeDependencies(
  linkTypeId: string,
  workspaceId: string,
): Promise<void> {
  const { data: lt, error } = await supabaseAdmin
    .from('link_types')
    .select(
      'id, workspace_id, source_type_id, target_type_id, foreign_key_column, cardinality, metadata',
    )
    .eq('id', linkTypeId)
    .maybeSingle();

  if (error || !lt) {
    if (error) {
      console.error(
        '[refreshLinkTypeDependencies] read failed:',
        linkTypeId,
        error.message,
      );
    }
    return;
  }

  const joinMethod =
    (lt.metadata as Record<string, unknown> | null)?.join_method ?? 'fk';
  const fkCol = lt.foreign_key_column ?? null;

  // Determine the source OT's primary dataset for fk-style links.
  // The FK column lives on a backing dataset of the source OT;
  // we anchor on object_types.dataset_id (legacy/primary). Multi-
  // dataset OTs without a primary dataset_id can't be auto-tracked
  // here — the user wires the right dataset via the existing
  // ColumnMapping flow when they assign the FK.
  let sourceDatasetId: string | null = null;
  if (lt.source_type_id) {
    const { data: ot } = await supabaseAdmin
      .from('object_types')
      .select('dataset_id')
      .eq('id', lt.source_type_id)
      .maybeSingle();
    sourceDatasetId = (ot as any)?.dataset_id ?? null;
  }

  const wantsRegistration =
    joinMethod === 'fk' && !!fkCol && !!sourceDatasetId;

  // Unregister any deps that no longer apply (link_type changed
  // join_method, lost its FK column, or repointed source). The
  // surviving registration upserts below.
  const existing = await listConsumerDependencies('link_type', linkTypeId);
  await Promise.all(
    existing
      .filter((d) =>
        wantsRegistration ? d.datasetId !== sourceDatasetId : true,
      )
      .map((d) =>
        unregisterSchemaDependency('link_type', linkTypeId, d.datasetId),
      ),
  );

  if (!wantsRegistration) return;

  await registerSchemaDependency({
    workspaceId,
    consumerKind: 'link_type',
    consumerId: linkTypeId,
    datasetId: sourceDatasetId!,
    columnRefs: [fkCol!],
    followMode: 'auto_compatible',
    metadata: {
      cardinality: lt.cardinality ?? null,
      sourceTypeId: lt.source_type_id ?? null,
      targetTypeId: lt.target_type_id ?? null,
      joinMethod,
    },
  });
}
