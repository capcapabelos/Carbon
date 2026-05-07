// lib/datasets/reconcilers/linkType.ts
//
// Reconciler for link_type consumers.
//
// Phase E wires this into RECONCILER_BY_KIND. The reconciler does
// NOT mutate the link_types table itself — the auto-link trigger
// `trg_instantiate_links_for_new_object` already fails open when a
// foreign_key_column is dropped (SQL `data->>'<col>'` returns NULL
// → no link instance created). The dangerous case is invisibility,
// not corruption: the operator doesn't know the trigger has gone
// idle. We capture the break reason on schema_dependencies (so the
// detail-view banner can render it) AND log a 'deprecated' event
// keyed by link_type_id so the unified timeline reflects it.

import supabaseAdmin from '@/lib/db/client';
import type {
  Reconciler,
  ReconcilerInput,
  ReconcilerResult,
} from './types';

export const reconcileLinkType: Reconciler = async (
  input: ReconcilerInput,
): Promise<ReconcilerResult> => {
  const { dependency, impact, newVersionId } = input;

  if (impact.level === 'unaffected') {
    return { healthStatus: 'healthy', autoFixed: false, breakReason: null };
  }

  const droppedRefs = impact.brokenColumns.filter((c) =>
    dependency.columnRefs.includes(c),
  );
  const incompatChanges = impact.changedColumns.filter(
    (c) => !c.sameCompatGroup && dependency.columnRefs.includes(c.name),
  );

  // Phase E forensic log — append a deprecation event keyed by
  // link_type_id (consumer_id IS the link_type id for this kind).
  // Best-effort: swallow errors so a failed insert doesn't undo
  // the dependency-level health update upstream.
  if (droppedRefs.length > 0 || incompatChanges.length > 0) {
    const reasonText =
      droppedRefs.length > 0
        ? `Source FK column dropped at schema version ${newVersionId.slice(0, 8)}`
        : `Source FK column type incompatible at schema version ${newVersionId.slice(0, 8)}`;

    const { error: evtErr } = await supabaseAdmin
      .from('property_resolution_events')
      .insert({
        workspace_id: dependency.workspaceId,
        // The events table's object_type_id is the workspace anchor;
        // for link events we record the link's source OT — same FK
        // already kept in the dep's metadata. We re-resolve here from
        // the dependency's metadata to avoid an extra round-trip.
        object_type_id:
          (dependency.metadata?.sourceTypeId as string | undefined) ??
          // Fall back to consumer_id (link_type_id) so the row still
          // satisfies NOT NULL — workspace_id covers tenancy. This
          // path is only taken on legacy deps without backfilled
          // metadata; the field gets corrected on next refresh.
          dependency.consumerId,
        link_type_id: dependency.consumerId,
        property_id: null,
        dependency_id: dependency.id,
        schema_version_id: newVersionId,
        kind: 'deprecated',
        by_user_id: null,
        payload: {
          consumer: 'link_type',
          reason: reasonText,
          droppedColumns: droppedRefs,
          incompatibleTypeChanges: incompatChanges.map((c) => ({
            column: c.name,
            from: c.from,
            to: c.to,
          })),
        },
      });
    if (evtErr) {
      console.error(
        '[reconcileLinkType] event log insert failed:',
        evtErr.message,
      );
    }
  }

  return {
    healthStatus: impact.level === 'breaking' ? 'broken' : 'degraded',
    autoFixed: false,
    breakReason: {
      droppedColumns: impact.brokenColumns,
      typeChanges: impact.changedColumns.map((c) => ({
        column: c.name,
        from: c.from,
        to: c.to,
        sameCompatGroup: c.sameCompatGroup,
      })),
      hint:
        'Verify link_type.foreign_key_column still resolves; the auto-link trigger silently no-ops on missing FK values.',
      atVersion: newVersionId.slice(0, 8),
    },
  };
};
