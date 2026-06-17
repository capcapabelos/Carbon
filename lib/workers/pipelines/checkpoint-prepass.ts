// lib/workers/pipelines/checkpoint-prepass.ts
// ═══════════════════════════════════════════════════════════════════
// Deploy step 2e — checkpoint pre-pass (P2 of the checkpoint roadmap).
//
// For each `output`-strategy checkpoint (transform / split / join) the
// build planner identified upstream of the selected outputs, re-apply it
// ONCE — in topological order, BEFORE the output loop — so every output
// that sources it reads the freshly-materialised `output_dataset_id`
// instead of the design-time-stale rows it last produced. This is the
// "materialise once, read many" win (friction F1): a node shared by N
// outputs is refreshed a single time per deploy.
//
// It is a new CALLER of the EXACT same re-apply machinery the model-
// downstream pass uses (`buildReapplyArtifacts` → applyTransformPath /
// applyJoinPath / applySplitPath, each idempotent in-place). Models are
// NOT handled here — `runModelPrePass` (2c) already materialised their
// predictions datasets, which ARE the durable checkpoint.
//
// Dedup: node ids the model-downstream pass (2d) already refreshed are
// skipped — re-applying would be redundant work (idempotent, but a full
// re-materialise). Authoring errors mirror the apply contract: logged,
// the artifact carries its own error status, the deploy CONTINUES; only
// infrastructure errors throw and fail the deploy.
//
// P2 is durable-tier only. The `disk` / `memory` transient tiers (and
// the freshness "skip if unchanged" resume) are P3/P4.
// ═══════════════════════════════════════════════════════════════════

import { randomUUID } from 'crypto';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { watermarkLowerBound } from '@/lib/pipelines/incremental';
import {
  buildReapplyArtifacts,
  loadTransformPathRows,
  type ReapplyArtifact,
} from './model-downstream-reapply';

// ── Resume gate (P3) ──────────────────────────────────────────────────
// Snapshot-correct skip: if NONE of a checkpoint's input datasets has a
// committed transaction since the checkpoint last consumed them (its
// produced dataset's source_watermark), and the last apply was clean, the
// existing rows are still correct — skip the re-materialise entirely. We
// advance the watermark + emit a zero-row APPEND for provenance so the next
// build's window starts here. Reuses the EXACT delta-window query +
// watermark machinery the materialiser uses (transformPaths.ts), read-only
// here. Works TODAY in the SNAPSHOT-only world (empty window ⇒ reuse,
// regardless of the APPEND substrate); decoupled from delta-append (F2).
//
// Restricted to single-output cuts (transform / join). Splits (two branch
// outputs) always re-apply in P3 — their per-branch resume is a follow-up.
async function tryResumeSkip(
  artifact: ReapplyArtifact,
  workspaceId: string,
  buildStart: string,
): Promise<boolean> {
  if (artifact.status !== 'success') return false;
  if (artifact.outputs.length !== 1) return false;
  const outputDatasetId = artifact.outputs[0];
  if (artifact.sources.length === 0) return false;

  return workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const wmRes = await client.query<{ source_watermark: string | null }>(
        `SELECT source_watermark FROM datasets WHERE id = $1`,
        [outputDatasetId],
      );
      // Never built incrementally → no baseline to resume from.
      if (wmRes.rows.length === 0 || wmRes.rows[0].source_watermark == null) {
        await client.query('ROLLBACK');
        return false;
      }
      const watermarkLow = watermarkLowerBound(wmRes.rows[0].source_watermark);

      // Any committed input transaction in (watermark, buildStart] ⇒ inputs
      // changed since we last consumed them ⇒ must re-materialise.
      for (const inputId of artifact.sources) {
        const cnt = await client.query<{ n: string }>(
          `SELECT count(*)::text AS n FROM dataset_transactions_all
            WHERE dataset_id = $1 AND status = 'committed'
              AND committed_at > $2::timestamptz AND committed_at <= $3::timestamptz`,
          [inputId, watermarkLow, buildStart],
        );
        if (parseInt(cnt.rows[0]?.n ?? '0', 10) > 0) {
          await client.query('ROLLBACK');
          return false;
        }
      }

      // Inputs unchanged + last apply clean ⇒ reuse the rows as-is.
      const txnId = randomUUID();
      await client.query(
        `INSERT INTO pipeline_build_transactions
           (id, dataset_id, workspace_id, type, status, committed_at)
         VALUES ($1, $2, $3, 'APPEND', 'committed', $4::timestamptz)`,
        [txnId, outputDatasetId, workspaceId, buildStart],
      );
      await client.query(
        `UPDATE datasets SET source_watermark = $1::timestamptz WHERE id = $2`,
        [buildStart, outputDatasetId],
      );
      await client.query('COMMIT');
      return true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    }
  });
}

