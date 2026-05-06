// lib/datasets/reconcilers/mlTrainingRun.ts
//
// Reconciler for ml_training_run consumers.
//
// ML runs are inherently snapshot-isolated — `findOrCreateSnapshot`
// pins the columns at training time, so an existing model isn't
// affected by downstream schema drift. This reconciler still
// flags the dependency so the operator knows that:
//   · re-training with the same config will fail at signature
//     resolution (lib/ml/runs/signature.ts:68);
//   · the snapshot is now decoupled from the live dataset.
//
// No Tier 1 mutation: the model + snapshot stay healthy, only the
// "bind to live dataset" advisory state needs updating.

import type {
  Reconciler,
  ReconcilerInput,
  ReconcilerResult,
} from './types';

export const reconcileMlTrainingRun: Reconciler = async (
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
      snapshotId: dependency.metadata?.snapshotId ?? null,
      target: dependency.metadata?.target ?? null,
      hint:
        'Existing run is unaffected (snapshot frozen). Re-training with the same config will fail at feature signature.',
      atVersion: newVersionId.slice(0, 8),
    },
  };
};
