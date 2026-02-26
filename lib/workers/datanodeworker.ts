// ═══════════════════════════════════════════════════════════════════
// lib/workers/datanodeworker.ts — The Definer
// ═══════════════════════════════════════════════════════════════════
//
// THE DATA NODE WORKER
//
// This worker reads the raw neural graph (node table, woven by
// nodeworker) and DEFINES selectable, operable data nodes from it.
//
// Think of it as:
//   nodeworker  = weaves the raw neural network (structure + connections)
//   datanodeworker = cuts that network into meaningful, user-facing
//                    fragments that can be selected, combined, and
//                    used to feed canvas instances.
//
// It's the difference between a neural network (raw connections) and
// the named regions of a brain (visual cortex, motor cortex, etc.)
// — this worker names the regions and defines their boundaries.
//
// Pipeline position:
//   net (Networker) → brain (BrainWorker)
//          ↓                ↓
//     nodeworker (weaves node table — raw graph)
//          ↓
//     datanodeworker (THIS — defines data_nodes from node)
//          ↓
//     data_nodes table (user selects in canvas)
//
// Trigger:
//   node becomes 'ready' with new generation → datanodeworker runs
//
// What it does:
//   1. Reads node.graph (raw neural map) + node.edges
//   2. Reads brain.synthesis + select net.synthesis for context
//   3. Single AI call: "Given this neural graph, define the
//      meaningful data nodes a user can select and operate on"
//   4. Persists each data_node as a row in data_nodes table
//
// Token budget:
//   Input:  ~8K (graph structure + brain context)
//   Output: ~8K (defined data nodes)
//   Total:  ~16K tokens/cycle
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

const QUEUE_NAME = 'datanodeworker';

const CFG = {
  AI_MODEL: 'claude-sonnet-4-20250514',
  MAX_TOKENS: 12_000,
  CONCURRENCY: 1,
  DEBOUNCE_MS: 5_000,  // short — node is already debounced upstream
};

// ============================================================================
// TYPES
// ============================================================================

export interface DataNodeWorkerJobData {
  userId: string;
  nodeId: string;
  triggerType: 'initial' | 'node_updated' | 'manual';
}

// ── What we read ──

interface DefinerInput {
  // The raw neural graph from node table
  graph: {
    nodes: RawGraphNode[];
    edges: RawGraphEdge[];
    meta: any;
  };

  // Contextual intelligence
  brainSynthesis: string;
  netSyntheses: Array<{
    typeName: string;
    objectCount: number;
    synthesis: string;
  }>;

  // For fingerprint
  nodeGeneration: number;
  fingerprint: string;
}

interface RawGraphNode {
  id: string;
  label: string;
  type: string;        // primary | cluster | relationship | pattern | metric
  properties: any;     // whatever nodeworker stored
  connections: number; // edge count
}

interface RawGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  type: string;
  weight: number;
}

// ── What we produce ──

export interface DefinedDataNode {
  stable_id: string;           // unique, survives re-definitions
  label: string;               // human-readable name
  description: string;         // what this data node represents
  node_type: 'primary' | 'semantic' | 'cross_domain';
  category: string;            // object_type | segment | pattern | risk | process | cluster | anomaly | opportunity

  // The payload — what feeds the canvas when selected
  content: {
    summary: string;           // dense 1-2 sentence summary
    source_graph_nodes: string[];  // which raw graph node IDs this derives from
    properties?: string[];     // relevant property names
    object_count?: number;     // estimated objects covered
    metrics?: Record<string, any>;
    insights?: string[];       // AI observations
    suggested_actions?: string[];  // what the user could do with this
  };

  // Source tracing
  source_types: string[];      // which object type(s)

  // Graph position
  depth: number;               // 0=primary, 1=direct, 2+=derived
  weight: number;              // 0-1 importance
  tags: string[];              // for filtering in canvas

  // Composability hints
  composable_with: string[];   // stable_ids of nodes that combine well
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
        backoff: { type: 'exponential', delay: 20_000 },
      },
    });
  }
  return queue;
}

export async function enqueueDataNodeJob(data: DataNodeWorkerJobData): Promise<string> {
  const q = getQueue();
  const jobId = `datanode:${data.userId}:${data.triggerType}`;
  const job = await q.add('define', data, {
    jobId,
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' ? 1 : 3,
    delay: data.triggerType === 'manual' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, userId: data.userId, trigger: data.triggerType },
    '📦 [DataNode] Enqueued');
  return job.id || jobId;
}

/**
 * Called from nodeworker after node becomes 'ready'.
 */
