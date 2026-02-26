// ═══════════════════════════════════════════════════════════════════
// lib/workers/nodeworker.ts — The Weaver (v2)
// ═══════════════════════════════════════════════════════════════════
//
// RESPONSIBILITY: Weave the raw neural graph into the node table.
// Does NOT define data_nodes — that's datanodeworker's job.
//
// Reads:  brain (global) + all nets (per-type)
// Writes: node table ONLY (1 row per user)
// Chains: → datanodeworker after node becomes 'ready'
//
// Pipeline:
//   net[] + brain → nodeworker (THIS) → node → datanodeworker → data_nodes
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import { triggerDataNodeDefine } from '@/lib/workers/datanodeworker';
import Anthropic from '@anthropic-ai/sdk';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'nodeworker';

const CFG = {
  AI_MODEL: 'claude-sonnet-4-20250514',
  MAX_TOKENS: 16_000,
  CONCURRENCY: 1,
  DEBOUNCE_MS: 20_000,
  MAX_NETS: 50,
};

// ============================================================================
// TYPES
// ============================================================================

export interface NodeWorkerJobData {
  userId: string;
  triggerType: 'initial' | 'brain_updated' | 'net_updated' | 'manual' | 'scheduled';
}

interface WeaverHarvest {
  brain: {
    generation: number;
    globalTopology: any;
    crossDomainIntelligence: any;
    systemHealth: any;
    operationalLandscape: any;
    synthesis: string;
  } | null;

  nets: Array<{
    objectTypeId: string;
    typeName: string;
    generation: number;
    objectCount: number;
    schemaAnalysis: any;
    relationshipTopology: any;
    populationAnalysis: any;
    crossTypeContext: any;
    synthesis: string;
  }>;

  globalStats: {
    totalTypes: number;
    totalObjects: number;
    totalLinks: number;
    linkTypes: Array<{
      fromType: string;
      toType: string;
      via: string;
      count: number;
    }>;
  };

  fingerprint: string;
}

// ============================================================================
// QUEUE + ENQUEUE
// ============================================================================

let queue: Queue | null = null;

function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: 3600, count: 50 },
        removeOnFail: { age: 86400, count: 100 },
        attempts: 2,
        backoff: { type: 'exponential', delay: 30_000 },
      },
    });
  }
  return queue;
}

