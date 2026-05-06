// lib/datasets/reconcilers/defaultPlaceholder.ts
//
// Generic health-only reconciler used for consumer kinds whose
// auto-fix path hasn't shipped yet (action_type_binding, notebook_pin
// today; future kinds before their wiring lands). Records the
// breaking reason on the dependency without mutating the consumer's
// own table — the upcoming notifications surface (PR2) is enough
// signal for now.

import type {
  Reconciler,
  ReconcilerInput,
  ReconcilerResult,
} from './types';

export const reconcileDefaultPlaceholder: Reconciler = async (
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
      consumerKind: dependency.consumerKind,
      droppedColumns: impact.brokenColumns,
      typeChanges: impact.changedColumns.map((c) => ({
        column: c.name,
        from: c.from,
        to: c.to,
        sameCompatGroup: c.sameCompatGroup,
      })),
      atVersion: newVersionId.slice(0, 8),
    },
  };
};
