// ═══════════════════════════════════════════════════════════════════
// lib/workers/nodeworker.ts — The Weaver
// ═══════════════════════════════════════════════════════════════════
//
// THE NODE WORKER
//
// This is the weaver. It reads the ENTIRE intelligence layer —
// brain (global consciousness) + all nets (per-type intelligence) —
// and weaves them into a neural graph: a structured network of
// interconnected data nodes that the user can select, combine,
// and operationalize in the canvas.
//
// It does NOT summarize. It does NOT reduce.
// It STRUCTURES. It FRAGMENTS. It CONNECTS.
//
// The output is a graph:
//   - Primary nodes (object types → structural backbone)
//   - Semantic nodes (clusters, segments, patterns → operational fragments)
//   - Cross-domain nodes (multi-type patterns → emergent intelligence)
//   - Edges (relationships between all nodes → the neural pathways)
//
// Pipeline position:
//   [Raw data] → net (Networker) → brain (BrainWorker)
//                    ↓                    ↓
//                    └──────┬─────────────┘
//                           ↓
//                     nodeworker (THIS)
//                           ↓
//                    node (master graph)
//                    data_nodes (individual selectable fragments)
//                           ↓
//                     canvas (user operates)
//
// Trigger conditions:
//   1. brain becomes 'ready' with new generation
//   2. Any net becomes 'ready' with new generation
//   3. Manual refresh from UI
//   4. Scheduled periodic re-weave
//
// Token budget:
//   Input:  ~12K tokens (brain synthesis + all net syntheses + key facets)
//   Output: ~10K tokens (full graph structure)
//   Total:  ~22K tokens/cycle — 1-2 AI calls max
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import Anthropic from '@anthropic-ai/sdk';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'nodeworker';

const CFG = {
  AI_MODEL: 'claude-sonnet-4-20250514',
  MAX_TOKENS: 16_000,     // larger budget — producing a full graph
  CONCURRENCY: 1,          // 1 per user, no parallel weaving
  DEBOUNCE_MS: 20_000,     // 20s debounce — wait for multiple nets to settle
  MAX_NETS: 50,            // safety cap
};

// ============================================================================
// TYPES
// ============================================================================

export interface NodeWorkerJobData {
  userId: string;
  triggerType: 'initial' | 'brain_updated' | 'net_updated' | 'manual' | 'scheduled';
}

// ── What we read (inputs) ──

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

  // SQL-computed global stats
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

  // Fingerprint for skip detection
  fingerprint: string;  // sorted hash: brain_gen + net_gens
}

// ── What we produce (outputs) ──

export interface WovenGraph {
  // The full graph structure
  nodes: WovenDataNode[];
  edges: WovenEdge[];

  // Graph metadata
  meta: {
    totalNodes: number;
    totalEdges: number;
    primaryNodes: number;    // object-type-level nodes
    semanticNodes: number;   // fragment-level nodes
    crossDomainNodes: number; // multi-type pattern nodes
    maxDepth: number;
    clusters: Array<{
      name: string;
      nodeIds: string[];
      description: string;
    }>;
    topologyDescription: string;
  };
}

export interface WovenDataNode {
  // Identity
  id: string;                // stable ID: "primary::{objectTypeId}" or "semantic::{hash}" or "cross::{hash}"
  label: string;             // human-readable name
  description: string;       // what this node represents

  // Classification
  type: 'primary' | 'semantic' | 'cross_domain';
  category: string;          // e.g., "object_type", "segment", "pattern", "risk", "process", "cluster"

  // Source tracing
  sourceTypes: string[];     // which object type(s) this derives from
  sourceNetIds?: string[];   // which net(s) fed this node

  // Content — the payload that feeds the canvas
  content: {
    summary: string;         // dense 1-2 sentence summary
    properties?: string[];   // relevant properties from the type(s)
    objectCount?: number;    // how many objects this covers
    metrics?: Record<string, any>; // key numbers
    insights?: string[];     // AI observations specific to this node
  };

  // Graph position
  depth: number;             // 0 = root/primary, 1 = direct fragment, 2+ = derived
  weight: number;            // 0-1 importance score
  tags: string[];            // for filtering/search in canvas
}

export interface WovenEdge {
  id: string;
  source: string;            // node ID
  target: string;            // node ID
  label: string;             // relationship name
  type: 'structural' | 'semantic' | 'causal' | 'temporal' | 'dependency';
  strength: number;          // 0-1
  description?: string;
}

// ============================================================================
// QUEUE + ENQUEUE
// ============================================================================

let queue: Queue | null = null;

