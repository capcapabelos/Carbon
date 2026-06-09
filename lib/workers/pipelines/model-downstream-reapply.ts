// lib/workers/pipelines/model-downstream-reapply.ts
// ═══════════════════════════════════════════════════════════════════
// Deploy step 2.5 — re-materialise the transform / split / join
// artifacts that sit DOWNSTREAM of a model node, after the model
// pre-pass has filled the models' predictions datasets and BEFORE the
// output loop reads the leaf outputs.
//
// Why this exists: the deploy worker is NOT a general DAG executor.
// transform_paths / joins / splits materialise their output_dataset at
// APPLY time (design-time HTTP routes) and the deploy just reads those
// pre-materialised leaves. That works for dataset→transform→output
// (the transform's output reflects the dataset rows it last saw). It
// does NOT work for model→transform→output: at design-time the model's
// predictions dataset was empty (rows only arrive on deploy), so the
// transform's last-applied output is empty too. Unless we re-apply the
// transform AFTER the model pre-pass fills the predictions dataset, the
// downstream output materialises empty.
//
// This re-applies, in topological order (a producer before its
// consumers), every artifact transitively downstream of a model's
// output — reusing the exact same applyTransformPath / applyJoinPath /
// applySplitPath the design-time routes use (each opens its own tx via
// the runtime pool, so it reads the just-committed model rows). Each
// reuses its existing output_dataset_id, so downstream edges stay valid.
//
// Scope (v1): the common shapes — model→transform/split/join→…→output
// and model→model (the pre-pass orders models topologically). A model
// fed by a transform that is itself fed by a model (a model interleaved
// BETWEEN transforms downstream of another model) would need a single
// unified DAG pass over models+artifacts; that interleaving is left for
// a later phase. Authoring errors (a downstream artifact that no longer
// compiles against the model's actual output schema) surface as that
// artifact's own error status — they don't fail the deploy, matching the
// design-time apply contract; only infrastructure errors propagate.
// ═══════════════════════════════════════════════════════════════════

import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import {
  applyTransformPath,
  applyJoinPath,
  applySplitPath,
} from '@/lib/pipelines/transformPaths';
import type { WidgetState } from '@/lib/pipelines/transformSpecs';
import type { JoinSpec } from '@/lib/pipelines/joinSpec';
import type { SplitSpec } from '@/lib/pipelines/splitSpec';

interface TpRow {
  id: string;
  source_dataset_id: string | null;
  source_dataset_right: string | null;
  output_dataset_id: string | null;
  output_branch: string | null;
  widget_snapshot: unknown;
}

type ReapplyStatus = 'success' | 'error' | 'skipped';

interface Artifact {
  key: string;
  sources: string[];
  outputs: string[];
  /** 'success' materialised; 'error' = authoring failure (compile/schema
   *  drift) persisted on the row, deploy continues; 'skipped' = nothing to
   *  re-run. Infra failures throw and propagate (fail the deploy). */
  reapply: () => Promise<ReapplyStatus>;
}

export interface ReapplyArgs {
  pipelineId: string;
  workspaceId: string;
  appliedBy: string;
  /** Predictions datasets the model pre-pass just materialised — the
   *  roots of the downstream subgraph to refresh. */
  modelOutputIds: string[];
  isCancelled: () => Promise<boolean>;
}

export async function runModelDownstreamReapply(args: ReapplyArgs): Promise<{ reapplied: number }> {
  if (args.modelOutputIds.length === 0) return { reapplied: 0 };

  const rows = await workerDb.withClient(async (client) => {
    const r = await client.query<TpRow>(
      `SELECT id, source_dataset_id, source_dataset_right,
              output_dataset_id, output_branch, widget_snapshot
         FROM transform_paths WHERE pipeline_id = $1`,
      [args.pipelineId],
    );
    return r.rows;
  });
  if (rows.length === 0) return { reapplied: 0 };

  const artifacts = buildArtifacts(rows, args);
  const scoped = scopeDownstreamOfModels(artifacts, args.modelOutputIds);
  if (scoped.length === 0) return { reapplied: 0 };

  const order = topoOrder(scoped);

  let reapplied = 0;
  let authoringErrors = 0;
  for (const a of order) {
    if (await args.isCancelled()) break;
    const status = await a.reapply();
    if (status === 'error') {
      // Authoring failure (e.g. the artifact no longer compiles against the
      // model's actual output schema). Persisted on the artifact row → the
      // canvas shows its error; the deploy continues (matching the apply
      // contract). Log so the incompleteness is visible to operators.
      authoringErrors += 1;
      workerLogger.warn(
        { pipelineId: args.pipelineId, artifact: a.key },
        '[PipelineDeploy] downstream artifact re-apply returned an authoring error (skipped, deploy continues)',
      );
    } else if (status === 'success') {
      reapplied += 1;
    }
  }
  workerLogger.info(
    { pipelineId: args.pipelineId, reapplied, authoringErrors, candidates: scoped.length },
    '[PipelineDeploy] model-downstream re-apply complete',
  );
  return { reapplied };
}