export type CheckpointTaskState = 'running' | 'done' | 'failed';

export interface CheckpointPrePassArgs {
  pipelineId: string;
  workspaceId: string;
  appliedBy: string;
  /** `output`-strategy transform/join/split checkpoint node ids, in the
   *  topological order the build planner produced (upstream first). */
  orderedNodeIds: string[];
  /** Node ids the model-downstream pass (2d) already re-materialised. */
  alreadyReapplied: Set<string>;
  isCancelled: () => Promise<boolean>;
  /** Flip the matching `checkpoint:<nodeId>` deploy task so the panel
   *  streams the shared-cut progress. */
  onTask: (nodeId: string, state: CheckpointTaskState) => Promise<void>;
}

export async function runCheckpointPrePass(
  args: CheckpointPrePassArgs,
): Promise<{ materialised: number; resumed: number; skipped: number; authoringErrors: number }> {
  if (args.orderedNodeIds.length === 0) {
    return { materialised: 0, resumed: 0, skipped: 0, authoringErrors: 0 };
  }

  const rows = await loadTransformPathRows(args.pipelineId);
  const artifacts = buildReapplyArtifacts(rows, {
    pipelineId: args.pipelineId,
    workspaceId: args.workspaceId,
    appliedBy: args.appliedBy,
  });
  const byNode = new Map<string, ReapplyArtifact>();
  for (const a of artifacts) for (const nid of a.nodeIds) byNode.set(nid, a);

  // One window upper bound for the whole pre-pass — commits during the
  // build land in the NEXT window, never half-read here.
  const buildStart = new Date().toISOString();

  let materialised = 0;
  let resumed = 0;
  let skipped = 0;
  let authoringErrors = 0;

  for (const nodeId of args.orderedNodeIds) {
    if (await args.isCancelled()) break;

    // Already refreshed downstream of a model in 2d → nothing to do.
    if (args.alreadyReapplied.has(nodeId)) { skipped += 1; continue; }

    const artifact = byNode.get(nodeId);
    if (!artifact) {
      // No transform_paths row for this checkpoint (never applied, or a
      // stale id) — nothing to materialise. Don't fail the deploy.
      skipped += 1;
      continue;
    }

    await args.onTask(nodeId, 'running');

    // P3 resume gate: skip the re-materialise when inputs are unchanged.
    let didResume = false;
    try {
      didResume = await tryResumeSkip(artifact, args.workspaceId, buildStart);
    } catch (err) {
      await args.onTask(nodeId, 'failed');
      throw err; // infra failure in the gate → fail the deploy
    }
    if (didResume) {
      resumed += 1;
      await args.onTask(nodeId, 'done');
      continue;
    }

    let status: 'success' | 'error' | 'skipped';
    try {
      status = await artifact.reapply();
    } catch (err) {
      // Infrastructure failure → fail the deploy (matches the apply
      // contract). Surface the task as failed first.
      await args.onTask(nodeId, 'failed');
      throw err;
    }

    if (status === 'error') {
      authoringErrors += 1;
      await args.onTask(nodeId, 'failed');
      workerLogger.warn(
        { pipelineId: args.pipelineId, nodeId },
        '[PipelineDeploy] checkpoint re-apply returned an authoring error (deploy continues)',
      );
    } else {
      materialised += 1;
      await args.onTask(nodeId, 'done');
    }
  }

  workerLogger.info(
    { pipelineId: args.pipelineId, materialised, resumed, skipped, authoringErrors },
    '[PipelineDeploy] checkpoint pre-pass complete',
  );
  return { materialised, resumed, skipped, authoringErrors };
}