function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),  // Queue uses shared singleton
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
  // Deduplicate per user — only 1 weave job at a time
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

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<NodeWorkerJobData>): Promise<void> {
  const { userId, triggerType } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType },
    '🕸️ [NodeWorker] Starting weave');

  try {
    // ── Ensure node row (master graph) ──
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
    const graph = await weaveGraph(anthropic, harvest);

    await job.updateProgress(75);

    // ── Persist: master graph ──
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
        JSON.stringify({ nodes: graph.nodes.map(n => n.id), edges: graph.edges.map(e => e.id) }),
        JSON.stringify(graph.meta),
        harvest.fingerprint,
        harvest.brain?.generation || 0,
        JSON.stringify(harvest.nets.map(n => ({ typeId: n.objectTypeId, gen: n.generation }))),
        newGen,
        nodeId,
      ],
    );

    // ── Persist: individual data nodes ──
    await job.updateProgress(80);

    // Delete previous generation's nodes (clean slate per weave)
    await workerDb.query(
      `DELETE FROM data_nodes WHERE node_id = $1`,
      [nodeId],
    );

    // Batch insert all data nodes
    if (graph.nodes.length > 0) {
      const insertValues: string[] = [];
      const insertParams: any[] = [];
      let p = 1;

      for (const dn of graph.nodes) {
        insertValues.push(
          `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}::jsonb, $${p++}, $${p++}, $${p++}::text[], $${p++})`
        );
        insertParams.push(
          nodeId,               // node_id
          userId,               // user_id
          dn.id,                // stable_id
          dn.label,             // label
          dn.description,       // description
          dn.type,              // node_type
          dn.category,          // category
          JSON.stringify(dn.content), // content
          dn.depth,             // depth
          dn.weight,            // weight
          dn.tags,              // tags
          newGen,               // generation
        );
      }

      await workerDb.query(
        `INSERT INTO data_nodes (node_id, user_id, stable_id, label, description, node_type, category, content, depth, weight, tags, generation)
         VALUES ${insertValues.join(', ')}`,
        insertParams,
      );
    }

    // ── Persist: edges (stored in node table as JSONB, but also queryable) ──
    await workerDb.query(
      `UPDATE node SET edges = $1::jsonb WHERE id = $2`,
      [JSON.stringify(graph.edges), nodeId],
    );

    // ── Log ──
    await job.updateProgress(95);
    const durationMs = Date.now() - t0;

    await workerDb.query(
      `INSERT INTO node_log (node_id, trigger_type, nodes_woven, edges_woven, delta, generation, duration_ms)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [
        nodeId, triggerType,
        graph.nodes.length, graph.edges.length,
        JSON.stringify({
          fingerprint: harvest.fingerprint,
          primaryNodes: graph.meta.primaryNodes,
          semanticNodes: graph.meta.semanticNodes,
          crossDomainNodes: graph.meta.crossDomainNodes,
        }),
        newGen, durationMs,
      ],
    );

    await job.updateProgress(100);
    workerLogger.info({
      userId,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      clusters: graph.meta.clusters.length,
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

  // ── Brain ──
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

  // ── All nets for this user ──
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

  // ── Global link types ──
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

  // ── Total objects ──
  const { rows: objRows } = await workerDb.query(
    `SELECT COUNT(*)::int AS c FROM objects WHERE user_id = $1 AND status = 'active'`,
    [userId],
  );

  const totalLinks = ltRows.reduce((s: number, l: any) => s + l.cnt, 0);

  // ── Fingerprint ──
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
// AI WEAVING — The core: produce a structured graph from intelligence
// ============================================================================

async function weaveGraph(
  anthropic: Anthropic,
  harvest: WeaverHarvest,
): Promise<WovenGraph> {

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

  // ── Brain context (global consciousness) ──
  const brainBlock = h.brain ? [
    `BRAIN SYNTHESIS:\n${truncate(h.brain.synthesis, 800)}`,
    !isEmpty(h.brain.globalTopology) ? `TOPOLOGY: ${trunc(h.brain.globalTopology, 500)}` : '',
    !isEmpty(h.brain.crossDomainIntelligence) ? `CROSS-DOMAIN: ${trunc(h.brain.crossDomainIntelligence, 500)}` : '',
    !isEmpty(h.brain.operationalLandscape) ? `LANDSCAPE: ${trunc(h.brain.operationalLandscape, 400)}` : '',
  ].filter(Boolean).join('\n\n') : '(no brain yet)';

  // ── Per-net intelligence ──
  const netsBlock = h.nets.map(n => {
    const parts = [
      `━━ ${n.typeName} (${n.objectCount} objects) ━━`,
      n.synthesis ? truncate(n.synthesis, 400) : '(pending)',
    ];

    // Include key facets compactly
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

  // ── Global relationships ──
  const linksBlock = h.globalStats.linkTypes
    .map(l => `  ${l.fromType} →[${l.via}]→ ${l.toType} (${l.count})`)
    .join('\n');

  return {
    system: `You are a neural graph architect. You receive the complete intelligence about a user's data operation — a brain (global view) and multiple nets (per-type intelligence) — and you WEAVE them into a structured graph of interconnected data nodes.

You do NOT summarize. You STRUCTURE and FRAGMENT the intelligence into a navigable graph.

Each node is a selectable "data node" — a coherent fragment of intelligence that a user can pick and use to feed a workspace (canvas). Think of it like a knowledge map: nodes are pieces, edges are how they connect.

NODE TYPES you must produce:
- "primary": One per object type. The structural backbone. ID format: "primary::{typeName}"
- "semantic": Fragments within or across types — segments, clusters, patterns, risks, processes. ID format: "semantic::{short-hash}"
- "cross_domain": Patterns that span multiple types — only visible from the brain's perspective. ID format: "cross::{short-hash}"

EDGE TYPES:
- "structural": Type-to-type relationships (from link_types)
- "semantic": A semantic node belongs-to or derives-from a primary node
- "causal": One pattern causes or influences another
- "temporal": Time-based sequence or dependency
- "dependency": One node depends on another's data

Respond with a SINGLE JSON object:
{
  "nodes": [...],
  "edges": [...],
  "meta": { "totalNodes", "totalEdges", "primaryNodes", "semanticNodes", "crossDomainNodes", "maxDepth", "clusters": [...], "topologyDescription" }
}

No markdown backticks. No text outside the JSON.
Match the language of the data.
Generate 3-8 semantic nodes per primary node depending on richness.
Every node MUST have at least 1 edge. No orphans.`,

    user: `WORKSPACE: ${h.globalStats.totalTypes} types, ${h.globalStats.totalObjects} objects, ${h.globalStats.totalLinks} links

═══ BRAIN (Global Intelligence) ═══
${brainBlock}

═══ NETS (Per-Type Intelligence) ═══
${netsBlock}

═══ RELATIONSHIPS ═══
${linksBlock || '(none)'}

Weave the neural graph. Produce primary nodes for each type, semantic sub-nodes for meaningful fragments (segments, patterns, risks, processes), and cross-domain nodes for patterns only visible from the global view.

For each node, provide:
{
  "id": "primary::TypeName" or "semantic::short-descriptive-id" or "cross::short-descriptive-id",
  "label": "Human-readable name",
  "description": "What this node represents — 1-2 sentences",
  "type": "primary|semantic|cross_domain",
  "category": "object_type|segment|pattern|risk|process|cluster|anomaly|opportunity",
  "sourceTypes": ["TypeName", ...],
  "content": {
    "summary": "Dense 1-2 sentence summary — this is what feeds the canvas",
    "properties": ["relevant", "property", "names"],
    "objectCount": 142,
    "metrics": { "key": "value" },
    "insights": ["Specific insight about this fragment"]
  },
  "depth": 0,
  "weight": 0.85,
  "tags": ["supply-chain", "risk", ...]
}

For each edge:
{
  "id": "edge::{source}::{target}",
  "source": "node-id",
  "target": "node-id",
  "label": "relationship name",
  "type": "structural|semantic|causal|temporal|dependency",
  "strength": 0.8,
  "description": "What this relationship means"
}`,
  };
}

function parseWeaveResponse(text: string): WovenGraph {
  const json = parseJson(text);

  if (json.parseError) {
    workerLogger.warn({ text: text.slice(0, 300) }, '⚠️ [NodeWorker] Failed to parse weave response');
    return { nodes: [], edges: [], meta: emptyMeta() };
  }

  const nodes: WovenDataNode[] = (json.nodes || []).map((n: any) => ({
    id: n.id || `unknown::${Math.random().toString(36).slice(2, 8)}`,
    label: n.label || 'Unnamed',
    description: n.description || '',
    type: n.type || 'semantic',
    category: n.category || 'pattern',
    sourceTypes: n.sourceTypes || [],
    sourceNetIds: n.sourceNetIds,
    content: {
      summary: n.content?.summary || n.description || '',
      properties: n.content?.properties,
      objectCount: n.content?.objectCount,
      metrics: n.content?.metrics,
      insights: n.content?.insights,
    },
    depth: n.depth ?? 1,
    weight: n.weight ?? 0.5,
    tags: n.tags || [],
  }));

  const edges: WovenEdge[] = (json.edges || []).map((e: any) => ({
    id: e.id || `edge::${e.source}::${e.target}`,
    source: e.source,
    target: e.target,
    label: e.label || 'relates-to',
    type: e.type || 'semantic',
    strength: e.strength ?? 0.5,
    description: e.description,
  }));

  const meta = json.meta || emptyMeta();
  // Recompute counts from actual data
  meta.totalNodes = nodes.length;
  meta.totalEdges = edges.length;
  meta.primaryNodes = nodes.filter(n => n.type === 'primary').length;
  meta.semanticNodes = nodes.filter(n => n.type === 'semantic').length;
  meta.crossDomainNodes = nodes.filter(n => n.type === 'cross_domain').length;

  return { nodes, edges, meta };
}

function emptyMeta(): WovenGraph['meta'] {
  return {
    totalNodes: 0, totalEdges: 0,
    primaryNodes: 0, semanticNodes: 0, crossDomainNodes: 0,
    maxDepth: 0, clusters: [], topologyDescription: '',
  };
}

// ============================================================================
// CHAIN: Trigger from brainworker / networker
// ============================================================================

/**
 * Call this from brainworker after brain becomes 'ready',
 * and from networker after any net becomes 'ready'.
 * The nodeworker will debounce and deduplicate automatically.
 */
export async function triggerNodeWeave(
  userId: string,
  reason: 'brain_updated' | 'net_updated',
): Promise<string> {
  return enqueueNodeWorkerJob({ userId, triggerType: reason });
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
    connection: createRedisConnection(),  // ✅ Isolated connection for blocking ops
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