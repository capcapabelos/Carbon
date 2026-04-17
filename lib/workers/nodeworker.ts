// ═══════════════════════════════════════════════════════════════════
// lib/workers/nodeworker.ts v3.1 — THE BRAIN (aligned with datanodeworker v2)
// ═══════════════════════════════════════════════════════════════════
//
// This is the SINGLE master intelligence worker. It replaces both
// the old brainworker AND the old nodeworker.
//
// What it does:
//   1. Reads ALL nets (per-type intelligence) — syntheses + key facets
//   2. SQL pre-aggregates global stats (types, objects, links, health)
//   3. TWO AI calls max:
//      Call 1 (INTELLIGENCE): global_topology, cross_domain, system_health,
//              operational_landscape, synthesis
//      Call 2 (GRAPH): neural graph structure (nodes + edges + meta)
//   4. Persists EVERYTHING in the node table (1 row per user)
//   5. Chains → datanodeworker to define selectable fragments
//
// v3.1 changes (datanodeworker v2 alignment):
//   - Graph nodes now multi-granularity: type, segment, object, relationship, pattern
//   - Edge weights are meaningful for community detection (Label Propagation)
//   - Graph meta includes pre-computed hints for datanodeworker
//   - Node table stores intelligence facets datanodeworker reads
//   - Datanodeworker reads node.synthesis instead of brain.synthesis
//
// Token budget:
//   Call 1: ~8K in + ~8K out = ~16K (intelligence facets)
//   Call 2: ~10K in + ~12K out = ~22K (graph structure)
//   Total:  ~38K tokens/cycle for a full workspace
//
// Pipeline:
//   nets[] → nodeworker (THIS) → node table → datanodeworker → data_nodes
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
  MAX_TOKENS_INTELLIGENCE: 12_000,
  MAX_TOKENS_GRAPH: 16_000,
  CONCURRENCY: 1,
  DEBOUNCE_MS: 20_000,
  MAX_NETS: 50,
  // Per-net truncation limits (characters)
  SYNTHESIS_MAX: 500,
  FACET_MAX: 300,
  // Total input caps
  MAX_NETS_BLOCK_CHARS: 12_000,
  MAX_LINKS_BLOCK_CHARS: 2_000,
};

// ============================================================================
// TYPES
// ============================================================================

export interface NodeWorkerJobData {
  userId: string;
  triggerType: 'initial' | 'net_updated' | 'manual' | 'scheduled';
}

interface MasterHarvest {
  nets: Array<{
    objectTypeId: string;
    typeName: string;
    generation: number;
    objectCount: number;
    propertyCount: number;
    synthesis: string;
    schemaAnalysis: any;
    relationshipTopology: any;
    populationAnalysis: any;
    crossTypeContext: any;
    dataLineage: any;
  }>;

  global: {
    totalTypes: number;
    totalObjects: number;
    totalLinks: number;
    totalProperties: number;
    linkTypes: Array<{
      fromType: string;
      fromTypeId: string;
      toType: string;
      toTypeId: string;
      via: string;
      cardinality: string;
      count: number;
    }>;
    typesWithZeroObjects: string[];
    typesWithNoLinks: string[];
    oldestNetUpdate: string | null;
    newestNetUpdate: string | null;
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
    '🧠 [Node] Enqueued');
  return job.id || jobId;
}

