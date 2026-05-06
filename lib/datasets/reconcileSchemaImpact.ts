// lib/datasets/reconcileSchemaImpact.ts
//
// Phase 5 orchestrator. Called from recordSchemaVersion right after
// a new dataset_schema_versions row is committed (replaces the
// Phase 3e console-log). Walks every consumer that depends on the
// dataset, computes per-consumer impact, dispatches the consumer-
// kind-specific reconciler (Tier 1 auto-fix for object_types in
// PR1; the others tracked for now), and persists the verdict on
// schema_dependencies (health_status + last_break_reason +
// last_health_check_at).
//
// The summary returned drives a single rolled-up log line in the
// caller, parallel to Phase 3e's existing severity-tagged warning.
//
// This function is best-effort by design: a failed reconciliation
// for one consumer does not abort the others, and a top-level
// failure does not roll back the schema_version commit. The
// invariant we protect is "the workspace eventually converges to
// honest health state" — not "every commit has perfect bookkeeping".

import supabaseAdmin from '@/lib/db/client';
import { computeSchemaImpact, type SchemaImpact } from './computeSchemaImpact';
import {
  listDatasetDependencies,
  type ConsumerKind,
  type DependencyRow,
} from './schemaDependencies';
import type { SchemaColumn } from './schemaDiff';
import type { Reconciler } from './reconcilers/types';
import { reconcileObjectType } from './reconcilers/objectType';
import { reconcileDashboardWidget } from './reconcilers/dashboardWidget';
import { reconcileGraphCatalog } from './reconcilers/graphCatalog';
import { reconcileMlTrainingRun } from './reconcilers/mlTrainingRun';
import { reconcileLinkType } from './reconcilers/linkType';
import { reconcileDefaultPlaceholder } from './reconcilers/defaultPlaceholder';

// Phase E wired link_type into the dispatcher. Source dataset's FK
// column gets tracked in schema_dependencies.column_refs; the
// reconciler flips health + logs an event when the column drops or
// retypes. The link_type detail view consumes that health to show
// the resolution banner.
const RECONCILER_BY_KIND: Record<ConsumerKind, Reconciler> = {
  object_type: reconcileObjectType,
  dashboard_widget: reconcileDashboardWidget,
  graph_catalog: reconcileGraphCatalog,
  ml_training_run: reconcileMlTrainingRun,
  link_type: reconcileLinkType,
  // No-op-on-consumer placeholders until their wiring phases land.
  // Health is still tracked correctly; only the Tier 1 mutation is
  // deferred per consumer kind.
  action_type_binding: reconcileDefaultPlaceholder,
  notebook_pin: reconcileDefaultPlaceholder,
};

export interface ReconcileSummary {
  datasetId: string;
  newVersionId: string;
  evaluated: number;
  healthy: number;
  degraded: number;
  broken: number;
  autoFixed: number;
  errors: number;
}

export async function reconcileSchemaImpact(
  datasetId: string,
  newVersionId: string,
): Promise<ReconcileSummary> {
  const summary: ReconcileSummary = {
    datasetId,
    newVersionId,
    evaluated: 0,
    healthy: 0,
    degraded: 0,
    broken: 0,
    autoFixed: 0,
    errors: 0,
  };

  // Pull every dep on this dataset along with the column shapes of
  // {newVersion, each dep's last_acknowledged or pinned} in a small
  // number of round-trips.
  const dependencies = await listDatasetDependencies(datasetId);
  if (dependencies.length === 0) {
    return summary;
  }

  const versionIds = new Set<string>([newVersionId]);
  for (const dep of dependencies) {
    if (dep.lastAcknowledgedVersionId) versionIds.add(dep.lastAcknowledgedVersionId);
    if (dep.pinnedVersionId) versionIds.add(dep.pinnedVersionId);
  }
  const versionMap = await fetchVersionColumns(Array.from(versionIds));

  const newCols = versionMap.get(newVersionId) ?? null;
  const checkedAt = new Date().toISOString();

  for (const dep of dependencies) {
    summary.evaluated++;
    try {
      // The "from" version: explicit acknowledgment if any, else
      // pinned. If neither exists (rare race), comparison falls back
      // to empty — `computeSchemaImpact` treats absence as "consumer
      // never bound" and reports unaffected.
      const fromVersionId =
        dep.lastAcknowledgedVersionId ?? dep.pinnedVersionId;
      const fromCols = fromVersionId
        ? versionMap.get(fromVersionId) ?? null
        : null;

      const impact = computeSchemaImpact(fromCols, newCols, dep.columnRefs);
      const reconciler = RECONCILER_BY_KIND[dep.consumerKind];
      const result = await reconciler({
        dependency: dep,
        impact,
        newVersionId,
      });

      await supabaseAdmin
        .from('schema_dependencies')
        .update({
          health_status: result.healthStatus,
          last_break_reason: result.breakReason,
          last_health_check_at: checkedAt,
        })
        .eq('id', dep.id);

      if (result.healthStatus === 'healthy') summary.healthy++;
      else if (result.healthStatus === 'degraded') summary.degraded++;
      else summary.broken++;
      if (result.autoFixed) summary.autoFixed++;

      if (result.notes) {
        console.info(
          `[reconcile] ${dep.consumerKind}/${dep.consumerId} → ${result.healthStatus}` +
            (result.autoFixed ? ' (auto-fixed)' : '') +
            `: ${result.notes}`,
        );
      }
    } catch (err) {
      summary.errors++;
      console.error(
        `[reconcile] ${dep.consumerKind}/${dep.consumerId} failed:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  return summary;
}

async function fetchVersionColumns(
  versionIds: string[],
): Promise<Map<string, SchemaColumn[]>> {
  const out = new Map<string, SchemaColumn[]>();
  if (versionIds.length === 0) return out;

  const { data, error } = await supabaseAdmin
    .from('dataset_schema_versions')
    .select('id, columns')
    .in('id', versionIds);

  if (error) {
    console.error('[reconcile] fetchVersionColumns failed:', error.message);
    return out;
  }
  for (const row of data ?? []) {
    out.set(
      String(row.id),
      Array.isArray(row.columns) ? (row.columns as SchemaColumn[]) : [],
    );
  }
  return out;
}

export function summarizeReconcile(s: ReconcileSummary): string {
  if (s.evaluated === 0) return '';
  return (
    `[reconcile] dataset ${s.datasetId} v${s.newVersionId.slice(0, 8)}: ` +
    `${s.broken} broken, ${s.degraded} degraded, ${s.healthy} healthy ` +
    `(${s.autoFixed} auto-fixed${s.errors > 0 ? `, ${s.errors} errors` : ''})`
  );
}
