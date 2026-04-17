// ═══════════════════════════════════════════════════════════════════
// lib/workers/datanodeworker.ts — The Definer v2
// ═══════════════════════════════════════════════════════════════════
//
// THE DATA NODE WORKER — Redesigned
//
// A data node is a coherent subgraph of the user's digital twin.
// Not a label. Not a category. A living fragment of reality that
// can be selected, combined, and used to power a canvas workspace.
//
// This worker reads the raw neural graph and DEFINES these fragments
// through a multi-phase pipeline:
//
//   Phase 1: GATHER  — Read node graph + brain/net context
//   Phase 2: ANALYZE — Computational graph analysis (communities,
//                      centrality, bridges, density)
//   Phase 3: DEFINE  — AI call with structured analysis as input
//   Phase 4: RECONCILE — Match against existing data nodes
//                        (merge/update/create/deprecate — never
//                        destroy what the user might reference)
//   Phase 5: RELATE  — Compute inter-data-node relationships
//   Phase 6: PERSIST — Write everything to DB in a transaction
//
// The output feeds the canvas: when a user selects data nodes,
// their syntheses become the AI's context for that workspace.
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
  MAX_TOKENS: 16_000,
  CONCURRENCY: 1,
  DEBOUNCE_MS: 5_000,

  // Graph analysis thresholds
  COMMUNITY_MIN_SIZE: 2,       // min nodes to form a community
  HUB_PERCENTILE: 0.85,       // top 15% by degree = hub
  BRIDGE_WEIGHT_THRESHOLD: 0.3, // edges below this between communities = bridge

  // Reconciliation
  OVERLAP_MATCH_THRESHOLD: 0.65, // 65% member overlap = same data node
  DEPRECATE_AFTER_CYCLES: 3,     // deprecate unmatched after 3 cycles
};

// ============================================================================
// TYPES
// ============================================================================

export interface DataNodeWorkerJobData {
  userId: string;
  nodeId: string;
  triggerType: 'initial' | 'node_updated' | 'manual';
}

// ── Phase 1: What we read ──

interface GatherResult {
  nodeId: string;
  graph: {
    nodes: RawGraphNode[];
    edges: RawGraphEdge[];
    meta: Record<string, any>;
  };
  brainSynthesis: string;
  // Intelligence facets from nodeworker v3 (stored in node table)
  globalTopology: Record<string, any>;
  crossDomainIntelligence: Record<string, any>;
  operationalLandscape: Record<string, any>;
  netSyntheses: NetSynthesis[];
  nodeGeneration: number;
  fingerprint: string;
}

interface RawGraphNode {
  id: string;
  label: string;
  type: string;
  properties: Record<string, any>;
  connections: number;
}

interface RawGraphEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  type: string;
  weight: number;
}

interface NetSynthesis {
  typeName: string;
  typeId: string;
  objectCount: number;
  synthesis: string;
}

// ── Phase 2: Graph analysis output ──

interface GraphAnalysis {
  communities: Community[];
  hubs: HubNode[];
  bridges: BridgeEdge[];
  isolates: string[];        // node IDs with 0-1 connections
  globalMetrics: {
    density: number;           // 0-1: how connected overall
    modularity: number;        // 0-1: how cleanly it separates into communities
    avgClustering: number;     // average local clustering coefficient
  };
}

interface Community {
  id: string;                 // "community::0", "community::1", ...
  nodeIds: string[];          // raw graph node IDs in this community
  size: number;
  internalDensity: number;    // 0-1: how connected within
  externalConnections: number; // edges to other communities
  dominantTypes: string[];    // most common node types in this community
  centroid: string;           // node ID with highest internal degree
}

interface HubNode {
  nodeId: string;
  degree: number;
  betweenness: number;        // simplified betweenness centrality
  communitiesConnected: string[]; // which communities this hub touches
}

interface BridgeEdge {
  edgeId: string;
  source: string;
  target: string;
  sourceCommunity: string;
  targetCommunity: string;
  weight: number;
}

// ── Phase 3: AI definition output ──

interface AIDefinedNode {
  stable_id: string;
  label: string;
  description: string;
  scope: 'atomic' | 'focused' | 'composite' | 'constellation';
  category: string;
  composition: {
    object_types: Array<{ id: string; name: string; role: string }>;
    objects: Array<{ id: string; type: string; label: string; role: string }>;
    relationships: Array<{ source: string; target: string; type: string; role: string }>;
    graph_nodes: string[];
    properties: string[];
  };
  synthesis: string;
  insights: Array<{ text: string; type: string; confidence: number }>;
  suggested_actions: Array<{ label: string; description: string; action_type: string }>;
  key_metrics: Record<string, any>;
  member_count: number;
  type_count: number;
  coherence: number;
  context_density: number;
  weight: number;
  tags: string[];
  source_types: string[];
  related_to: Array<{ stable_id: string; relationship: string; weight: number; description: string }>;
}

// ── Phase 4: Reconciliation ──

interface ReconcileResult {
  toCreate: AIDefinedNode[];
  toUpdate: Array<{ existingId: string; existingStableId: string; newDef: AIDefinedNode }>;
  toDeprecate: string[];      // existing data_node IDs to deprecate
  unchanged: string[];        // existing data_node IDs that stay
}

// ── Phase timing ──

