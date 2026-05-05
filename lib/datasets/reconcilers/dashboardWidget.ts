// lib/datasets/reconcilers/dashboardWidget.ts
//
// Reconciler for dashboard_widget consumers. PR1 scope: health
// tracking only. The widget's `metadata.broken=true` Tier 1 mutation
// arrives in a follow-up alongside the dashboard issue UX.

import type {
  Reconciler,
  ReconcilerInput,
  ReconcilerResult,
} from './types';

export const reconcileDashboardWidget: Reconciler = async (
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
      dashboardId: dependency.metadata?.dashboard_id ?? null,
      widgetType: dependency.metadata?.widget_type ?? null,
      atVersion: newVersionId.slice(0, 8),
    },
  };
};