export async function triggerNodeWeave(
  userId: string,
  reason: 'net_updated',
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
    '🧠 [Node] Starting');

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

    // ── Harvest ──
    await job.updateProgress(5);
    const harvest = await harvestAll(userId);

    if (harvest.nets.length === 0) {
      workerLogger.warn({ userId }, '🧠 [Node] No ready nets — nothing to weave');
      await workerDb.query(
        `UPDATE node SET status = 'empty', last_error = NULL WHERE id = $1`,
        [nodeId],
      );
      return;
    }

    // ── Fingerprint skip ──
    if (triggerType !== 'initial' && triggerType !== 'manual') {
      if (harvest.fingerprint === prevFingerprint) {
        workerLogger.info({ userId }, '⏭️ [Node] Fingerprint unchanged — skipping');
        await workerDb.query(
          `UPDATE node SET status = 'ready' WHERE id = $1`,
          [nodeId],
        );
        return;
      }
    }

    workerLogger.info({
      userId,
      nets: harvest.nets.length,
      objects: harvest.global.totalObjects,
      links: harvest.global.totalLinks,
    }, '📊 [Node] Processing');

    const anthropic = new Anthropic();
    const newGen = prevGen + 1;

    // ══════════════════════════════════════════════════════════════
    // CALL 1: INTELLIGENCE
    // ══════════════════════════════════════════════════════════════

    await job.updateProgress(10);

    let intelligence: Record<string, any> = {};
    try {
      intelligence = await callIntelligence(anthropic, harvest);
      workerLogger.info({ facets: Object.keys(intelligence).length },
        '🧠 [Node] Intelligence facets produced');
    } catch (err: any) {
      workerLogger.error({ err: err.message },
        '⚠️ [Node] Intelligence call failed — continuing with graph only');
    }

    await job.updateProgress(40);

    // ══════════════════════════════════════════════════════════════
    // CALL 2: GRAPH (enhanced for datanodeworker v2)
    // ══════════════════════════════════════════════════════════════

    let graphResult = { graph: { nodes: [] as any[], edges: [] as any[] }, meta: {} as any };
    try {
      graphResult = await callGraph(anthropic, harvest, intelligence);
      workerLogger.info({
        nodes: graphResult.meta.totalNodes,
        edges: graphResult.meta.totalEdges,
      }, '🕸️ [Node] Graph woven');
    } catch (err: any) {
      workerLogger.error({ err: err.message },
        '⚠️ [Node] Graph call failed');
      if (Object.keys(intelligence).length === 0) {
        throw new Error(`Both AI calls failed. Intelligence: skipped. Graph: ${err.message}`);
      }
    }

    await job.updateProgress(75);

    // ── Net snapshot ──
    const netSnapshot = {
      nets: harvest.nets.map(n => ({
        objectTypeId: n.objectTypeId,
        typeName: n.typeName,
        generation: n.generation,
        objectCount: n.objectCount,
      })),
      fusedAt: new Date().toISOString(),
      totalNets: harvest.nets.length,
    };

    // ── Persist ──
    await workerDb.query(
      `UPDATE node SET
         graph = $1::jsonb,
         graph_meta = $2::jsonb,
         synthesis = $3,
         global_topology = $4::jsonb,
         cross_domain_intelligence = $5::jsonb,
         system_health = $6::jsonb,
         operational_landscape = $7::jsonb,
         net_snapshot = $8::jsonb,
         fingerprint = $9,
         source_net_generations = $10::jsonb,
         status = 'ready',
         generation = $11,
         last_woven_at = now(),
         last_error = NULL
       WHERE id = $12`,
      [
        JSON.stringify(graphResult.graph),
        JSON.stringify(graphResult.meta),
        intelligence.synthesis || '',
        JSON.stringify(intelligence.global_topology || {}),
        JSON.stringify(intelligence.cross_domain_intelligence || {}),
        JSON.stringify(intelligence.system_health || {}),
        JSON.stringify(intelligence.operational_landscape || {}),
        JSON.stringify(netSnapshot),
        harvest.fingerprint,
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
          intelligenceFacets: Object.keys(intelligence).length,
        }),
        newGen, durationMs,
      ],
    );

    // ══════════════════════════════════════════════════════════════
    // CHAIN → DataNodeWorker
    // ══════════════════════════════════════════════════════════════
    try {
      await triggerDataNodeDefine(userId, nodeId, triggerType === 'initial' ? 'initial' : 'node_updated');
      workerLogger.info({ userId }, '🔗 [Node] Chained → DataNodeWorker');
    } catch (chainErr: any) {
      workerLogger.warn({ userId, err: chainErr.message },
        '⚠️ [Node] DataNodeWorker chain failed');
    }

    await job.updateProgress(100);
    workerLogger.info({
      userId,
      nets: harvest.nets.length,
      graphNodes: graphResult.meta.totalNodes || 0,
      graphEdges: graphResult.meta.totalEdges || 0,
      intelligenceFacets: Object.keys(intelligence).length,
      durationMs,
    }, '✅ [Node] Complete');

  } catch (err: any) {
    await workerDb.query(
      `UPDATE node SET status = 'error', last_error = $1 WHERE user_id = $2`,
      [err.message, userId],
    );
    throw err;
  }
}

