// lib/workers/pipelines/checkpoint-ephemeral.ts
// ═══════════════════════════════════════════════════════════════════
// Checkpoint transient tier — P4b / P-e (closes the checkpoint roadmap's
// disk/memory tier and the intermediate-dataset paradigm's P-e).
//
// The `output` strategy reuses the artifact's DURABLE structural
// output_dataset_id (permanent, browsable). The `disk` / `memory`
// strategies promise a TRANSIENT result the build reads from a frozen
// snapshot and then discards. Since the structural dataset is reused at
// design-time (and serves the bottom-panel preview), it can't BE that
// transient — so for each transient checkpoint we clone the freshly
// re-applied structural rows into a SEPARATE `kind='checkpoint'` dataset:
//
//   • file_id = NULL              → no project_files satellite, so it is
//                                   invisible to every browse surface by
//                                   construction (orthogonal to the P-c
//                                   read filters, which it also satisfies
//                                   via service='transform_path').
//   • kind = 'checkpoint'         → the transient tier the P4a reaper
//                                   (reap_orphan_checkpoint_datasets, 24h
//                                   cron) targets — the long-term net.
//   • checkpoint_owner_pipeline_id / checkpoint_deployment_id
//                                 → provenance: prompt-reap superseded
//                                   deploys + (F6) distrust a snapshot from
//                                   a non-success deploy.
//
// The build then reads the FROZEN snapshot (downstream redirect) so its
// outputs are isolated from any concurrent design-time Apply mutating the
// structural dataset mid-deploy — a real Foundry build-isolation property,
// and the substrate P5 (delta resume) will read from.
//
// Reap lifecycle (post-build, see reapDeployCheckpoints): `memory` is
// always discarded (build-scoped, fastest); `disk` is retained for resume
// and pruned when a later deploy supersedes it; a FAILED build discards
// everything it wrote (a failed snapshot is worthless).
//
// Scope: single-output cuts (transform / join). Splits (two branch
// outputs) keep the durable structural path — their per-branch transient
// tier is a follow-up, mirroring the P3 resume gate's same restriction.
// ═══════════════════════════════════════════════════════════════════

import { randomUUID } from 'crypto';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import type { ReadMode } from '@/lib/pipelines/readMode';
import type { CheckpointStrategy } from '@/lib/pipelines/checkpointStrategy';
import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { createDatasetArtifact } from './dataset-output-materialiser';
import { mergeUpstreamProvenance } from '@/lib/compute/junction';
import { inheritedTier, tierOrNull, type DatasetTier } from '@/lib/datasets/tier';
import {
  buildReapplyArtifacts,
  loadTransformPathRows,
  type ReapplyArtifact,
} from './model-downstream-reapply';

export interface TransientCheckpoint {
  nodeId: string;
  /** 'disk' | 'memory' — `output` never reaches here. */
  strategy: CheckpointStrategy;
}

export interface EphemeralCheckpoint {
  nodeId: string;
  structuralId: string;
  ephemeralId: string;
  strategy: CheckpointStrategy;
}

/** structuralDatasetId → ephemeral (frozen snapshot) datasetId. */
export type CheckpointRedirect = Map<string, string>;

export interface MaterialiseEphemeralArgs {
  pipelineId: string;
  workspaceId: string;
  deploymentId: string;
  appliedBy: string;
  transient: TransientCheckpoint[];
}

export interface MaterialiseEphemeralResult {
  redirect: CheckpointRedirect;
  created: EphemeralCheckpoint[];
}

function errMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ── Pure helpers (unit-tested) ─────────────────────────────────────────

/** Route a SNAPSHOT-mode output's source read to the frozen ephemeral
 *  snapshot when its direct source is a transient checkpoint. Incremental
 *  outputs are NEVER redirected — their delta window keys on the source's
 *  own committed transactions, which the snapshot copy doesn't carry, so
 *  they keep reading the durable structural dataset (correct). */
export function redirectedSource(
  sourceDatasetId: string,
  redirect: CheckpointRedirect,
  readMode: ReadMode,
): string {
  if (readMode !== 'snapshot') return sourceDatasetId;
  return redirect.get(sourceDatasetId) ?? sourceDatasetId;
}

/** Partition created ephemerals by retention policy: `memory` is discarded
 *  immediately post-build; `disk` is retained for resume. */
