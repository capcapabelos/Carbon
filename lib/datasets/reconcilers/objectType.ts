// lib/datasets/reconcilers/objectType.ts
//
// Tier 1 reconciler for object_type consumers.
//
// When a schema change drops a column or applies a cross-compatGroup
// type change, every `object_type_properties` row mapped to that
// column gets stamped with `deprecated_at` (idempotent — only when
// previously NULL) and `deprecation_reason`. The property row stays;
// the UI renders it visibly deprecated. This preserves history and
// gives the user explicit control over remediation.
//
// What this does NOT do (deferred to manual / Tier 2):
//   · Auto-rebind a deprecated property to a different source column.
//   · Auto-update `data_type` on type changes within compatGroup —
//     handled implicitly by the runtime (objects_resolved view +
//     SDK dtype coercion); deprecation is only for cross-group.
//   · Modify the object_type itself (status flag stays 'active').

import supabaseAdmin from '@/lib/db/client';
import type {
  Reconciler,
  ReconcilerInput,
  ReconcilerResult,
} from './types';

export const reconcileObjectType: Reconciler = async (
  input: ReconcilerInput,
): Promise<ReconcilerResult> => {
  const { dependency, impact, newVersionId } = input;

  if (impact.level === 'unaffected') {
    return {
      healthStatus: 'healthy',
      autoFixed: false,
      breakReason: null,
    };
  }

  // Compute the columns that warrant deprecation: anything dropped,
  // plus type changes that crossed compatGroups (kept in compatGroup
  // = silent OK because the value still flows; the data_type label
  // just becomes stale advisory metadata).
  const droppedRefs = impact.brokenColumns.filter((c) =>
    dependency.columnRefs.includes(c),
  );
  const incompatChanges = impact.changedColumns
    .filter((c) => !c.sameCompatGroup && dependency.columnRefs.includes(c.name))
    .map((c) => c.name);
  const columnsToDeprecate = Array.from(
    new Set([...droppedRefs, ...incompatChanges]),
  );

  let autoFixed = false;
  let deprecatedCount = 0;

  if (columnsToDeprecate.length > 0) {
    const reason =
      droppedRefs.length > 0
        ? `Source column dropped at schema version ${newVersionId.slice(0, 8)}`
        : `Source column type incompatible at schema version ${newVersionId.slice(0, 8)}`;

    // Idempotent: only stamp `deprecated_at` when currently NULL so
    // a flapping schema doesn't reset the timestamp on every commit.
    // The reason is refreshed regardless so the latest cause shows.
    const { data: updatedRows } = await supabaseAdmin
      .from('object_type_properties')
      .update({
        deprecated_at: new Date().toISOString(),
        deprecation_reason: reason,
      })
      .eq('object_type_id', dependency.consumerId)
      .in('column_name', columnsToDeprecate)
      .is('deprecated_at', null)
      .select('id, column_name, data_type');

    deprecatedCount = (updatedRows ?? []).length;

    // For already-deprecated rows, refresh the reason only.
    await supabaseAdmin
      .from('object_type_properties')
      .update({ deprecation_reason: reason })
      .eq('object_type_id', dependency.consumerId)
      .in('column_name', columnsToDeprecate)
      .not('deprecated_at', 'is', null);

    autoFixed = deprecatedCount > 0;

    // Phase C — append a forensic event per newly-deprecated property
    // so the BindingTimeline UI can show "deprecated at vN because the
    // source column was dropped/retyped". Best-effort: a failed insert
    // doesn't undo the deprecation stamp itself.
    if (updatedRows && updatedRows.length > 0) {
      const incompatChangeMap = new Map(
        impact.changedColumns
          .filter((c) => !c.sameCompatGroup)
          .map((c) => [c.name, c]),
      );
      const eventRows = (updatedRows as Array<{
        id: string;
        column_name: string;
        data_type: string;
      }>).map((row) => {
        const change = incompatChangeMap.get(row.column_name);
        return {
          workspace_id: dependency.workspaceId,
          object_type_id: dependency.consumerId,
          property_id: row.id,
          dependency_id: dependency.id,
          schema_version_id: newVersionId,
          kind: 'deprecated' as const,
          by_user_id: null,
          payload: {
            columnName: row.column_name,
            dataType: row.data_type,
            reason,
            kindOfBreak: change ? 'cross-compat-retype' : 'column-dropped',
            retypedFrom: change?.from ?? null,
            retypedTo: change?.to ?? null,
          },
        };
      });
      const { error: evtErr } = await supabaseAdmin
        .from('property_resolution_events')
        .insert(eventRows);
      if (evtErr) {
        console.error(
          '[reconcileObjectType] event log insert failed:',
          evtErr.message,
        );
      }
    }
  }

  return {
    healthStatus: impact.level === 'breaking' ? 'broken' : 'degraded',
    autoFixed,
    breakReason: {
      droppedColumns: droppedRefs,
      incompatibleTypeChanges: impact.changedColumns
        .filter((c) => !c.sameCompatGroup && dependency.columnRefs.includes(c.name))
        .map((c) => ({ column: c.name, from: c.from, to: c.to })),
      compatibleTypeChanges: impact.changedColumns
        .filter((c) => c.sameCompatGroup && dependency.columnRefs.includes(c.name))
        .map((c) => ({ column: c.name, from: c.from, to: c.to })),
    },
    notes: deprecatedCount > 0
      ? `${deprecatedCount} object_type_property/ies deprecated`
      : undefined,
  };
};