// ============================================================================
// HARVEST
// ============================================================================

async function harvestAll(userId: string): Promise<MasterHarvest> {

  const { rows: netRows } = await workerDb.query(
    `SELECT n.object_type_id, ot.name AS type_name, n.generation,
            n.schema_analysis, n.relationship_topology,
            n.population_analysis, n.cross_type_context,
            n.data_lineage, n.synthesis,
            (SELECT COUNT(*)::int FROM objects o
             WHERE o.object_type_id = ot.id AND o.user_id = $1 AND o.status = 'active') AS obj_count,
            (SELECT COUNT(*)::int FROM object_type_properties otp
             WHERE otp.object_type_id = ot.id) AS prop_count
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
    propertyCount: r.prop_count,
    synthesis: r.synthesis || '',
    schemaAnalysis: r.schema_analysis || {},
    relationshipTopology: r.relationship_topology || {},
    populationAnalysis: r.population_analysis || {},
    crossTypeContext: r.cross_type_context || {},
    dataLineage: r.data_lineage || {},
  }));

  // ── Link types (now with type IDs for composition tracking) ──
  const { rows: ltRows } = await workerDb.query(
    `SELECT src.name AS from_name, src.id AS from_id,
            tgt.name AS to_name, tgt.id AS to_id,
            lt.display_name AS via, lt.cardinality,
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

  const typesWithZeroObjects = nets.filter(n => n.objectCount === 0).map(n => n.typeName);

  const connectedTypeNames = new Set<string>();
  for (const lt of ltRows) {
    connectedTypeNames.add(lt.from_name);
    connectedTypeNames.add(lt.to_name);
  }
  const typesWithNoLinks = nets
    .filter(n => !connectedTypeNames.has(n.typeName))
    .map(n => n.typeName);

  const { rows: netTimeRows } = await workerDb.query(
    `SELECT MIN(n.last_analyzed_at)::text AS oldest, MAX(n.last_analyzed_at)::text AS newest
     FROM net n WHERE n.user_id = $1 AND n.status = 'ready'`,
    [userId],
  );

  const totalLinks = ltRows.reduce((s: number, l: any) => s + l.cnt, 0);
  const totalProps = nets.reduce((s, n) => s + n.propertyCount, 0);

  const netGens = nets.map(n => `${n.objectTypeId}:${n.generation}`).sort().join(',');
  const fingerprint = `n${nets.length}|${netGens}`;

  return {
    nets,
    global: {
      totalTypes: nets.length,
      totalObjects: objRows[0]?.c || 0,
      totalLinks,
      totalProperties: totalProps,
      linkTypes: ltRows.map((l: any) => ({
        fromType: l.from_name, fromTypeId: l.from_id,
        toType: l.to_name, toTypeId: l.to_id,
        via: l.via || '?', cardinality: l.cardinality || '?',
        count: l.cnt,
      })),
      typesWithZeroObjects,
      typesWithNoLinks,
      oldestNetUpdate: netTimeRows[0]?.oldest || null,
      newestNetUpdate: netTimeRows[0]?.newest || null,
    },
    fingerprint,
  };
}

// ============================================================================
// CALL 1: INTELLIGENCE — Global facets + synthesis
// ============================================================================

async function callIntelligence(
  anthropic: Anthropic,
  h: MasterHarvest,
): Promise<Record<string, any>> {

  let netsBlock = '';
  let charCount = 0;
  for (const n of h.nets) {
    const synth = n.synthesis
      ? truncate(n.synthesis, CFG.SYNTHESIS_MAX)
      : '(pending)';
    const block = `━━ ${n.typeName} [${n.objectTypeId}] (${n.objectCount} objs, ${n.propertyCount} props) ━━\n${synth}\n`;
    if (charCount + block.length > CFG.MAX_NETS_BLOCK_CHARS) {
      netsBlock += `\n... (${h.nets.length - netsBlock.split('━━').length + 1} more types truncated)\n`;
      break;
    }
    netsBlock += block + '\n';
    charCount += block.length;
  }

  const linksBlock = h.global.linkTypes
    .map(l => `  ${l.fromType} →[${l.via}]→ ${l.toType} (${l.cardinality}, ${l.count} links)`)
    .join('\n')
    .slice(0, CFG.MAX_LINKS_BLOCK_CHARS);

  const healthBlock = [
    h.global.typesWithZeroObjects.length > 0
      ? `EMPTY TYPES: ${h.global.typesWithZeroObjects.join(', ')}`
      : null,
    h.global.typesWithNoLinks.length > 0
      ? `ISOLATED TYPES (no links): ${h.global.typesWithNoLinks.join(', ')}`
      : null,
  ].filter(Boolean).join('\n');

  const system = `You are the supreme analytical intelligence. You fuse individual data type analyses into a unified understanding of a user's entire data operation.

Respond with a SINGLE JSON object containing these keys:
"global_topology", "cross_domain_intelligence", "system_health", "operational_landscape", "synthesis"

For "synthesis", the value is a plain text string (4-6 paragraphs), not JSON.
No markdown backticks. No text outside the JSON. Match the data's language.`;

  const user = `WORKSPACE: ${h.global.totalTypes} types, ${h.global.totalObjects} objects, ${h.global.totalLinks} links, ${h.global.totalProperties} properties

TYPE SYNTHESES:
${netsBlock}

RELATIONSHIPS (${h.global.linkTypes.length}):
${linksBlock || '(none)'}

${healthBlock ? `HEALTH INDICATORS:\n${healthBlock}` : ''}

Produce:
{
  "global_topology": {
    "types": [{"name","typeId","objectCount","role":"hub|leaf|bridge","centrality":0-1}],
    "relationships": [{"from","to","via","count","strength":"strong|moderate|weak","direction":"upstream|downstream|lateral"}],
    "clusters": [{"name","types":[],"description"}],
    "architecture": "overall pattern description",
    "criticalPaths": ["path1", "path2"]
  },
  "cross_domain_intelligence": {
    "crossPatterns": [{"description","types":[],"confidence":0-1,"significance":"low|medium|high"}],
    "cascadeRisks": [{"trigger","cascade","severity"}],
    "businessProcesses": [{"name","flow","bottleneck"}],
    "emergentInsights": ["insight1"]
  },
  "system_health": {
    "overallHealth": 0-1,
    "typeHealth": [{"name","health":0-1,"issues":[]}],
    "dataGaps": [{"description","impact","priority":"low|medium|high"}],
    "recommendations": ["rec1"]
  },
  "operational_landscape": {
    "domain": "inferred domain",
    "scale": "description",
    "operationalProfile": {"primaryActivity","keyEntities":[],"riskFactors":[]},
    "maturityAssessment": {"score":0-1,"description","missingCapabilities":[]}
  },
  "synthesis": "THE master narrative. 4-6 paragraphs. Dense, comprehensive. Every type, every relationship, patterns, health, opportunities. This is the digital twin in prose."
}`;

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS_INTELLIGENCE,
    system,
    messages: [{ role: 'user', content: user }],
  });

  const text = res.content.find(b => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('Empty intelligence response');

  return parseJson(text.text);
}