export async function triggerDataNodeDefine(
  userId: string,
  nodeId: string,
  reason: 'node_updated' | 'initial',
): Promise<string> {
  return enqueueDataNodeJob({ userId, nodeId, triggerType: reason });
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<DataNodeWorkerJobData>): Promise<void> {
  const { userId, nodeId, triggerType } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType },
    '📦 [DataNode] Starting definition');

  try {
    // ── Read the node (raw neural graph) ──
    const { rows: nodeRows } = await workerDb.query(
      `SELECT id, graph, edges, graph_meta, generation, fingerprint
       FROM node
       WHERE id = $1 AND user_id = $2 AND status = 'ready'`,
      [nodeId, userId],
    );

    if (nodeRows.length === 0) {
      workerLogger.warn({ nodeId, userId }, '📦 [DataNode] Node not ready — skipping');
      return;
    }

    const node = nodeRows[0];

    // ── Fingerprint skip ──
    if (triggerType !== 'initial' && triggerType !== 'manual') {
      const { rows: prevRows } = await workerDb.query(
        `SELECT source_node_generation FROM data_nodes
         WHERE node_id = $1 LIMIT 1`,
        [nodeId],
      );
      if (prevRows.length > 0 && prevRows[0].source_node_generation === node.generation) {
        workerLogger.info({ userId }, '⏭️ [DataNode] Node generation unchanged — skipping');
        return;
      }
    }

    // ── Gather context ──
    await job.updateProgress(10);
    const input = await gatherInput(userId, node);

    if (input.graph.nodes.length === 0) {
      workerLogger.warn({ userId }, '📦 [DataNode] Empty graph — nothing to define');
      return;
    }

    workerLogger.info({
      userId,
      graphNodes: input.graph.nodes.length,
      graphEdges: input.graph.edges.length,
      nodeGen: input.nodeGeneration,
    }, '📊 [DataNode] Defining data nodes from graph');

    // ── AI: Define data nodes ──
    await job.updateProgress(20);

    const anthropic = new Anthropic();
    const dataNodes = await defineDataNodes(anthropic, input);

    await job.updateProgress(75);

    // ── Persist: delete previous, insert new ──
    await workerDb.query(
      `DELETE FROM data_nodes WHERE node_id = $1`,
      [nodeId],
    );

    if (dataNodes.length > 0) {
      const insertValues: string[] = [];
      const insertParams: any[] = [];
      let p = 1;

      for (const dn of dataNodes) {
        insertValues.push(
          `($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}::jsonb, $${p++}::text[], $${p++}, $${p++}, $${p++}::text[], $${p++}::text[], $${p++})`
        );
        insertParams.push(
          nodeId,                        // node_id
          userId,                        // user_id
          dn.stable_id,                  // stable_id
          dn.label,                      // label
          dn.description,                // description
          dn.node_type,                  // node_type
          dn.category,                   // category
          JSON.stringify(dn.content),    // content
          dn.source_types,               // source_types
          dn.depth,                      // depth
          dn.weight,                     // weight
          dn.tags,                       // tags
          dn.composable_with,            // composable_with
          node.generation,               // source_node_generation
        );
      }

      await workerDb.query(
        `INSERT INTO data_nodes (
           node_id, user_id, stable_id, label, description,
           node_type, category, content, source_types,
           depth, weight, tags, composable_with, source_node_generation
         ) VALUES ${insertValues.join(', ')}`,
        insertParams,
      );
    }

    // ── Log ──
    await job.updateProgress(95);
    const durationMs = Date.now() - t0;

    await workerDb.query(
      `INSERT INTO data_node_log (
         node_id, trigger_type, nodes_defined, source_graph_nodes,
         source_graph_edges, source_node_generation, duration_ms
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        nodeId, triggerType,
        dataNodes.length,
        input.graph.nodes.length,
        input.graph.edges.length,
        node.generation,
        durationMs,
      ],
    );

    await job.updateProgress(100);
    workerLogger.info({
      userId,
      defined: dataNodes.length,
      primary: dataNodes.filter(n => n.node_type === 'primary').length,
      semantic: dataNodes.filter(n => n.node_type === 'semantic').length,
      crossDomain: dataNodes.filter(n => n.node_type === 'cross_domain').length,
      durationMs,
    }, '✅ [DataNode] Definition complete');

  } catch (err: any) {
    workerLogger.error({ nodeId, userId, err: err.message },
      '❌ [DataNode] Definition failed');
    throw err;
  }
}

// ============================================================================
// GATHER INPUT — Read node graph + brain/net context
// ============================================================================

async function gatherInput(userId: string, node: any): Promise<DefinerInput> {

  // ── Parse the raw graph from node table ──
  const rawGraph = node.graph || { nodes: [], edges: [] };
  const rawEdges: RawGraphEdge[] = (node.edges || []).map((e: any) => ({
    id: e.id || '',
    source: e.source || '',
    target: e.target || '',
    label: e.label || '',
    type: e.type || 'semantic',
    weight: e.weight ?? 0.5,
  }));

  // Build connection counts
  const connectionCount: Record<string, number> = {};
  for (const e of rawEdges) {
    connectionCount[e.source] = (connectionCount[e.source] || 0) + 1;
    connectionCount[e.target] = (connectionCount[e.target] || 0) + 1;
  }

  // Node IDs are stored as references in graph.nodes
  // The full node data is in graph_meta or reconstructed from edges
  const graphNodes: RawGraphNode[] = (rawGraph.nodes || []).map((nId: string) => {
    // If graph stores full objects, use them; if just IDs, build minimal
    if (typeof nId === 'object') {
      const n = nId as any;
      return {
        id: n.id, label: n.label || n.id,
        type: n.type || 'unknown',
        properties: n.properties || n.content || {},
        connections: connectionCount[n.id] || 0,
      };
    }
    return {
      id: nId, label: nId,
      type: nId.startsWith('primary::') ? 'primary' :
            nId.startsWith('cross::') ? 'cross_domain' : 'cluster',
      properties: {},
      connections: connectionCount[nId] || 0,
    };
  });

  // ── Brain synthesis (for global context) ──
  const { rows: brainRows } = await workerDb.query(
    `SELECT synthesis FROM brain
     WHERE user_id = $1 AND status = 'ready'`,
    [userId],
  );

  // ── Net syntheses (compact per-type context) ──
  const { rows: netRows } = await workerDb.query(
    `SELECT ot.name AS type_name, n.synthesis,
            (SELECT COUNT(*)::int FROM objects o
             WHERE o.object_type_id = ot.id AND o.user_id = $1 AND o.status = 'active') AS obj_count
     FROM net n
     JOIN object_types ot ON n.object_type_id = ot.id
     WHERE n.user_id = $1 AND n.status = 'ready' AND ot.status = 'active'
     ORDER BY ot.name`,
    [userId],
  );

  return {
    graph: {
      nodes: graphNodes,
      edges: rawEdges,
      meta: node.graph_meta || {},
    },
    brainSynthesis: brainRows[0]?.synthesis || '',
    netSyntheses: netRows.map((r: any) => ({
      typeName: r.type_name,
      objectCount: r.obj_count,
      synthesis: r.synthesis || '',
    })),
    nodeGeneration: node.generation,
    fingerprint: node.fingerprint || '',
  };
}

// ============================================================================
// AI DEFINITION — The core: define user-facing data nodes from raw graph
// ============================================================================

async function defineDataNodes(
  anthropic: Anthropic,
  input: DefinerInput,
): Promise<DefinedDataNode[]> {

  const { system, user } = buildDefinePrompt(input);

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: user }],
  });

  const text = res.content.find(b => b.type === 'text');
  if (!text || text.type !== 'text') {
    throw new Error('Empty AI response during data node definition');
  }

  return parseDefineResponse(text.text);
}

function buildDefinePrompt(input: DefinerInput): { system: string; user: string } {

  // ── Graph structure ──
  const nodesBlock = input.graph.nodes.map(n => {
    const propsStr = !isEmpty(n.properties)
      ? ` | ${JSON.stringify(n.properties).slice(0, 200)}`
      : '';
    return `  [${n.type}] ${n.id} — "${n.label}" (${n.connections} connections)${propsStr}`;
  }).join('\n');

  const edgesBlock = input.graph.edges
    .slice(0, 80) // cap for token budget
    .map(e => `  ${e.source} →[${e.label}]→ ${e.target} (${e.type}, w:${e.weight})`)
    .join('\n');

  const metaBlock = !isEmpty(input.graph.meta)
    ? JSON.stringify(input.graph.meta).slice(0, 500)
    : '(no metadata)';

  // ── Brain context ──
  const brainBlock = input.brainSynthesis
    ? truncate(input.brainSynthesis, 600)
    : '(no brain synthesis)';

  // ── Net syntheses ──
  const netsBlock = input.netSyntheses.map(n =>
    `━━ ${n.typeName} (${n.objectCount} objects) ━━\n${truncate(n.synthesis, 300)}`
  ).join('\n\n');

  return {
    system: `You are a data node architect. You receive a raw neural graph (nodes + edges + metadata) that represents a user's entire data landscape, plus contextual intelligence from the brain and nets.

Your job is to DEFINE meaningful, user-facing data nodes — selectable fragments that the user can pick and combine to feed a workspace (canvas).

Think of it like defining named brain regions from a raw neural map:
- The raw graph has structure and connections
- You define what each meaningful "region" is, what it contains, and what it's useful for

NODE TYPES you define:
- "primary": One per object type. Represents the full type as a selectable unit. ID: "primary::{TypeName}"
- "semantic": Meaningful fragments — segments, patterns, risks, processes, clusters. ID: "semantic::{short-descriptive-id}"
- "cross_domain": Multi-type patterns only visible from the global view. ID: "cross::{short-descriptive-id}"

CATEGORIES:
- object_type: A full object type (always primary)
- segment: A subset of objects (e.g., "APAC Suppliers", "Overdue Orders")
- pattern: A recurring pattern (e.g., "Seasonal demand spikes")
- risk: An identified risk (e.g., "Single-source dependency")
- process: A business process (e.g., "Order fulfillment pipeline")
- cluster: A group of related entities across types
- anomaly: An outlier or unexpected finding
- opportunity: A growth/improvement opportunity

For each data node, you MUST provide:
- suggested_actions: 2-4 things the user could DO with this node in a canvas
- composable_with: Which OTHER node stable_ids combine well with this one

Respond with a JSON array of data nodes. No markdown backticks. No text outside the JSON.
Match the language of the data (if data is in Spanish, define nodes in Spanish).
Generate 3-8 semantic nodes per primary node depending on richness.
Always generate at least 1 cross_domain node if there are 2+ types.`,

    user: `═══ RAW NEURAL GRAPH (${input.graph.nodes.length} nodes, ${input.graph.edges.length} edges) ═══

NODES:
${nodesBlock}

EDGES:
${edgesBlock}
${input.graph.edges.length > 80 ? `\n  ... (${input.graph.edges.length - 80} more edges)` : ''}

GRAPH METADATA:
${metaBlock}

═══ BRAIN (Global Intelligence) ═══
${brainBlock}

═══ NET SYNTHESES (Per-Type Intelligence) ═══
${netsBlock}

Define the data nodes. For each:
{
  "stable_id": "primary::TypeName" or "semantic::descriptive-id" or "cross::descriptive-id",
  "label": "Human-readable name",
  "description": "What this data node represents and why it's useful — 1-2 sentences",
  "node_type": "primary|semantic|cross_domain",
  "category": "object_type|segment|pattern|risk|process|cluster|anomaly|opportunity",
  "content": {
    "summary": "Dense 1-2 sentence summary — this is what feeds the canvas context",
    "source_graph_nodes": ["raw-node-id-1", "raw-node-id-2"],
    "properties": ["relevant", "property", "names"],
    "object_count": 142,
    "metrics": { "key": "value" },
    "insights": ["Specific insight"],
    "suggested_actions": ["Analyze trend over time", "Cross-reference with OrderType", "Export for review"]
  },
  "source_types": ["TypeName"],
  "depth": 0,
  "weight": 0.85,
  "tags": ["supply-chain", "risk"],
  "composable_with": ["primary::Orders", "semantic::apac-region"]
}`,
  };
}

function parseDefineResponse(text: string): DefinedDataNode[] {
  const json = parseJson(text);

  if (json.parseError) {
    workerLogger.warn({ text: text.slice(0, 300) }, '⚠️ [DataNode] Failed to parse response');
    return [];
  }

  // Response could be { data_nodes: [...] } or just [...]
  const arr = Array.isArray(json) ? json : (json.data_nodes || json.nodes || []);

  return arr.map((n: any) => ({
    stable_id: n.stable_id || n.id || `unknown::${Math.random().toString(36).slice(2, 8)}`,
    label: n.label || 'Unnamed',
    description: n.description || '',
    node_type: n.node_type || n.type || 'semantic',
    category: n.category || 'pattern',
    content: {
      summary: n.content?.summary || n.description || '',
      source_graph_nodes: n.content?.source_graph_nodes || [],
      properties: n.content?.properties,
      object_count: n.content?.object_count || n.content?.objectCount,
      metrics: n.content?.metrics,
      insights: n.content?.insights,
      suggested_actions: n.content?.suggested_actions || [],
    },
    source_types: n.source_types || n.sourceTypes || [],
    depth: n.depth ?? 1,
    weight: n.weight ?? 0.5,
    tags: n.tags || [],
    composable_with: n.composable_with || n.composableWith || [],
  }));
}

// ============================================================================
// HELPERS
// ============================================================================

function parseJson(text: string): any {
  let c = text.trim();
  if (c.startsWith('```')) c = c.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  try { return JSON.parse(c); } catch {}
  // Try to find array or object
  const mArr = c.match(/\[[\s\S]*\]/);
  if (mArr) { try { return JSON.parse(mArr[0]); } catch {} }
  const mObj = c.match(/\{[\s\S]*\}/);
  if (mObj) { try { return JSON.parse(mObj[0]); } catch {} }
  return { raw: c, parseError: true };
}

function truncate(s: string, max: number): string {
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

export function startDataNodeWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),  // ✅ Isolated connection
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [DataNode] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [DataNode] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[DataNode] Worker error'));

  workerLogger.info('📦 [DataNode] Worker started — the definer is ready');
  return worker;
}

export async function stopDataNodeWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startDataNodeWorker;