export function partitionByRetention(
  created: EphemeralCheckpoint[],
): { memory: string[]; disk: string[] } {
  const memory: string[] = [];
  const disk: string[] = [];
  for (const e of created) {
    if (e.strategy === 'memory') memory.push(e.ephemeralId);
    else disk.push(e.ephemeralId);
  }
  return { memory, disk };
}

// ── Writer ─────────────────────────────────────────────────────────────

/** Clone each transient checkpoint's freshly re-applied structural rows
 *  into a satellite-less `kind='checkpoint'` snapshot. Best-effort per
 *  checkpoint: a clone failure logs + falls back to the durable structural
 *  read (correct, just not isolated) — it NEVER fails the deploy. */
export async function materialiseEphemeralCheckpoints(
  args: MaterialiseEphemeralArgs,
): Promise<MaterialiseEphemeralResult> {
  const redirect: CheckpointRedirect = new Map();
  const created: EphemeralCheckpoint[] = [];
  if (args.transient.length === 0) return { redirect, created };

  const rows = await loadTransformPathRows(args.pipelineId);
  const artifacts = buildReapplyArtifacts(rows, {
    pipelineId: args.pipelineId,
    workspaceId: args.workspaceId,
    appliedBy: args.appliedBy,
  });
  const byNode = new Map<string, ReapplyArtifact>();
  for (const a of artifacts) for (const nid of a.nodeIds) byNode.set(nid, a);

  for (const t of args.transient) {
    const artifact = byNode.get(t.nodeId);
    // Single-output cuts only — splits keep the durable structural path.
    if (!artifact || artifact.outputs.length !== 1) continue;
    const structuralId = artifact.outputs[0];

    try {
      const ephemeralId = await workerDb.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          // `column_count` ya no se lee: el chokepoint lo deriva de `schema.length`,
          // que es el conteo del esquema que este clon COPIA de verdad. Si el padre
          // tenía las dos cosas desalineadas, esto lo corrige en vez de heredarlo.
          const meta = await client.query<{
            project_id: string; name: string; schema: unknown; tier: DatasetTier | null;
          }>(
            `SELECT project_id, name, schema, tier FROM datasets WHERE id = $1`,
            [structuralId],
          );
          if (meta.rows.length === 0) { await client.query('ROLLBACK'); return null; }
          const m = meta.rows[0];
          const newId = randomUUID();

          // I·2a.2 — por la PUERTA, y estrenando el nacimiento SIN satélite. Un
          // checkpoint es una derivación del structural: hereda su tier y apunta a
          // su procedencia, que es justo lo que la copia manual tiraba pese a leer
          // la fila del padre en la consulta de arriba.
          const provenance = await mergeUpstreamProvenance([{ datasetId: structuralId }]);
          await createDatasetArtifact(client, {
            id: newId,
            workspaceId: args.workspaceId,
            projectId: m.project_id,
            createdBy: args.appliedBy,
            parentId: null,
            name: `${m.name} · checkpoint`,
            service: 'transform_path',
            satellite: false,
            metadata: {
              service: 'transform_path',
              checkpoint: true,
              source_dataset_id: structuralId,
              ...(provenance ? { provenance } : {}),
            },
            schema: (Array.isArray(m.schema) ? m.schema : []) as SchemaColumn[],
            tier: inheritedTier([tierOrNull(m.tier)]),
          });

          // Las tres columnas propias del checkpoint NO entran en la firma del
          // chokepoint: una puerta que acepta campos de un solo llamante deja de
          // ser una puerta y se convierte en un cajón. Van en un UPDATE dentro de
          // la MISMA transacción, así que la fila nunca se ve sin ellas.
          await client.query(
            `UPDATE datasets
                SET kind = 'checkpoint',
                    checkpoint_owner_pipeline_id = $2,
                    checkpoint_deployment_id = $3
              WHERE id = $1`,
            [newId, args.pipelineId, args.deploymentId],
          );

          // ⛔ D·1 · Aquí se copiaban las filas del dataset estructural al checkpoint
          // (`INSERT … SELECT` dentro del plano legacy). Era una copia física barata
          // PORQUE ambos lados vivían en la misma tabla de Postgres; sobre Iceberg el
          // equivalente no es copiar bytes, es una branch/clone de tabla — y eso es de
          // la spec del plano Iceberg (§7 de legacy-plane-removal.md).
          await client.query('ROLLBACK');
          throw new Error(
            '[checkpoint] el snapshot de checkpoint está cerrado: copiaba filas dentro ' +
              'del plano de datos de Postgres, que está retirado. El equivalente nativo ' +
              'es una branch de tabla Iceberg (docs/architecture/legacy-plane-removal.md §7).',
          );

          await client.query('COMMIT');
          return newId;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => { /* best-effort */ });
          throw err;
        }
      });

      if (!ephemeralId) continue;
      redirect.set(structuralId, ephemeralId);
      created.push({ nodeId: t.nodeId, structuralId, ephemeralId, strategy: t.strategy });
    } catch (err) {
      workerLogger.warn(
        { pipelineId: args.pipelineId, nodeId: t.nodeId, structuralId, error: errMessage(err) },
        '[PipelineDeploy] ephemeral checkpoint clone failed; falling back to structural read',
      );
    }
  }

  workerLogger.info(
    { pipelineId: args.pipelineId, created: created.length },
    '[PipelineDeploy] ephemeral checkpoints materialised',
  );
  return { redirect, created };
}

