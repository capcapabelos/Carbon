// lib/workers/pipelines/model-prepass.ts
// ═══════════════════════════════════════════════════════════════════
// Model pre-pass for the deploy worker. Runs BEFORE the output loop so
// a downstream pipeline_output sourcing a model's predictions dataset
// finds it already materialised.
//
// Isolated from deploy-worker.ts so the worker's control flow stays a
// minimal import + one call. For each CONNECTED model node it resolves
// the upstream dataset (model-node-resolve, with a transform_paths-backed
// artifact lookup), materialises predictions (model-node-materialiser)
// in a per-node transaction, then stamps producedDatasetId/status back
// onto the spec via SELECT…FOR UPDATE (same race-safe pattern the output
// patches use). A disconnected model node is skipped (not deployable);
// any materialise failure propagates so the deploy is marked failed.
// ═══════════════════════════════════════════════════════════════════

import type { SupabaseClient } from '@supabase/supabase-js';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { resolveModelUpstreamDatasetId, type SpecEdgeLite, type SpecNodeLite } from './model-node-resolve';
import { materialiseModelOutput, type ModelNodeSpec } from './model-node-materialiser';
import type { ConditionValue } from '@/lib/pipelines/conditionValue';

export interface PrePassSpec {
  nodes?: SpecNodeLite[];
  edges?: SpecEdgeLite[];
}

interface ModelPatch {
  nodeId: string;
  producedDatasetId: string;
  deployedAt: string;
}

const PER_MODEL_TIMEOUT_MS = parseInt(
  process.env.PIPELINE_MODEL_DEPLOY_TIMEOUT_MS || '300000',
  10,
);

function extractConnectedModelNodes(spec: PrePassSpec): ModelNodeSpec[] {
  const nodes = spec.nodes ?? [];
  const edges = spec.edges ?? [];
  const out: ModelNodeSpec[] = [];
  for (const n of nodes) {
    if (n.type !== 'model') continue;
    if (!edges.some((e) => e.target === n.id)) continue; // disconnected → not deployable
    const d = (n.data ?? {}) as Record<string, unknown>;
    const modelId = d.modelId as string | undefined;
    const modelName = d.modelName as string | undefined;
    if (!modelId || !modelName) continue;
    out.push({
      nodeId: n.id,
      modelId,
      modelName,
      alias: (d.alias as string | null | undefined) ?? null,
      inputMappings: (d.inputMappings as Record<string, ConditionValue> | undefined) ?? {},
      producedDatasetId: (d.producedDatasetId as string | null | undefined) ?? null,
      name: `${modelName} predictions`,
    });
  }
  return out;
}

async function buildArtifactLookup(pipelineId: string): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  const rows = await workerDb.withClient(async (client) => {
    const r = await client.query<{ id: string; output_dataset_id: string | null }>(
      `SELECT id, output_dataset_id FROM transform_paths WHERE pipeline_id = $1`,
      [pipelineId],
    );
    return r.rows;
  });
  for (const r of rows) {
    // transform_path / pipeline_join artifact node ids both derive from
    // the same transform_paths row id (see transformPath.ts nodeId).
    map.set(`transform_path_${r.id}`, r.output_dataset_id);
    map.set(`pipeline_join_${r.id}`, r.output_dataset_id);
  }
  return map;
}

async function stampModelPatches(pipelineId: string, patches: ModelPatch[]): Promise<void> {
  await workerDb.withClient(async (client) => {
    await client.query('BEGIN');
    try {
      const { rows } = await client.query<{
        spec: { nodes?: Array<{ id: string; type?: string; data?: Record<string, unknown> }> } | null;
      }>(`SELECT spec FROM public.pipelines WHERE id = $1 FOR UPDATE`, [pipelineId]);
      const spec = rows[0]?.spec;
      if (!spec || !Array.isArray(spec.nodes)) {
        await client.query('ROLLBACK');
        return;
      }
      const byId = new Map(patches.map((p) => [p.nodeId, p]));
      let dirty = false;
      for (const node of spec.nodes) {
        if (!node || node.type !== 'model') continue;
        const patch = byId.get(node.id);
        if (!patch) continue;
        node.data = {
          ...(node.data ?? {}),
          producedDatasetId: patch.producedDatasetId,
          status: 'deployed',
          deployedAt: patch.deployedAt,
        };
        dirty = true;
      }
      if (dirty) {
        await client.query(`UPDATE public.pipelines SET spec = $1::jsonb WHERE id = $2`, [JSON.stringify(spec), pipelineId]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* best-effort */ });
      throw err;
    }
  });
}