export async function enqueueNodeWorkerJob(data: NodeWorkerJobData): Promise<string> {
  const q = getQueue();
  const jobId = `node:${data.userId}:${data.triggerType}`;
  const job = await q.add('weave', data, {
    jobId,
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' ? 1 : 3,
    delay: data.triggerType === 'manual' || data.triggerType === 'initial' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '🕸️ [NodeWorker] Enqueued');
  return job.id || jobId;
}

/**
 * Called from brainworker / networker after brain/net becomes 'ready'.
 */
export async function triggerNodeWeave(
  userId: string,
  reason: 'brain_updated' | 'net_updated',
): Promise<string> {
  return enqueueNodeWorkerJob({ userId, triggerType: reason });
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<NodeWorkerJobData>): Promise<void> {
  const { userId, triggerType } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType },
    '🕸️ [NodeWorker] Starting weave');

  try {
    // ── Ensure node row ──
    const { rows: nodeRows } = await workerDb.query(
      `INSERT INTO node (user_id, status)
       VALUES ($1, 'weaving')
       ON CONFLICT (user_id)
       DO UPDATE SET status = 'weaving'
       RETURNING id, generation, fingerprint`,
      [userId],
    );

    const nodeId = nodeRows[0].id;
    const prevGen = nodeRows[0].generation;
    const prevFingerprint = nodeRows[0].fingerprint || '';

    // ── Harvest: brain + all nets ──
    await job.updateProgress(10);
    const harvest = await harvestAll(userId);

    if (!harvest.brain && harvest.nets.length === 0) {
      workerLogger.warn({ userId }, '🕸️ [NodeWorker] No brain or nets — nothing to weave');
      await workerDb.query(
        `UPDATE node SET status = 'empty', last_error = NULL WHERE id = $1`,
        [nodeId],
      );
      return;
    }

    // ── Fingerprint skip ──
    if (triggerType !== 'initial' && triggerType !== 'manual') {
      if (harvest.fingerprint === prevFingerprint) {
        workerLogger.info({ userId }, '⏭️ [NodeWorker] Fingerprint unchanged — skipping');
        await workerDb.query(
          `UPDATE node SET status = 'ready' WHERE id = $1`,
          [nodeId],
        );
        return;
      }
    }

    workerLogger.info({
      userId,
      brainGen: harvest.brain?.generation || 0,
      netCount: harvest.nets.length,
      totalObjects: harvest.globalStats.totalObjects,
    }, '📊 [NodeWorker] Weaving neural graph');

    // ── AI: Weave the graph ──
    await job.updateProgress(20);

    const anthropic = new Anthropic();
    const graphResult = await weaveGraph(anthropic, harvest);

    await job.updateProgress(75);

    // ── Persist: ONLY the node table (no data_nodes) ──
    const newGen = prevGen + 1;

    await workerDb.query(
      `UPDATE node SET
         graph = $1::jsonb,
         graph_meta = $2::jsonb,
         fingerprint = $3,
         source_brain_generation = $4,
         source_net_generations = $5::jsonb,
         status = 'ready',
         generation = $6,
         last_woven_at = now(),
         last_error = NULL
       WHERE id = $7`,
      [
        JSON.stringify(graphResult.graph),
        JSON.stringify(graphResult.meta),
        harvest.fingerprint,
        harvest.brain?.generation || 0,
        JSON.stringify(harvest.nets.map(n => ({ typeId: n.objectTypeId, gen: n.generation }))),
        newGen,
        nodeId,
      ],
    );

    // ── Log ──
    await job.updateProgress(85);
    const durationMs = Date.now() - t0;

    await workerDb.query(
      `INSERT INTO node_log (node_id, trigger_type, graph_nodes, graph_edges, delta, generation, duration_ms)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [
        nodeId, triggerType,
        graphResult.meta.totalNodes || 0,
        graphResult.meta.totalEdges || 0,
        JSON.stringify({
          fingerprint: harvest.fingerprint,
          netCount: harvest.nets.length,
        }),
        newGen, durationMs,
      ],
    );

    // ══════════════════════════════════════════════════════════════
    // CHAIN: Node → DataNodeWorker
    // ══════════════════════════════════════════════════════════════
    try {
      await triggerDataNodeDefine(userId, nodeId, triggerType === 'initial' ? 'initial' : 'node_updated');
      workerLogger.info({ userId },
        '🔗 [NodeWorker] Chained → DataNodeWorker');
    } catch (chainErr: any) {
      workerLogger.warn({ userId, err: chainErr.message },
        '⚠️ [NodeWorker] DataNodeWorker chain failed');
    }

    await job.updateProgress(100);
    workerLogger.info({
      userId,
      graphNodes: graphResult.meta.totalNodes || 0,
      graphEdges: graphResult.meta.totalEdges || 0,
      durationMs,
    }, '✅ [NodeWorker] Weave complete');

  } catch (err: any) {
    await workerDb.query(
      `UPDATE node SET status = 'error', last_error = $1 WHERE user_id = $2`,
      [err.message, userId],
    );
    throw err;
  }
}

// ============================================================================
// HARVEST — Read brain + all nets + global stats
// ============================================================================

async function harvestAll(userId: string): Promise<WeaverHarvest> {

  const { rows: brainRows } = await workerDb.query(
    `SELECT generation, global_topology, cross_domain_intelligence,
            system_health, operational_landscape, synthesis
     FROM brain
     WHERE user_id = $1 AND status = 'ready'`,
    [userId],
  );

  const brain = brainRows[0] ? {
    generation: brainRows[0].generation,
    globalTopology: brainRows[0].global_topology || {},
    crossDomainIntelligence: brainRows[0].cross_domain_intelligence || {},
    systemHealth: brainRows[0].system_health || {},
    operationalLandscape: brainRows[0].operational_landscape || {},
    synthesis: brainRows[0].synthesis || '',
  } : null;

  const { rows: netRows } = await workerDb.query(
    `SELECT n.object_type_id, ot.name AS type_name, n.generation,
            n.schema_analysis, n.relationship_topology,
            n.population_analysis, n.cross_type_context, n.synthesis,
            (SELECT COUNT(*)::int FROM objects o
             WHERE o.object_type_id = ot.id AND o.user_id = $1 AND o.status = 'active') AS obj_count
     FROM net n
     JOIN object_types ot ON n.object_type_id = ot.id
     WHERE n.user_id = $1 AND n.status = 'ready' AND ot.status = 'active'
     ORDER BY ot.name
     LIMIT $2`,
    [userId, CFG.MAX_NETS],
  );

  const nets = netRows.map((r: any) => ({
    objectTypeId: r.object_type_id,
    typeName: r.type_name,
    generation: r.generation,
    objectCount: r.obj_count,
    schemaAnalysis: r.schema_analysis || {},
    relationshipTopology: r.relationship_topology || {},
    populationAnalysis: r.population_analysis || {},
    crossTypeContext: r.cross_type_context || {},
    synthesis: r.synthesis || '',
  }));

  const { rows: ltRows } = await workerDb.query(
    `SELECT src.name AS from_name, tgt.name AS to_name,
            lt.display_name AS via,
            (SELECT COUNT(*)::int FROM object_links ol WHERE ol.link_type_id = lt.id) AS cnt
     FROM link_types lt
     JOIN object_types src ON lt.source_type_id = src.id
     JOIN object_types tgt ON lt.target_type_id = tgt.id
     WHERE lt.user_id = $1 AND lt.status = 'active'`,
    [userId],
  );

  const { rows: objRows } = await workerDb.query(
    `SELECT COUNT(*)::int AS c FROM objects WHERE user_id = $1 AND status = 'active'`,
    [userId],
  );

  const totalLinks = ltRows.reduce((s: number, l: any) => s + l.cnt, 0);

  const brainGen = brain?.generation || 0;
  const netGens = nets.map(n => `${n.objectTypeId}:${n.generation}`).sort().join(',');
  const fingerprint = `b${brainGen}|${netGens}`;

  return {
    brain,
    nets,
    globalStats: {
      totalTypes: nets.length,
      totalObjects: objRows[0]?.c || 0,
      totalLinks,
      linkTypes: ltRows.map((l: any) => ({
        fromType: l.from_name, toType: l.to_name,
        via: l.via || '?', count: l.cnt,
      })),
    },
    fingerprint,
  };
}

// ============================================================================
// AI WEAVING
// ============================================================================

async function weaveGraph(
  anthropic: Anthropic,
  harvest: WeaverHarvest,
): Promise<{ graph: any; meta: any }> {

  const { system, user } = buildWeavePrompt(harvest);

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: user }],
  });

  const text = res.content.find(b => b.type === 'text');
  if (!text || text.type !== 'text') {
    throw new Error('Empty AI response during weave');
  }

  return parseWeaveResponse(text.text);
}

function buildWeavePrompt(h: WeaverHarvest): { system: string; user: string } {

  const brainBlock = h.brain ? [
    `BRAIN SYNTHESIS:\n${truncate(h.brain.synthesis, 800)}`,
    !isEmpty(h.brain.globalTopology) ? `TOPOLOGY: ${trunc(h.brain.globalTopology, 500)}` : '',
    !isEmpty(h.brain.crossDomainIntelligence) ? `CROSS-DOMAIN: ${trunc(h.brain.crossDomainIntelligence, 500)}` : '',
    !isEmpty(h.brain.operationalLandscape) ? `LANDSCAPE: ${trunc(h.brain.operationalLandscape, 400)}` : '',
  ].filter(Boolean).join('\n\n') : '(no brain yet)';

  const netsBlock = h.nets.map(n => {
    const parts = [
      `━━ ${n.typeName} (${n.objectCount} objects) ━━`,
      n.synthesis ? truncate(n.synthesis, 400) : '(pending)',
    ];
    if (!isEmpty(n.populationAnalysis)) {
      const pop = n.populationAnalysis;
      if (pop.segments) parts.push(`SEGMENTS: ${JSON.stringify(pop.segments).slice(0, 300)}`);
      if (pop.anomalies) parts.push(`ANOMALIES: ${JSON.stringify(pop.anomalies).slice(0, 200)}`);
    }
    if (!isEmpty(n.relationshipTopology)) {
      parts.push(`RELATIONSHIPS: ${JSON.stringify(n.relationshipTopology).slice(0, 300)}`);
    }
    return parts.join('\n');
  }).join('\n\n');

  const linksBlock = h.globalStats.linkTypes
    .map(l => `  ${l.fromType} →[${l.via}]→ ${l.toType} (${l.count})`)
    .join('\n');

  return {
    system: `You are a neural graph architect. You receive brain (global view) + multiple nets (per-type intelligence) and weave them into a structured graph.

Produce a SINGLE JSON object:
{
  "nodes": [
    {
      "id": "primary::TypeName" or "cluster::short-id" or "pattern::short-id",
      "label": "Human-readable name",
      "type": "primary|cluster|relationship|pattern|metric",
      "properties": {
        "objectCount": 142,
        "centrality": 0.87,
        "description": "What this node represents",
        "sourceTypes": ["TypeName"],
        "insights": ["key insight"]
      }
    }
  ],
  "edges": [
    {
      "id": "e::source::target",
      "source": "node-id",
      "target": "node-id",
      "label": "relationship name",
      "type": "structural|semantic|causal|temporal|dependency",
      "weight": 0.8
    }
  ],
  "meta": {
    "totalNodes": 24,
    "totalEdges": 47,
    "topology": "Description of overall graph structure",
    "hubs": ["most connected node ids"],
    "clusters": [
      { "name": "Cluster Name", "nodeIds": ["..."], "cohesion": 0.8 }
    ]
  }
}

No markdown backticks. No text outside the JSON.
Match the language of the data.
Create 1 primary node per object type + 3-8 derived nodes per type.
Every node MUST have at least 1 edge.`,

    user: `WORKSPACE: ${h.globalStats.totalTypes} types, ${h.globalStats.totalObjects} objects, ${h.globalStats.totalLinks} links

═══ BRAIN (Global Intelligence) ═══
${brainBlock}

═══ NETS (Per-Type Intelligence) ═══
${netsBlock}

═══ RELATIONSHIPS ═══
${linksBlock || '(none)'}

Weave the neural graph.`,
  };
}

function parseWeaveResponse(text: string): { graph: any; meta: any } {
  const json = parseJson(text);

  if (json.parseError) {
    workerLogger.warn({ text: text.slice(0, 300) }, '⚠️ [NodeWorker] Failed to parse weave response');
    return { graph: { nodes: [], edges: [] }, meta: { totalNodes: 0, totalEdges: 0 } };
  }

  const nodes = json.nodes || [];
  const edges = json.edges || [];
  const meta = json.meta || {};
  meta.totalNodes = nodes.length;
  meta.totalEdges = edges.length;

  return { graph: { nodes, edges }, meta };
}

// ============================================================================
// HELPERS
// ============================================================================

function parseJson(text: string): any {
  let c = text.trim();
  if (c.startsWith('```')) c = c.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  try { return JSON.parse(c); } catch {}
  const m = c.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return { raw: c, parseError: true };
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function trunc(obj: any, max: number): string {
  const s = JSON.stringify(obj);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function isEmpty(obj: any): boolean {
  if (!obj) return true;
  if (typeof obj === 'object') return Object.keys(obj).length === 0;
  return false;
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startNodeWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [NodeWorker] Weave complete'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [NodeWorker] Weave failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[NodeWorker] Worker error'));

  workerLogger.info('🕸️ [NodeWorker] Worker started — the weaver is ready');
  return worker;
}

export async function stopNodeWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNodeWorker;