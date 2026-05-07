// lib/datasets/reconcilers/graphCatalog.ts
//
// Reconciler for graph_catalog consumers. PR1 scope: health
// tracking only. The catalog's `status='invalid'` Tier 1 mutation
// is deferred — graph recompilation has its own validator
// (lib/graphs/schema-validator.ts) that already detects column
// drops and marks status; we don't want two writers competing.

import type {
  Reconciler,
  ReconcilerInput,
  ReconcilerResult,
} from './types';

export const reconcileGraphCatalog: Reconciler = async (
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
      graphId: dependency.metadata?.graphId ?? null,
      hint: 'Recompile the graph from its canvas to refresh the catalog against the new schema.',
      atVersion: newVersionId.slice(0, 8),
    },
  };
};