// ── Reap ───────────────────────────────────────────────────────────────

/** Delete the given transient checkpoint datasets (rows first, then the
 *  dataset rows themselves — build transactions cascade). Guarded on
 *  kind='checkpoint' so a structural id can never be reaped by mistake. */
async function deleteCheckpointDatasets(datasetIds: string[]): Promise<number> {
  if (datasetIds.length === 0) return 0;
  return workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      // D·1 · sin filas legacy que borrar; el `datasets` de abajo sigue siendo el reap.
      const gone = await client.query(
        `DELETE FROM datasets WHERE id = ANY($1::uuid[]) AND kind = 'checkpoint' RETURNING 1`,
        [datasetIds],
      );
      await client.query('COMMIT');
      return gone.rowCount ?? 0;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    }
  });
}

/** Prompt reap (success path): drop this pipeline's transient checkpoint
 *  scratch from EARLIER deployments — only the latest deploy's disk
 *  snapshot is worth keeping for resume. The 24h cron is the long-term
 *  safety net for whatever this prompt sweep misses. */
async function reapSupersededCheckpoints(
  pipelineId: string,
  keepDeploymentId: string,
): Promise<number> {
  return workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const targets = await client.query<{ id: string }>(
        `SELECT id FROM datasets
          WHERE kind = 'checkpoint'
            AND checkpoint_owner_pipeline_id = $1
            AND checkpoint_deployment_id IS DISTINCT FROM $2`,
        [pipelineId, keepDeploymentId],
      );
      const ids = targets.rows.map((r) => r.id);
      if (ids.length === 0) { await client.query('COMMIT'); return 0; }
      // D·1 · sin filas legacy que borrar.
      await client.query(`DELETE FROM datasets WHERE id = ANY($1::uuid[]) AND kind = 'checkpoint'`, [ids]);
      await client.query('COMMIT');
      return ids.length;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    }
  });
}

/** Post-build reap. `memory` scratch is always discarded (build-scoped);
 *  on success this deploy's `disk` scratch is retained for resume and the
 *  superseded deploys pruned; on failure all of THIS deploy's scratch is
 *  discarded. Never throws — the cron reaper is the guarantee, this is the
 *  prompt optimisation. */
export async function reapDeployCheckpoints(args: {
  pipelineId: string;
  deploymentId: string;
  created: EphemeralCheckpoint[];
  status: 'success' | 'failed';
}): Promise<void> {
  const { memory, disk } = partitionByRetention(args.created);
  try {
    if (args.status === 'failed') {
      await deleteCheckpointDatasets([...memory, ...disk]);
    } else {
      await deleteCheckpointDatasets(memory);
      await reapSupersededCheckpoints(args.pipelineId, args.deploymentId);
    }
  } catch (err) {
    workerLogger.warn(
      { pipelineId: args.pipelineId, deploymentId: args.deploymentId, error: errMessage(err) },
      '[PipelineDeploy] checkpoint reap failed (24h cron safety-net will retry)',
    );
  }
}
