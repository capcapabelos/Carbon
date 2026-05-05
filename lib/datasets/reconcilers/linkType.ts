// lib/datasets/reconcilers/linkType.ts
//
// Reconciler for link_type consumers.
//
// Phase 5 PR1 deliberately does NOT mutate the link_types table —
// the trigger `trg_instantiate_links_for_new_object` already fails
// open when a foreign_key_column is dropped (SQL `data->>'<col>'`
// returns NULL → no link instance created). The dangerous case is
// not data corruption but invisibility: the operator doesn't know
// the trigger has gone idle.
//
// This reconciler captures the breaking reason in
// schema_dependencies.last_break_reason so the upcoming
// notifications surface (PR2) can flag affected link_types. The
// link_type's own `status` field stays under user control.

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