// ============================================================================
// CALL 2: GRAPH — Neural network structure (v3.1: multi-granularity)
// ============================================================================

async function callGraph(
  anthropic: Anthropic,
  h: MasterHarvest,
  intelligence: Record<string, any>,
): Promise<{ graph: any; meta: any }> {

  // ── Build enriched net blocks ──
  let netsBlock = '';
  let charCount = 0;
  for (const n of h.nets) {
    const parts = [`━━ ${n.typeName} [${n.objectTypeId}] (${n.objectCount} objects) ━━`];

    if (n.synthesis) parts.push(truncate(n.synthesis, 300));

    if (!isEmpty(n.populationAnalysis)) {
      const pop = n.populationAnalysis;
      if (pop.segments) parts.push(`SEGMENTS: ${truncJson(pop.segments, CFG.FACET_MAX)}`);
      if (pop.anomalies) parts.push(`ANOMALIES: ${truncJson(pop.anomalies, 200)}`);
    }

    if (!isEmpty(n.relationshipTopology)) {
      parts.push(`RELATIONSHIPS: ${truncJson(n.relationshipTopology, CFG.FACET_MAX)}`);
    }

    if (!isEmpty(n.crossTypeContext)) {
      parts.push(`CROSS-TYPE: ${truncJson(n.crossTypeContext, 200)}`);
    }

    const block = parts.join('\n');
    if (charCount + block.length > CFG.MAX_NETS_BLOCK_CHARS) {
      netsBlock += `\n... (${h.nets.length} types total, some truncated)\n`;
      break;
    }
    netsBlock += block + '\n\n';
    charCount += block.length;
  }

  const intelligenceContext = intelligence.synthesis
    ? `GLOBAL INTELLIGENCE:\n${truncate(intelligence.synthesis as string, 600)}`
    : '';

  const topologyContext = intelligence.global_topology
    ? `TOPOLOGY: ${truncJson(intelligence.global_topology, 400)}`
    : '';

  const linksBlock = h.global.linkTypes
    .map(l => `  ${l.fromType} [${l.fromTypeId}] →[${l.via}]→ ${l.toType} [${l.toTypeId}] (${l.count})`)
    .join('\n')
    .slice(0, CFG.MAX_LINKS_BLOCK_CHARS);

  const system = `You are a neural graph architect. You receive per-type intelligence (nets) plus a global intelligence summary, and weave them into a structured graph.

CRITICAL: This graph will be consumed by a datanodeworker that runs COMPUTATIONAL GRAPH ANALYSIS (community detection via Label Propagation, hub identification via degree/betweenness centrality, bridge detection). Your graph structure directly determines the quality of that analysis.

This means:
1. Edge WEIGHTS matter — they drive community detection. Use 0.8-1.0 for strong relationships (structural, same-domain), 0.4-0.7 for moderate (cross-domain, semantic), 0.1-0.3 for weak (contextual, inferred).
2. NODE GRANULARITY matters — don't only produce type-level nodes. Include segments, patterns, processes at the level that creates meaningful communities.
3. CONNECTIVITY matters — every node must have edges. Isolated nodes are useless. But don't over-connect: meaningless edges hurt community detection.

Produce a SINGLE JSON object:
{
  "nodes": [...],
  "edges": [...],
  "meta": {...}
}

NODE TYPES (MULTI-GRANULARITY):
- "primary": 1 per object type. The structural backbone. ID: "primary::{TypeName}"
  Properties MUST include: { "objectTypeId": "uuid", "objectCount": N, "centrality": 0-1, "description": "...", "sourceTypes": ["TypeName"] }

- "segment": Named subsets within a type. ID: "segment::{TypeName}::{slug}"
  Example: "segment::Orders::overdue", "segment::Suppliers::apac-region"
  Properties: { "parentType": "TypeName", "parentTypeId": "uuid", "estimatedCount": N, "filterDescription": "...", "description": "..." }

- "pattern": Recurring patterns or trends. ID: "pattern::{slug}"
  Properties: { "description": "...", "sourceTypes": ["..."], "confidence": 0-1, "impact": "low|medium|high" }

- "risk": Identified risks or vulnerabilities. ID: "risk::{slug}"
  Properties: { "description": "...", "severity": "low|medium|high|critical", "sourceTypes": ["..."], "affectedEntities": N }

- "process": Business processes or flows. ID: "process::{slug}"
  Properties: { "description": "...", "steps": ["TypeA", "TypeB", "TypeC"], "sourceTypes": ["..."], "bottleneck": "..." }

- "cross": Cross-domain patterns spanning 2+ types. ID: "cross::{slug}"
  Properties: { "description": "...", "sourceTypes": ["TypeA", "TypeB"], "significance": "low|medium|high" }

- "relationship": Significant relationship patterns. ID: "rel::{slug}"
  Properties: { "description": "...", "fromType": "...", "toType": "...", "count": N }

EDGE TYPES:
- "structural": Type-to-type or type-to-segment links (backbone). Weight: 0.7-1.0
- "semantic": Meaning-based connections (shared themes, similar patterns). Weight: 0.4-0.7
- "causal": A causes/triggers B. Weight: 0.6-0.9
- "temporal": Time-sequenced relationship. Weight: 0.5-0.8
- "dependency": A requires B. Weight: 0.7-0.9
- "contextual": Loose association. Weight: 0.1-0.3

RULES:
- 1 primary node per object type (structural backbone)
- 3-8 derived nodes per type (segments, patterns, risks, processes) depending on data richness
- At least 1 cross-domain node if 2+ types exist
- Every node MUST have at least 1 edge
- Primary nodes should be densely connected (they're the backbone)
- Segments should connect to their parent primary with high weight
- Cross-domain nodes should bridge communities
- Include type IDs (objectTypeId) in properties when available — the datanodeworker needs them for composition tracking
- Match the language of the data
- No markdown backticks. No text outside the JSON.`;

  const user = `WORKSPACE: ${h.global.totalTypes} types, ${h.global.totalObjects} objects, ${h.global.totalLinks} links

${intelligenceContext}
${topologyContext}

═══ NETS (Per-Type Intelligence) ═══
${netsBlock}

═══ RELATIONSHIPS ═══
${linksBlock || '(none)'}

Weave the neural graph. Aim for:
- ${h.nets.length} primary nodes (1 per type)
- ${h.nets.length * 4}-${h.nets.length * 8} derived nodes (segments, patterns, risks, processes)
- ${Math.max(1, Math.floor(h.nets.length / 2))}+ cross-domain nodes
- Enough edges that community detection finds meaningful clusters

{
  "nodes": [
    {
      "id": "primary::TypeName",
      "label": "Human-readable name",
      "type": "primary|segment|pattern|risk|process|cross|relationship",
      "properties": {
        "objectTypeId": "uuid-from-net",
        "objectCount": 142,
        "centrality": 0.87,
        "description": "1-2 sentences",
        "sourceTypes": ["TypeName"],
        "insights": ["key insight"]
      }
    }
  ],
  "edges": [
    {
      "id": "e::source-id::target-id",
      "source": "node-id",
      "target": "node-id",
      "label": "relationship description",
      "type": "structural|semantic|causal|temporal|dependency|contextual",
      "weight": 0.8
    }
  ],
  "meta": {
    "totalNodes": N,
    "totalEdges": N,
    "topology": "Description of overall structure",
    "density": 0.34,
    "hubs": ["most connected node ids"],
    "bridges": ["nodes connecting different clusters"],
    "clusters": [
      {
        "name": "cluster name",
        "nodeIds": ["node-id-1", "node-id-2"],
        "cohesion": 0.8,
        "description": "what this cluster represents"
      }
    ],
    "typeMap": {
      "TypeName": { "typeId": "uuid", "primaryNodeId": "primary::TypeName", "objectCount": N }
    }
  }
}`;

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS_GRAPH,
    system,
    messages: [{ role: 'user', content: user }],
  });

  const text = res.content.find(b => b.type === 'text');
  if (!text || text.type !== 'text') throw new Error('Empty graph response');

  const json = parseJson(text.text);
  if (json.parseError) {
    workerLogger.warn({ text: (text.text).slice(0, 300) }, '⚠️ [Node] Graph parse failed');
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

function truncJson(obj: any, max: number): string {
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
    workerLogger.info({ jobId: job.id }, '✅ [Node] Complete'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [Node] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[Node] Worker error'));

  workerLogger.info('🧠 [Node] Worker v3.1 started — aligned with datanodeworker v2');
  return worker;
}

export async function stopNodeWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNodeWorker;