export interface ModelPrePassArgs {
  db: SupabaseClient;
  pipelineId: string;
  workspaceId: string;
  pipelineProjectId: string;
  deployedBy: string;
  spec: PrePassSpec;
  isCancelled: () => Promise<boolean>;
  nowIso: string;
}

/** Order models so an upstream model is materialised before a model that
 *  consumes its predictions (model→model). A model's upstream resolves to
 *  another model's producedDatasetId; that producer must run first so its
 *  rows exist when the consumer reads them. Non-model upstreams don't gate
 *  here (datasets exist; transforms are refreshed in the downstream
 *  re-apply step). A residual cycle appends in spec order as a fallback. */
function orderModelsTopologically(
  models: ModelNodeSpec[],
  nodes: SpecNodeLite[],
  edges: SpecEdgeLite[],
  resolveArtifact: (id: string) => string | null,
): ModelNodeSpec[] {
  const byOutput = new Map<string, ModelNodeSpec>();
  for (const m of models) if (m.producedDatasetId) byOutput.set(m.producedDatasetId, m);

  const done = new Set<string>();
  const ordered: ModelNodeSpec[] = [];
  let progress = true;
  while (ordered.length < models.length && progress) {
    progress = false;
    for (const m of models) {
      if (done.has(m.nodeId)) continue;
      const upstreamId = resolveModelUpstreamDatasetId(m.nodeId, nodes, edges, resolveArtifact);
      const producer = upstreamId ? byOutput.get(upstreamId) : undefined;
      if (producer && producer.nodeId !== m.nodeId && !done.has(producer.nodeId)) continue;
      ordered.push(m);
      done.add(m.nodeId);
      progress = true;
    }
  }
  const cyclic = models.filter((m) => !done.has(m.nodeId));
  if (cyclic.length > 0) {
    workerLogger.warn(
      { nodeIds: cyclic.map((m) => m.nodeId) },
      '[PipelineDeploy] cyclic model→model dependency — materialising in spec order (a consumer may read a stale upstream)',
    );
    ordered.push(...cyclic);
  }
  return ordered;
}

export async function runModelPrePass(args: ModelPrePassArgs): Promise<{ materialised: number; producedDatasetIds: string[] }> {
  const unordered = extractConnectedModelNodes(args.spec);
  if (unordered.length === 0) return { materialised: 0, producedDatasetIds: [] };

  const runnerUrl = process.env.ML_RUNNER_URL;
  const runnerToken = process.env.ML_RUNNER_TOKEN;
  if (!runnerUrl || !runnerToken) {
    throw new Error('ML_RUNNER_URL and ML_RUNNER_TOKEN must be configured to deploy a model node');
  }
  const runner = { runnerUrl, token: runnerToken };

  const artifactLookup = await buildArtifactLookup(args.pipelineId);
  const resolveArtifact = (id: string) => artifactLookup.get(id) ?? null;

  const models = orderModelsTopologically(
    unordered, args.spec.nodes ?? [], args.spec.edges ?? [], resolveArtifact,
  );

  const patches: ModelPatch[] = [];
  for (const modelNode of models) {
    if (await args.isCancelled()) break;
    const sourceDatasetId = resolveModelUpstreamDatasetId(
      modelNode.nodeId,
      args.spec.nodes ?? [],
      args.spec.edges ?? [],
      resolveArtifact,
    );

    const result = await workerDb.withClient(async (client) => {
      await client.query('BEGIN');
      await client.query(`SET LOCAL statement_timeout = '${PER_MODEL_TIMEOUT_MS}ms'`);
      try {
        const r = await materialiseModelOutput({
          db: args.db,
          client,
          workspaceId: args.workspaceId,
          pipelineProjectId: args.pipelineProjectId,
          deployedBy: args.deployedBy,
          modelNode,
          sourceDatasetId: sourceDatasetId ?? '',
          runner,
          isCancelled: args.isCancelled,
        });
        await client.query('COMMIT');
        return r;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => { /* best-effort */ });
        throw err;
      }
    });

    patches.push({ nodeId: modelNode.nodeId, producedDatasetId: result.producedDatasetId, deployedAt: args.nowIso });
  }

  if (patches.length > 0) await stampModelPatches(args.pipelineId, patches);
  workerLogger.info({ pipelineId: args.pipelineId, materialised: patches.length }, '[PipelineDeploy] model pre-pass complete');
  return { materialised: patches.length, producedDatasetIds: patches.map((p) => p.producedDatasetId) };
}