/** Build the artifact graph from transform_paths rows. Split pairs
 *  (two rows sharing source_dataset_id, output_branch set) collapse to
 *  one artifact — applySplitPath re-materialises both branches. */
function buildArtifacts(rows: TpRow[], args: ReapplyArgs): Artifact[] {
  const artifacts: Artifact[] = [];
  const splitGroups = new Map<string, TpRow[]>();

  for (const row of rows) {
    if (row.output_branch) {
      const key = row.source_dataset_id ?? '';
      const g = splitGroups.get(key) ?? [];
      g.push(row);
      splitGroups.set(key, g);
      continue;
    }
    if (row.source_dataset_right) {
      artifacts.push({
        key: `tp:${row.id}`,
        sources: [row.source_dataset_id, row.source_dataset_right].filter((s): s is string => !!s),
        outputs: row.output_dataset_id ? [row.output_dataset_id] : [],
        reapply: async () => {
          const r = await applyJoinPath({
            workspaceId: args.workspaceId,
            appliedBy: args.appliedBy,
            transformPathId: row.id,
            spec: row.widget_snapshot as JoinSpec,
          });
          return r.status;
        },
      });
      continue;
    }
    artifacts.push({
      key: `tp:${row.id}`,
      sources: row.source_dataset_id ? [row.source_dataset_id] : [],
      outputs: row.output_dataset_id ? [row.output_dataset_id] : [],
      reapply: async () => {
        const widgets = Array.isArray(row.widget_snapshot) ? (row.widget_snapshot as WidgetState[]) : [];
        if (widgets.length === 0) return 'skipped'; // no compiled stack → nothing to refresh
        const r = await applyTransformPath({
          workspaceId: args.workspaceId,
          appliedBy: args.appliedBy,
          transformPathId: row.id,
          widgets,
        });
        return r.status;
      },
    });
  }

  for (const [sourceId, pair] of splitGroups) {
    const outputs = pair.map((p) => p.output_dataset_id).filter((o): o is string => !!o);
    const spec = pair[0]?.widget_snapshot as SplitSpec;
    artifacts.push({
      key: `split:${sourceId}`,
      sources: sourceId ? [sourceId] : [],
      outputs,
      reapply: async () => {
        const r = await applySplitPath({
          workspaceId: args.workspaceId,
          appliedBy: args.appliedBy,
          pipelineId: args.pipelineId,
          sourceDatasetId: sourceId,
          spec,
        });
        return r.status;
      },
    });
  }

  return artifacts;
}

/** Fixpoint reachability: an artifact is in scope if any source is a
 *  model output, or the output of another in-scope artifact. Generic +
 *  exported so the pure graph logic is unit-testable without the live
 *  apply closures. */
export function scopeDownstreamOfModels<T extends { key: string; sources: string[]; outputs: string[] }>(
  artifacts: T[],
  modelOutputIds: string[],
): T[] {
  const fresh = new Set(modelOutputIds);
  const inScope = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const a of artifacts) {
      if (inScope.has(a.key)) continue;
      if (a.sources.some((s) => fresh.has(s))) {
        inScope.add(a.key);
        for (const o of a.outputs) {
          if (!fresh.has(o)) { fresh.add(o); changed = true; }
        }
        changed = true;
      }
    }
  }
  return artifacts.filter((a) => inScope.has(a.key));
}

/** Order so every in-scope producer comes before its consumers. Sources
 *  that aren't produced by another in-scope artifact (model outputs,
 *  plain datasets) are already materialised, so they don't gate. A
 *  residual cycle (shouldn't occur in a DAG canvas) appends in row
 *  order as a best effort. */
export function topoOrder<T extends { key: string; sources: string[]; outputs: string[] }>(scoped: T[]): T[] {
  const owner = new Map<string, string>();
  for (const a of scoped) for (const o of a.outputs) owner.set(o, a.key);

  const done = new Set<string>();
  const order: T[] = [];
  let progress = true;
  while (order.length < scoped.length && progress) {
    progress = false;
    for (const a of scoped) {
      if (done.has(a.key)) continue;
      const blocked = a.sources.some((s) => {
        const o = owner.get(s);
        return !!o && o !== a.key && !done.has(o);
      });
      if (!blocked) {
        order.push(a);
        done.add(a.key);
        progress = true;
      }
    }
  }
  const cyclic = scoped.filter((a) => !done.has(a.key));
  if (cyclic.length > 0) {
    workerLogger.warn(
      { cyclic: cyclic.map((a) => a.key) },
      '[PipelineDeploy] cyclic artifacts in re-apply scope — appending without topo order',
    );
    order.push(...cyclic);
  }
  return order;
}