interface PhaseTiming {
  gather: number;
  analyze: number;
  define: number;
  reconcile: number;
  relate: number;
  persist: number;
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

export async function triggerDataNodeDefine(
  userId: string,
  nodeId: string,
  reason: 'node_updated' | 'initial',
): Promise<string> {
  return enqueueDataNodeJob({ userId, nodeId, triggerType: reason });
}

// ============================================================================
// JOB PROCESSOR — The 6-phase pipeline
// ============================================================================

async function processJob(job: Job<DataNodeWorkerJobData>): Promise<void> {
  const { userId, nodeId, triggerType } = job.data;
  const t0 = Date.now();
  const timing: PhaseTiming = { gather: 0, analyze: 0, define: 0, reconcile: 0, relate: 0, persist: 0 };

  workerLogger.info({ jobId: job.id, userId, trigger: triggerType },
    '📦 [DataNode] Starting definition pipeline');

  try {
    // ════════════════════════════════════════════════════════════
    // PHASE 1: GATHER — Read the raw neural graph + context
    // ════════════════════════════════════════════════════════════
    let pt = Date.now();
    const gathered = await gatherInput(userId, nodeId);
    timing.gather = Date.now() - pt;

    if (!gathered) {
      workerLogger.warn({ nodeId, userId }, '📦 [DataNode] Node not ready — skipping');
      return;
    }

    // Generation skip (unless initial/manual)
    if (triggerType !== 'initial' && triggerType !== 'manual') {
      const { rows: prevRows } = await workerDb.query(
        `SELECT source_node_generation FROM data_nodes
         WHERE node_id = $1 AND status = 'active' LIMIT 1`,
        [nodeId],
      );
      if (prevRows.length > 0 && prevRows[0].source_node_generation === gathered.nodeGeneration) {
        workerLogger.info({ userId }, '⏭️ [DataNode] Node generation unchanged — skipping');
        return;
      }
    }

    if (gathered.graph.nodes.length === 0) {
      workerLogger.warn({ userId }, '📦 [DataNode] Empty graph — nothing to define');
      return;
    }

    await job.updateProgress(10);
    workerLogger.info({
      userId,
      graphNodes: gathered.graph.nodes.length,
      graphEdges: gathered.graph.edges.length,
    }, '📊 [DataNode] Phase 1 complete: gathered input');

    // ════════════════════════════════════════════════════════════
    // PHASE 2: ANALYZE — Computational graph analysis
    // ════════════════════════════════════════════════════════════
    pt = Date.now();
    const analysis = analyzeGraph(gathered.graph);
    timing.analyze = Date.now() - pt;

    await job.updateProgress(25);
    workerLogger.info({
      userId,
      communities: analysis.communities.length,
      hubs: analysis.hubs.length,
      bridges: analysis.bridges.length,
      isolates: analysis.isolates.length,
      density: analysis.globalMetrics.density.toFixed(3),
    }, '📊 [DataNode] Phase 2 complete: graph analyzed');

    // ════════════════════════════════════════════════════════════
    // PHASE 3: DEFINE — AI defines data nodes from analysis
    // ════════════════════════════════════════════════════════════
    pt = Date.now();
    const anthropic = new Anthropic();
    const defined = await defineDataNodes(anthropic, gathered, analysis);
    timing.define = Date.now() - pt;

    await job.updateProgress(60);
    workerLogger.info({
      userId,
      defined: defined.length,
      scopes: countBy(defined, d => d.scope),
    }, '📊 [DataNode] Phase 3 complete: AI defined nodes');

    // ════════════════════════════════════════════════════════════
    // PHASE 4: RECONCILE — Match against existing data nodes
    // ════════════════════════════════════════════════════════════
    pt = Date.now();
    const reconciled = await reconcile(nodeId, userId, defined);
    timing.reconcile = Date.now() - pt;

    await job.updateProgress(75);
    workerLogger.info({
      userId,
      toCreate: reconciled.toCreate.length,
      toUpdate: reconciled.toUpdate.length,
      toDeprecate: reconciled.toDeprecate.length,
      unchanged: reconciled.unchanged.length,
    }, '📊 [DataNode] Phase 4 complete: reconciled');

    // ════════════════════════════════════════════════════════════
    // PHASE 5: RELATE — Compute inter-data-node relationships
    // ════════════════════════════════════════════════════════════
    pt = Date.now();
    // Relationships are defined in the AI response (related_to field)
    // + we compute overlap-based relationships automatically
    const allNodes = [
      ...reconciled.toCreate,
      ...reconciled.toUpdate.map(u => u.newDef),
    ];
    const computedEdges = computeRelationships(allNodes, defined);
    timing.relate = Date.now() - pt;

    await job.updateProgress(85);

    // ════════════════════════════════════════════════════════════
    // PHASE 6: PERSIST — Write everything in a transaction
    // ════════════════════════════════════════════════════════════
    pt = Date.now();
    const persistResult = await persist(
      nodeId, userId, gathered.nodeGeneration, gathered.fingerprint,
      reconciled, computedEdges,
    );
    timing.persist = Date.now() - pt;

    await job.updateProgress(95);

    // ── Log ──
    const durationMs = Date.now() - t0;
    await workerDb.query(
      `INSERT INTO data_node_log (
         node_id, trigger_type, nodes_defined, nodes_updated, nodes_created,
         nodes_deprecated, edges_created, source_graph_nodes, source_graph_edges,
         communities_detected, source_node_generation, duration_ms, phases
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        nodeId, triggerType,
        defined.length,
        reconciled.toUpdate.length,
        reconciled.toCreate.length,
        reconciled.toDeprecate.length,
        persistResult.edgesCreated,
        gathered.graph.nodes.length,
        gathered.graph.edges.length,
        analysis.communities.length,
        gathered.nodeGeneration,
        durationMs,
        JSON.stringify(timing),
      ],
    );

    await job.updateProgress(100);
    workerLogger.info({
      userId,
      total: defined.length,
      created: reconciled.toCreate.length,
      updated: reconciled.toUpdate.length,
      deprecated: reconciled.toDeprecate.length,
      edges: persistResult.edgesCreated,
      durationMs,
      timing,
    }, '✅ [DataNode] Pipeline complete');

  } catch (err: any) {
    workerLogger.error({ nodeId, userId, err: err.message, stack: err.stack },
      '❌ [DataNode] Pipeline failed');
    throw err;
  }
}

// ============================================================================
// PHASE 1: GATHER — Read node graph + brain/net context
// ============================================================================

async function gatherInput(userId: string, nodeId: string): Promise<GatherResult | null> {

  const { rows: nodeRows } = await workerDb.query(
    `SELECT id, graph, graph_meta, generation, fingerprint,
            synthesis, global_topology, cross_domain_intelligence,
            operational_landscape
     FROM node
     WHERE id = $1 AND user_id = $2 AND status = 'ready'`,
    [nodeId, userId],
  );

  if (nodeRows.length === 0) return null;
  const node = nodeRows[0];
  const rawGraph = node.graph || { nodes: [], edges: [] };

  // ── Parse edges ──
  const rawEdges: RawGraphEdge[] = (rawGraph.edges || []).map((e: any) => ({
    id: e.id || `e_${e.source}_${e.target}`,
    source: e.source || '',
    target: e.target || '',
    label: e.label || '',
    type: e.type || 'semantic',
    weight: e.weight ?? 0.5,
  }));

  // ── Build connection counts ──
  const connectionCount: Record<string, number> = {};
  for (const e of rawEdges) {
    connectionCount[e.source] = (connectionCount[e.source] || 0) + 1;
    connectionCount[e.target] = (connectionCount[e.target] || 0) + 1;
  }

  // ── Parse nodes ──
  const graphNodes: RawGraphNode[] = (rawGraph.nodes || []).map((n: any) => {
    if (typeof n === 'object' && n !== null) {
      return {
        id: n.id,
        label: n.label || n.id,
        type: n.type || 'unknown',
        properties: n.properties || n.content || {},
        connections: connectionCount[n.id] || 0,
      };
    }
    const nId = String(n);
    return {
      id: nId,
      label: nId,
      type: inferNodeType(nId),
      properties: {},
      connections: connectionCount[nId] || 0,
    };
  });

  // ── Synthesis from node (nodeworker v3 fused brain into node) ──
  // The node table stores the master synthesis + intelligence facets.

  // ── Net syntheses (with type IDs for composition tracking) ──
  const { rows: netRows } = await workerDb.query(
    `SELECT ot.id AS type_id, ot.name AS type_name, n.synthesis,
            (SELECT COUNT(*)::int FROM objects o
             WHERE o.object_type_id = ot.id AND o.user_id = $1 AND o.status = 'active') AS obj_count
     FROM net n
     JOIN object_types ot ON n.object_type_id = ot.id
     WHERE n.user_id = $1 AND n.status = 'ready' AND ot.status = 'active'
     ORDER BY ot.name`,
    [userId],
  );

  return {
    nodeId: node.id,
    graph: {
      nodes: graphNodes,
      edges: rawEdges,
      meta: node.graph_meta || {},
    },
    brainSynthesis: node.synthesis || '',
    globalTopology: node.global_topology || {},
    crossDomainIntelligence: node.cross_domain_intelligence || {},
    operationalLandscape: node.operational_landscape || {},
    netSyntheses: netRows.map((r: any) => ({
      typeName: r.type_name,
      typeId: r.type_id,
      objectCount: r.obj_count,
      synthesis: r.synthesis || '',
    })),
    nodeGeneration: node.generation,
    fingerprint: node.fingerprint || '',
  };
}

function inferNodeType(id: string): string {
  if (id.startsWith('primary::')) return 'primary';
  if (id.startsWith('cross::')) return 'cross_domain';
  if (id.startsWith('cluster::')) return 'cluster';
  if (id.startsWith('rel::')) return 'relationship';
  return 'unknown';
}

// ============================================================================
// PHASE 2: ANALYZE — Computational graph analysis
// ============================================================================

function analyzeGraph(graph: GatherResult['graph']): GraphAnalysis {
  const { nodes, edges } = graph;

  if (nodes.length === 0) {
    return {
      communities: [],
      hubs: [],
      bridges: [],
      isolates: [],
      globalMetrics: { density: 0, modularity: 0, avgClustering: 0 },
    };
  }

  // ── Build adjacency structures ──
  const adj: Record<string, Set<string>> = {};
  const edgeMap: Record<string, RawGraphEdge[]> = {};
  const nodeSet = new Set(nodes.map(n => n.id));

  for (const n of nodes) {
    adj[n.id] = new Set();
    edgeMap[n.id] = [];
  }

  for (const e of edges) {
    if (nodeSet.has(e.source) && nodeSet.has(e.target)) {
      adj[e.source]?.add(e.target);
      adj[e.target]?.add(e.source);
      edgeMap[e.source]?.push(e);
      edgeMap[e.target]?.push(e);
    }
  }

  // ── Community detection: Label Propagation ──
  const communities = detectCommunities(nodes, adj);

  // ── Build community map ──
  const nodeToCommunity: Record<string, string> = {};
  for (const c of communities) {
    for (const nId of c.nodeIds) {
      nodeToCommunity[nId] = c.id;
    }
  }

  // ── Hub detection ──
  const degrees = nodes.map(n => ({ id: n.id, degree: adj[n.id]?.size || 0 }));
  degrees.sort((a, b) => b.degree - a.degree);
  const hubThreshold = degrees.length > 0
    ? degrees[Math.floor(degrees.length * (1 - CFG.HUB_PERCENTILE))]?.degree || 1
    : 1;

  const hubs: HubNode[] = degrees
    .filter(d => d.degree >= hubThreshold && d.degree > 1)
    .map(d => {
      const neighbors = adj[d.id] || new Set();
      const communitiesConnected = new Set<string>();
      for (const neighbor of neighbors) {
        if (nodeToCommunity[neighbor]) communitiesConnected.add(nodeToCommunity[neighbor]);
      }
      return {
        nodeId: d.id,
        degree: d.degree,
        betweenness: computeSimpleBetweenness(d.id, adj, nodes.length),
        communitiesConnected: [...communitiesConnected],
      };
    });

  // ── Bridge detection ──
  const bridges: BridgeEdge[] = [];
  for (const e of edges) {
    const sc = nodeToCommunity[e.source];
    const tc = nodeToCommunity[e.target];
    if (sc && tc && sc !== tc) {
      bridges.push({
        edgeId: e.id,
        source: e.source,
        target: e.target,
        sourceCommunity: sc,
        targetCommunity: tc,
        weight: e.weight,
      });
    }
  }

  // ── Isolates ──
  const isolates = nodes
    .filter(n => (adj[n.id]?.size || 0) <= 1)
    .map(n => n.id);

  // ── Global metrics ──
  const maxEdges = nodes.length * (nodes.length - 1) / 2;
  const density = maxEdges > 0 ? edges.length / maxEdges : 0;

  // Simplified modularity: proportion of edges within communities vs between
  let internalEdges = 0;
  let totalEdges = edges.length;
  for (const e of edges) {
    if (nodeToCommunity[e.source] === nodeToCommunity[e.target]) internalEdges++;
  }
  const modularity = totalEdges > 0 ? internalEdges / totalEdges : 0;

  // Average clustering coefficient
  let totalClustering = 0;
  let countClustering = 0;
  for (const n of nodes) {
    const neighbors = [...(adj[n.id] || [])];
    if (neighbors.length < 2) continue;
    let triangles = 0;
    for (let i = 0; i < neighbors.length; i++) {
      for (let j = i + 1; j < neighbors.length; j++) {
        if (adj[neighbors[i]]?.has(neighbors[j])) triangles++;
      }
    }
    const maxTriangles = neighbors.length * (neighbors.length - 1) / 2;
    totalClustering += triangles / maxTriangles;
    countClustering++;
  }
  const avgClustering = countClustering > 0 ? totalClustering / countClustering : 0;

  // ── Enrich communities with metrics ──
  for (const c of communities) {
    // Internal density
    let intEdges = 0;
    const cSet = new Set(c.nodeIds);
    for (const e of edges) {
      if (cSet.has(e.source) && cSet.has(e.target)) intEdges++;
    }
    const maxIntEdges = c.size * (c.size - 1) / 2;
    c.internalDensity = maxIntEdges > 0 ? intEdges / maxIntEdges : 0;

    // External connections
    c.externalConnections = bridges.filter(
      b => b.sourceCommunity === c.id || b.targetCommunity === c.id
    ).length;

    // Dominant types
    const typeCounts: Record<string, number> = {};
    for (const nId of c.nodeIds) {
      const nodeObj = nodes.find(n => n.id === nId);
      if (nodeObj) typeCounts[nodeObj.type] = (typeCounts[nodeObj.type] || 0) + 1;
    }
    c.dominantTypes = Object.entries(typeCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 3)
      .map(([t]) => t);

    // Centroid: highest internal degree
    let maxDeg = 0;
    let centroid = c.nodeIds[0];
    for (const nId of c.nodeIds) {
      const intDeg = [...(adj[nId] || [])].filter(x => cSet.has(x)).length;
      if (intDeg > maxDeg) { maxDeg = intDeg; centroid = nId; }
    }
    c.centroid = centroid;
  }

  return {
    communities,
    hubs,
    bridges,
    isolates,
    globalMetrics: {
      density: Math.round(density * 1000) / 1000,
      modularity: Math.round(modularity * 1000) / 1000,
      avgClustering: Math.round(avgClustering * 1000) / 1000,
    },
  };
}

/**
 * Label Propagation Algorithm for community detection.
 * Simple, effective, O(k * E) where k = iterations.
 */
function detectCommunities(
  nodes: RawGraphNode[],
  adj: Record<string, Set<string>>,
): Community[] {

  // Initialize: each node is its own community
  const labels: Record<string, number> = {};
  nodes.forEach((n, i) => { labels[n.id] = i; });

  // Iterate: each node adopts the most common label among neighbors
  const maxIterations = 20;
  for (let iter = 0; iter < maxIterations; iter++) {
    let changed = false;
    // Shuffle order for better convergence
    const order = [...nodes].sort(() => Math.random() - 0.5);

    for (const node of order) {
      const neighbors = adj[node.id];
      if (!neighbors || neighbors.size === 0) continue;

      // Count neighbor labels
      const labelCounts: Record<number, number> = {};
      for (const nId of neighbors) {
        const l = labels[nId];
        if (l !== undefined) labelCounts[l] = (labelCounts[l] || 0) + 1;
      }

      // Pick the most frequent label
      let maxCount = 0;
      let bestLabel = labels[node.id];
      for (const [l, count] of Object.entries(labelCounts)) {
        if (count > maxCount) {
          maxCount = count;
          bestLabel = Number(l);
        }
      }

      if (bestLabel !== labels[node.id]) {
        labels[node.id] = bestLabel;
        changed = true;
      }
    }

    if (!changed) break;
  }

  // Group by label
  const groups: Record<number, string[]> = {};
  for (const [nodeId, label] of Object.entries(labels)) {
    if (!groups[label]) groups[label] = [];
    groups[label].push(nodeId);
  }

  // Filter by minimum size and build Community objects
  return Object.entries(groups)
    .filter(([, members]) => members.length >= CFG.COMMUNITY_MIN_SIZE)
    .map(([, members], idx) => ({
      id: `community::${idx}`,
      nodeIds: members,
      size: members.length,
      internalDensity: 0,    // filled later
      externalConnections: 0, // filled later
      dominantTypes: [],      // filled later
      centroid: members[0],   // filled later
    }));
}

/**
 * Simplified betweenness: fraction of shortest paths through this node.
 * Full betweenness is O(V*E); we approximate with random sampling.
 */
function computeSimpleBetweenness(
  nodeId: string,
  adj: Record<string, Set<string>>,
  totalNodes: number,
): number {
  // Sample up to 20 random pairs and check if nodeId is on shortest path
  const allIds = Object.keys(adj);
  if (allIds.length < 3) return 0;

  const samples = Math.min(20, allIds.length * (allIds.length - 1) / 2);
  let throughCount = 0;

  for (let s = 0; s < samples; s++) {
    const src = allIds[Math.floor(Math.random() * allIds.length)];
    const tgt = allIds[Math.floor(Math.random() * allIds.length)];
    if (src === tgt || src === nodeId || tgt === nodeId) continue;

    // BFS from src to tgt, check if nodeId is on a shortest path
    if (isOnShortestPath(src, tgt, nodeId, adj)) throughCount++;
  }

  return samples > 0 ? throughCount / samples : 0;
}

function isOnShortestPath(
  src: string, tgt: string, via: string,
  adj: Record<string, Set<string>>,
): boolean {
  // BFS distance from src
  const distFromSrc = bfsDistance(src, adj);
  if (distFromSrc[tgt] === undefined) return false; // no path

  const directDist = distFromSrc[tgt];
  const distToVia = distFromSrc[via];
  if (distToVia === undefined) return false;

  // BFS distance from via to tgt
  const distFromVia = bfsDistance(via, adj);
  const viaToTgt = distFromVia[tgt];
  if (viaToTgt === undefined) return false;

  return distToVia + viaToTgt === directDist;
}

function bfsDistance(start: string, adj: Record<string, Set<string>>): Record<string, number> {
  const dist: Record<string, number> = { [start]: 0 };
  const queue = [start];
  let i = 0;
  while (i < queue.length) {
    const curr = queue[i++];
    const neighbors = adj[curr];
    if (!neighbors) continue;
    for (const n of neighbors) {
      if (dist[n] === undefined) {
        dist[n] = dist[curr] + 1;
        queue.push(n);
      }
    }
  }
  return dist;
}

// ============================================================================
// PHASE 3: DEFINE — AI call with structured analysis
// ============================================================================

async function defineDataNodes(
  anthropic: Anthropic,
  gathered: GatherResult,
  analysis: GraphAnalysis,
): Promise<AIDefinedNode[]> {

  const { system, user } = buildDefinePrompt(gathered, analysis);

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

function buildDefinePrompt(
  gathered: GatherResult,
  analysis: GraphAnalysis,
): { system: string; user: string } {

  // ── Graph nodes ──
  const nodesBlock = gathered.graph.nodes.map(n => {
    const propsStr = !isEmpty(n.properties)
      ? ` | ${JSON.stringify(n.properties).slice(0, 200)}`
      : '';
    return `  [${n.type}] ${n.id} — "${n.label}" (${n.connections} conn)${propsStr}`;
  }).join('\n');

  // ── Edges (capped) ──
  const maxEdges = 100;
  const edgesBlock = gathered.graph.edges
    .slice(0, maxEdges)
    .map(e => `  ${e.source} →[${e.label}]→ ${e.target} (${e.type}, w:${e.weight})`)
    .join('\n');

  // ── Communities ──
  const communitiesBlock = analysis.communities.map(c => {
    const nodeLabels = c.nodeIds.slice(0, 10).map(id => {
      const n = gathered.graph.nodes.find(gn => gn.id === id);
      return n ? `${n.label} [${n.type}]` : id;
    });
    return `  ${c.id} (${c.size} nodes, density:${c.internalDensity.toFixed(2)}, ext:${c.externalConnections})
    centroid: ${c.centroid}
    types: ${c.dominantTypes.join(', ')}
    members: ${nodeLabels.join(', ')}${c.size > 10 ? ` ... (+${c.size - 10} more)` : ''}`;
  }).join('\n\n');

  // ── Hubs ──
  const hubsBlock = analysis.hubs.slice(0, 10).map(h => {
    const n = gathered.graph.nodes.find(gn => gn.id === h.nodeId);
    return `  ${n?.label || h.nodeId} — degree:${h.degree}, betweenness:${h.betweenness.toFixed(2)}, connects: ${h.communitiesConnected.join(', ')}`;
  }).join('\n');

  // ── Bridges ──
  const bridgesBlock = analysis.bridges.slice(0, 20).map(b => {
    const src = gathered.graph.nodes.find(n => n.id === b.source);
    const tgt = gathered.graph.nodes.find(n => n.id === b.target);
    return `  ${src?.label || b.source} ↔ ${tgt?.label || b.target} (${b.sourceCommunity} ↔ ${b.targetCommunity}, w:${b.weight})`;
  }).join('\n');

  // ── Brain (master synthesis from node) ──
  const brainBlock = gathered.brainSynthesis
    ? truncate(gathered.brainSynthesis, 800)
    : '(no synthesis yet)';

  // ── Intelligence facets from nodeworker ──
  const topologyBlock = !isEmpty(gathered.globalTopology)
    ? truncate(JSON.stringify(gathered.globalTopology), 600)
    : '';
  const crossDomainBlock = !isEmpty(gathered.crossDomainIntelligence)
    ? truncate(JSON.stringify(gathered.crossDomainIntelligence), 600)
    : '';
  const landscapeBlock = !isEmpty(gathered.operationalLandscape)
    ? truncate(JSON.stringify(gathered.operationalLandscape), 400)
    : '';

  // ── Nets ──
  const netsBlock = gathered.netSyntheses.map(n =>
    `━━ ${n.typeName} [${n.typeId}] (${n.objectCount} objects) ━━\n${truncate(n.synthesis, 400)}`
  ).join('\n\n');

  return {
    system: `You are a data node architect. You receive a raw neural graph that represents a user's complete data landscape (their digital twin), plus computational graph analysis (communities, hubs, bridges) and contextual intelligence.

Your job: DEFINE coherent data nodes — selectable fragments of the user's reality.

A DATA NODE is:
- A coherent subgraph that tells a complete story
- Something the user can SELECT to power an AI-driven canvas workspace
- Can range from a single critical relationship to an entire business domain
- Its SYNTHESIS is the key output: dense context that an AI can operate on

WHAT MAKES A GOOD DATA NODE:
1. COHERENCE: The members belong together — they share relationships, properties, or purpose
2. ACTIONABILITY: The user can DO something with it — analyze, monitor, compare, export
3. SELF-CONTAINED: The synthesis alone gives enough context to work with
4. COMPOSABLE: It combines meaningfully with other data nodes

SCOPE (determined by size/breadth):
- "atomic": 1-3 members. A specific relationship, a key entity. Hyper-focused.
- "focused": 4-15 members. One coherent topic or segment.
- "composite": 16-50 members. Multiple related clusters merged.
- "constellation": 50+ members. A major domain or cross-cutting theme.

CATEGORIES:
type | segment | cluster | relationship | process | pattern | risk | opportunity | anomaly | cross_domain

CRITICAL RULES:
- Every object type with significant data MUST have a "type" category data node (scope: constellation or composite)
- The computational communities are SUGGESTIONS — merge, split, or reinterpret them based on semantic understanding
- Cross-domain data nodes are the most valuable — patterns that span types
- The SYNTHESIS must be self-contained: an AI reading ONLY it should understand the domain
- Include CONCRETE data in synthesis: numbers, names, patterns — not vague descriptions
- Generate at least 3-8 data nodes per major domain, plus cross-domain nodes
- ALWAYS define inter-node relationships in the related_to field

LANGUAGE: Match the language of the data. If the user's data is in Spanish, define everything in Spanish.

Respond ONLY with a JSON array. No markdown, no backticks, no preamble.`,

    user: `═══ RAW GRAPH (${gathered.graph.nodes.length} nodes, ${gathered.graph.edges.length} edges) ═══

NODES:
${nodesBlock}

EDGES (${Math.min(gathered.graph.edges.length, maxEdges)} of ${gathered.graph.edges.length}):
${edgesBlock}

═══ GRAPH ANALYSIS ═══

GLOBAL METRICS:
  density: ${analysis.globalMetrics.density}
  modularity: ${analysis.globalMetrics.modularity}
  avg_clustering: ${analysis.globalMetrics.avgClustering}

COMMUNITIES DETECTED (${analysis.communities.length}):
${communitiesBlock || '  (no communities detected — graph too sparse)'}

HUBS (${analysis.hubs.length}):
${hubsBlock || '  (no significant hubs)'}

BRIDGES (${analysis.bridges.length}):
${bridgesBlock || '  (no inter-community bridges)'}

ISOLATES: ${analysis.isolates.length > 0 ? analysis.isolates.slice(0, 10).join(', ') : 'none'}

═══ MASTER SYNTHESIS (Global Intelligence) ═══
${brainBlock}
${topologyBlock ? `\n═══ GLOBAL TOPOLOGY ═══\n${topologyBlock}` : ''}
${crossDomainBlock ? `\n═══ CROSS-DOMAIN INTELLIGENCE ═══\n${crossDomainBlock}` : ''}
${landscapeBlock ? `\n═══ OPERATIONAL LANDSCAPE ═══\n${landscapeBlock}` : ''}

═══ NET SYNTHESES (Per-Type Intelligence) ═══
${netsBlock || '(no net syntheses)'}

═══ GRAPH METADATA ═══
${!isEmpty(gathered.graph.meta) ? JSON.stringify(gathered.graph.meta).slice(0, 600) : '(none)'}

Define data nodes. For each one return:
{
  "stable_id": "dn::type::suppliers" | "dn::cluster::apac-logistics" | "dn::cross::supply-demand-mismatch",
  "label": "Human-readable name",
  "description": "What this fragment represents and why it's useful — 2-3 sentences",
  "scope": "atomic|focused|composite|constellation",
  "category": "type|segment|cluster|relationship|process|pattern|risk|opportunity|anomaly|cross_domain",
  "composition": {
    "object_types": [{ "id": "type-uuid", "name": "Suppliers", "role": "core|supporting|contextual" }],
    "objects": [{ "id": "obj-uuid", "type": "Suppliers", "label": "Acme Corp", "role": "core" }],
    "relationships": [{ "source": "obj-id", "target": "obj-id", "type": "supplies_to", "role": "core" }],
    "graph_nodes": ["raw-graph-node-id"],
    "properties": ["region", "lead_time"]
  },
  "synthesis": "Dense, self-contained context (3-6 sentences). Include concrete data: quantities, patterns, names, metrics. An AI reading ONLY this should be able to work with this domain.",
  "insights": [
    { "text": "Specific insight with data", "type": "observation|risk|opportunity|anomaly", "confidence": 0.85 }
  ],
  "suggested_actions": [
    { "label": "Analyze regional distribution", "description": "Break down by region to identify concentration risks", "action_type": "analyze|export|monitor|compare" }
  ],
  "key_metrics": { "total_count": 142, "avg_risk": 0.7, "trend": "increasing" },
  "member_count": 15,
  "type_count": 2,
  "coherence": 0.85,
  "context_density": 0.8,
  "weight": 0.9,
  "tags": ["supply-chain", "risk", "apac"],
  "source_types": ["Suppliers", "Orders"],
  "related_to": [
    { "stable_id": "dn::type::orders", "relationship": "complements|depends_on|overlaps|feeds|contrasts|contains|derived_from", "weight": 0.8, "description": "Orders depend on supplier availability" }
  ]
}`,
  };
}

function parseDefineResponse(text: string): AIDefinedNode[] {
  const json = parseJson(text);

  if (json.parseError) {
    workerLogger.warn({ text: text.slice(0, 500) }, '⚠️ [DataNode] Failed to parse AI response');
    return [];
  }

  const arr = Array.isArray(json) ? json : (json.data_nodes || json.nodes || []);

  return arr.map((n: any): AIDefinedNode => ({
    stable_id: n.stable_id || `dn::unknown::${Math.random().toString(36).slice(2, 8)}`,
    label: n.label || 'Unnamed',
    description: n.description || '',
    scope: validateEnum(n.scope, ['atomic', 'focused', 'composite', 'constellation'], 'focused'),
    category: validateEnum(n.category,
      ['type', 'segment', 'cluster', 'relationship', 'process', 'pattern', 'risk', 'opportunity', 'anomaly', 'cross_domain'],
      'cluster'),
    composition: {
      object_types: (n.composition?.object_types || []).map((ot: any) => ({
        id: ot.id || '', name: ot.name || '', role: ot.role || 'core',
      })),
      objects: (n.composition?.objects || []).map((o: any) => ({
        id: o.id || '', type: o.type || '', label: o.label || '', role: o.role || 'core',
      })),
      relationships: (n.composition?.relationships || []).map((r: any) => ({
        source: r.source || '', target: r.target || '', type: r.type || '', role: r.role || 'core',
      })),
      graph_nodes: n.composition?.graph_nodes || [],
      properties: n.composition?.properties || [],
    },
    synthesis: n.synthesis || n.description || '',
    insights: (n.insights || []).map((ins: any) => ({
      text: ins.text || '', type: ins.type || 'observation', confidence: ins.confidence ?? 0.5,
    })),
    suggested_actions: (n.suggested_actions || []).map((a: any) => ({
      label: a.label || '', description: a.description || '', action_type: a.action_type || 'analyze',
    })),
    key_metrics: n.key_metrics || {},
    member_count: n.member_count ?? 0,
    type_count: n.type_count ?? 1,
    coherence: clamp(n.coherence ?? 0.5, 0, 1),
    context_density: clamp(n.context_density ?? 0.5, 0, 1),
    weight: clamp(n.weight ?? 0.5, 0, 1),
    tags: n.tags || [],
    source_types: n.source_types || n.sourceTypes || [],
    related_to: (n.related_to || []).map((r: any) => ({
      stable_id: r.stable_id || '', relationship: r.relationship || 'complements',
      weight: r.weight ?? 0.5, description: r.description || '',
    })),
  }));
}

// ============================================================================
// PHASE 4: RECONCILE — Match against existing data nodes
// ============================================================================

async function reconcile(
  nodeId: string,
  userId: string,
  newDefs: AIDefinedNode[],
): Promise<ReconcileResult> {

  // Load existing active data nodes
  const { rows: existingRows } = await workerDb.query(
    `SELECT id, stable_id, composition, generation, pinned
     FROM data_nodes
     WHERE node_id = $1 AND user_id = $2 AND status IN ('active', 'draft')`,
    [nodeId, userId],
  );

  const result: ReconcileResult = {
    toCreate: [],
    toUpdate: [],
    toDeprecate: [],
    unchanged: [],
  };

  if (existingRows.length === 0) {
    // First run — everything is new
    result.toCreate = newDefs;
    return result;
  }

  // Build a map of existing nodes
  const existingMap = new Map(existingRows.map((r: any) => [r.stable_id, r]));
  const matchedExistingIds = new Set<string>();

  for (const newDef of newDefs) {
    // ── Strategy 1: Exact stable_id match ──
    const exactMatch = existingMap.get(newDef.stable_id);
    if (exactMatch) {
      matchedExistingIds.add(exactMatch.id);
      result.toUpdate.push({
        existingId: exactMatch.id,
        existingStableId: exactMatch.stable_id,
        newDef,
      });
      continue;
    }

    // ── Strategy 2: High member overlap ──
    let bestOverlap = 0;
    let bestMatch: any = null;
    const newGraphNodes = new Set(newDef.composition.graph_nodes);

    for (const [, existing] of existingMap) {
      if (matchedExistingIds.has(existing.id)) continue;

      const existingComp = existing.composition || {};
      const existingGraphNodes = new Set<string>(existingComp.graph_nodes || []);

      if (newGraphNodes.size === 0 && existingGraphNodes.size === 0) continue;

      const intersection = [...newGraphNodes].filter(x => existingGraphNodes.has(x)).length;
      const union = new Set([...newGraphNodes, ...existingGraphNodes]).size;
      const overlap = union > 0 ? intersection / union : 0; // Jaccard similarity

      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestMatch = existing;
      }
    }

    if (bestOverlap >= CFG.OVERLAP_MATCH_THRESHOLD && bestMatch) {
      matchedExistingIds.add(bestMatch.id);
      result.toUpdate.push({
        existingId: bestMatch.id,
        existingStableId: bestMatch.stable_id,
        newDef: { ...newDef, stable_id: bestMatch.stable_id }, // preserve the old stable_id
      });
    } else {
      result.toCreate.push(newDef);
    }
  }

  // ── Unmatched existing nodes: deprecate (unless pinned) ──
  for (const existing of existingRows) {
    if (!matchedExistingIds.has(existing.id)) {
      if (existing.pinned) {
        result.unchanged.push(existing.id);
      } else {
        result.toDeprecate.push(existing.id);
      }
    }
  }

  return result;
}

// ============================================================================
// PHASE 5: RELATE — Compute inter-data-node relationships
// ============================================================================

interface ComputedEdge {
  sourceStableId: string;
  targetStableId: string;
  relationship: string;
  weight: number;
  overlapPct: number | null;
  description: string;
}

function computeRelationships(
  allNewNodes: AIDefinedNode[],
  allDefined: AIDefinedNode[],
): ComputedEdge[] {
  const edges: ComputedEdge[] = [];
  const seen = new Set<string>();

  // ── From AI-defined related_to ──
  for (const node of allDefined) {
    for (const rel of node.related_to) {
      const key = `${node.stable_id}:${rel.stable_id}:${rel.relationship}`;
      if (seen.has(key)) continue;
      seen.add(key);

      // Only include if the target actually exists in our defined set
      if (allDefined.some(d => d.stable_id === rel.stable_id)) {
        edges.push({
          sourceStableId: node.stable_id,
          targetStableId: rel.stable_id,
          relationship: rel.relationship,
          weight: rel.weight,
          overlapPct: null,
          description: rel.description,
        });
      }
    }
  }

  // ── Automatic overlap detection ──
  for (let i = 0; i < allDefined.length; i++) {
    for (let j = i + 1; j < allDefined.length; j++) {
      const a = allDefined[i];
      const b = allDefined[j];

      const aNodes = new Set(a.composition.graph_nodes);
      const bNodes = new Set(b.composition.graph_nodes);

      if (aNodes.size === 0 || bNodes.size === 0) continue;

      const intersection = [...aNodes].filter(x => bNodes.has(x)).length;
      if (intersection === 0) continue;

      const smaller = Math.min(aNodes.size, bNodes.size);
      const overlapPct = intersection / smaller;

      // Check if this pair already has an AI-defined relationship
      const aiKey1 = `${a.stable_id}:${b.stable_id}`;
      const aiKey2 = `${b.stable_id}:${a.stable_id}`;
      const hasAiRel = [...seen].some(k => k.startsWith(aiKey1) || k.startsWith(aiKey2));

      if (hasAiRel) continue;

      // containment: >90% of smaller is in larger
      if (overlapPct > 0.9) {
        const [container, contained] = aNodes.size > bNodes.size ? [a, b] : [b, a];
        const key = `${container.stable_id}:${contained.stable_id}:contains`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push({
            sourceStableId: container.stable_id,
            targetStableId: contained.stable_id,
            relationship: 'contains',
            weight: overlapPct,
            overlapPct,
            description: `${contained.label} is a subset of ${container.label}`,
          });
        }
      }
      // overlap: >30% shared
      else if (overlapPct > 0.3) {
        const key = `${a.stable_id}:${b.stable_id}:overlaps`;
        if (!seen.has(key)) {
          seen.add(key);
          edges.push({
            sourceStableId: a.stable_id,
            targetStableId: b.stable_id,
            relationship: 'overlaps',
            weight: overlapPct * 0.8,
            overlapPct,
            description: `Share ${intersection} graph nodes (${(overlapPct * 100).toFixed(0)}% overlap)`,
          });
        }
      }
    }
  }

  return edges;
}

// ============================================================================
// PHASE 6: PERSIST — Write everything in a transaction
// ============================================================================

interface PersistResult {
  nodesCreated: number;
  nodesUpdated: number;
  nodesDeprecated: number;
  edgesCreated: number;
}

async function persist(
  nodeId: string,
  userId: string,
  nodeGeneration: number,
  fingerprint: string,
  reconciled: ReconcileResult,
  edges: ComputedEdge[],
): Promise<PersistResult> {

  const result: PersistResult = { nodesCreated: 0, nodesUpdated: 0, nodesDeprecated: 0, edgesCreated: 0 };

  // We use a client from the pool for transactional consistency
  //@ts-ignore
  const client = await workerDb.connect();

  try {
    await client.query('BEGIN');

    // ── Create new data nodes ──
    for (const dn of reconciled.toCreate) {
      const { rows } = await client.query(
        `INSERT INTO data_nodes (
           node_id, user_id, stable_id, label, description,
           scope, category, composition, synthesis,
           insights, suggested_actions, key_metrics,
           member_count, type_count, coherence, context_density, weight,
           tags, source, source_node_generation, source_fingerprint,
           status, generation
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)
         RETURNING id`,
        [
          nodeId, userId, dn.stable_id, dn.label, dn.description,
          dn.scope, dn.category, JSON.stringify(dn.composition), dn.synthesis,
          JSON.stringify(dn.insights), JSON.stringify(dn.suggested_actions), JSON.stringify(dn.key_metrics),
          dn.member_count, dn.type_count, dn.coherence, dn.context_density, dn.weight,
          dn.tags, 'ai', nodeGeneration, fingerprint,
          'active', 1,
        ],
      );

      // Insert members
      if (rows[0]) {
        await insertMembers(client, rows[0].id, dn);
      }
      result.nodesCreated++;
    }

    // ── Update existing data nodes ──
    for (const upd of reconciled.toUpdate) {
      const dn = upd.newDef;
      await client.query(
        `UPDATE data_nodes SET
           label = $1, description = $2, scope = $3, category = $4,
           composition = $5, synthesis = $6, insights = $7,
           suggested_actions = $8, key_metrics = $9,
           member_count = $10, type_count = $11, coherence = $12,
           context_density = $13, weight = $14, tags = $15,
           source = CASE WHEN source = 'user' THEN 'hybrid' ELSE 'ai' END,
           source_node_generation = $16, source_fingerprint = $17,
           generation = generation + 1
         WHERE id = $18`,
        [
          dn.label, dn.description, dn.scope, dn.category,
          JSON.stringify(dn.composition), dn.synthesis, JSON.stringify(dn.insights),
          JSON.stringify(dn.suggested_actions), JSON.stringify(dn.key_metrics),
          dn.member_count, dn.type_count, dn.coherence,
          dn.context_density, dn.weight, dn.tags,
          nodeGeneration, fingerprint,
          upd.existingId,
        ],
      );

      // Re-insert members (delete old, insert new)
      await client.query(`DELETE FROM data_node_members WHERE data_node_id = $1`, [upd.existingId]);
      await insertMembers(client, upd.existingId, dn);

      result.nodesUpdated++;
    }

    // ── Deprecate unmatched ──
    if (reconciled.toDeprecate.length > 0) {
      await client.query(
        `UPDATE data_nodes SET status = 'deprecated'
         WHERE id = ANY($1::uuid[]) AND pinned = false`,
        [reconciled.toDeprecate],
      );
      result.nodesDeprecated = reconciled.toDeprecate.length;
    }

    // ── Clear old edges and insert new ones ──
    await client.query(
      `DELETE FROM data_node_edges WHERE node_id = $1`,
      [nodeId],
    );

    // Build a stable_id → UUID map for edge insertion
    const { rows: allNodeRows } = await client.query(
      `SELECT id, stable_id FROM data_nodes
       WHERE node_id = $1 AND user_id = $2 AND status = 'active'`,
      [nodeId, userId],
    );
    const stableToUuid = new Map(allNodeRows.map((r: any) => [r.stable_id, r.id]));

    for (const edge of edges) {
      const sourceUuid = stableToUuid.get(edge.sourceStableId);
      const targetUuid = stableToUuid.get(edge.targetStableId);
      if (!sourceUuid || !targetUuid) continue;
      if (sourceUuid === targetUuid) continue;

      await client.query(
        `INSERT INTO data_node_edges (
           source_id, target_id, node_id, user_id,
           relationship, weight, overlap_pct, description
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (source_id, target_id, relationship) DO UPDATE SET
           weight = EXCLUDED.weight,
           overlap_pct = EXCLUDED.overlap_pct,
           description = EXCLUDED.description`,
        [
          sourceUuid, targetUuid, nodeId, userId,
          edge.relationship, edge.weight, edge.overlapPct, edge.description,
        ],
      );
      result.edgesCreated++;
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return result;
}

async function insertMembers(client: any, dataNodeId: string, dn: AIDefinedNode): Promise<void> {
  const members: Array<{ type: string; id: string; label: string; role: string; weight: number; metadata: any }> = [];

  // Object types
  for (const ot of dn.composition.object_types) {
    members.push({
      type: 'object_type', id: ot.id, label: ot.name,
      role: ot.role || 'core', weight: 1.0,
      metadata: { name: ot.name },
    });
  }

  // Objects
  for (const obj of dn.composition.objects) {
    members.push({
      type: 'object', id: obj.id, label: obj.label,
      role: obj.role || 'core', weight: 0.8,
      metadata: { type_name: obj.type },
    });
  }

  // Relationships
  for (const rel of dn.composition.relationships) {
    members.push({
      type: 'relationship', id: `${rel.source}→${rel.target}`, label: rel.type,
      role: rel.role || 'core', weight: 0.6,
      metadata: { source: rel.source, target: rel.target, type: rel.type },
    });
  }

  // Graph nodes
  for (const gn of dn.composition.graph_nodes) {
    members.push({
      type: 'graph_node', id: gn, label: gn,
      role: 'contextual', weight: 0.4,
      metadata: {},
    });
  }

  if (members.length === 0) return;

  // Batch insert
  const values: string[] = [];
  const params: any[] = [];
  let p = 1;

  for (const m of members) {
    values.push(`($${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}, $${p++}::jsonb)`);
    params.push(dataNodeId, m.type, m.id, m.label, m.role, m.weight, JSON.stringify(m.metadata));
  }

  await client.query(
    `INSERT INTO data_node_members (data_node_id, member_type, member_id, member_label, role, weight, metadata)
     VALUES ${values.join(', ')}`,
    params,
  );
}

// ============================================================================
// HELPERS
// ============================================================================

function parseJson(text: string): any {
  let c = text.trim();
  if (c.startsWith('```')) c = c.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  try { return JSON.parse(c); } catch {}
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

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function validateEnum<T extends string>(val: any, allowed: T[], fallback: T): T {
  return allowed.includes(val) ? val : fallback;
}

function countBy<T>(arr: T[], fn: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of arr) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startDataNodeWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: createRedisConnection(),
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [DataNode] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [DataNode] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[DataNode] Worker error'));

  workerLogger.info('📦 [DataNode] Worker v2 started — 6-phase pipeline ready');
  return worker;
}

export async function stopDataNodeWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startDataNodeWorker;
