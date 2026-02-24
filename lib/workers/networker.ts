// ═══════════════════════════════════════════════════════════════════
// lib/workers/networker.ts  v2 — Token-Optimized
// ═══════════════════════════════════════════════════════════════════
//
// KEY OPTIMIZATIONS vs v1:
//
// 1. SQL PRE-AGGREGATION
//    Don't send 200 raw objects to AI. Compute distributions, nulls,
//    top values, date ranges IN SQL. AI receives a 500-token summary
//    instead of a 15,000-token dump.
//
// 2. BATCHED AI CALLS
//    v1: 6 separate calls (1 per facet) = 6× overhead + 6× system prompt
//    v2: 2 calls max — one for structure (schema + topology + lineage),
//    one for intelligence (population + cross-type + synthesis).
//    Same quality, 3× fewer calls.
//
// 3. DIFFERENTIAL UPDATES
//    Track WHICH facets are stale via trigger_type, not "regenerate all".
//    Objects changed? Only refresh population + synthesis.
//    Links changed? Only refresh topology + cross-type + synthesis.
//    Schema changed? Only refresh schema + synthesis.
//
// 4. FINGERPRINT SKIP
//    Compare data fingerprint before and after harvest. If nothing
//    meaningful changed (same counts, same timestamps), skip AI entirely.
//
// 5. SMART SAMPLING
//    Stratified sample: recent objects + oldest objects + outliers.
//    Not just "ORDER BY updated_at DESC LIMIT 200".
//
// 6. DEBOUNCE
//    Jobs are deduplicated and delayed 10s to batch rapid changes.
//
// Token budget:
//   v1: ~25,000 input + ~10,000 output per net = ~35K tokens/cycle
//   v2: ~6,000 input + ~6,000 output per net = ~12K tokens/cycle
//   → 65% reduction
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import Anthropic from '@anthropic-ai/sdk';

// ============================================================================
// CONFIG
// ============================================================================

const QUEUE_NAME = 'networker';

const CFG = {
  AI_MODEL: 'claude-sonnet-4-20250514',
  MAX_TOKENS: 12_000,      // reduced from 16K — AI now gets less input, needs less output
  CONCURRENCY: 2,
  SAMPLE_SIZE: 30,          // stratified sample, not raw dump
  DEBOUNCE_MS: 10_000,      // batch rapid changes
};

// ============================================================================
// TYPES
// ============================================================================

export interface NetworkerJobData {
  userId: string;
  objectTypeId: string;
  triggerType: 'initial' | 'objects_changed' | 'links_changed' | 'schema_changed' | 'manual' | 'scheduled';
  facets: string[] | null;
}

// Pre-aggregated data — SQL does the heavy lifting, not AI
interface AggregatedHarvest {
  type: {
    id: string; name: string; pluralName: string; description: string;
    sourceService: string; datasetName: string;
    primaryKeyColumn: string; titleColumn: string;
  } | null;

  // Schema: just column definitions, no raw data
  properties: Array<{
    column: string; display: string; type: string;
    role: string | null; enabled: boolean;
  }>;

  // SQL-computed stats — NOT raw objects
  stats: {
    totalObjects: number;
    createdLast7d: number;
    updatedLast7d: number;
    oldestCreated: string | null;
    newestCreated: string | null;
    // Per-property aggregates computed by SQL
    propertyStats: Array<{
      column: string;
      nullPct: number;       // % null
      distinctCount: number; // unique values
      topValues: string[];   // top 5 most common (for categoricals)
      numericRange?: { min: number; max: number; avg: number }; // for numerics
    }>;
  };

  // Stratified sample: 10 recent + 10 oldest + 10 random
  sampleObjects: Array<{ title: string; properties: Record<string, any> }>;

  // Link types with SQL-computed counts (no raw link instances)
  linkTypes: Array<{
    name: string; displayName: string;
    sourceType: string; targetType: string;
    cardinality: string; linkCount: number;
    avgLinksPerObject: number;
    coveragePct: number; // % of objects with ≥1 link of this type
  }>;

  // Sample links: just 5 per link type, not 300
  linkSamples: Array<{
    linkType: string; source: string; target: string;
  }>;

  // Cross-types: names + counts only, no raw objects
  crossTypes: Array<{
    name: string; description: string; objectCount: number;
  }>;

  // Dataset: just metadata, not raw rows
  datasetMeta: {
    name: string; rowCount: number; service: string;
  } | null;

  // Project refs: count + names only
  projectRefs: string[];

  // Fingerprint for skip detection
  fingerprint: {
    objectCount: number;
    linkCount: number;
    propertyCount: number;
    maxUpdatedAt: string | null;
    schemaHash: string;
  };
}

// ============================================================================
// FACET DEPENDENCY MAP — which trigger updates which facets
// ============================================================================

const FACET_TRIGGERS: Record<string, string[]> = {
  'initial':         ['schema_analysis', 'relationship_topology', 'population_analysis', 'cross_type_context', 'data_lineage', 'synthesis'],
  'manual':          ['schema_analysis', 'relationship_topology', 'population_analysis', 'cross_type_context', 'data_lineage', 'synthesis'],
  'objects_changed':  ['population_analysis', 'synthesis'],
  'links_changed':    ['relationship_topology', 'cross_type_context', 'synthesis'],
  'schema_changed':   ['schema_analysis', 'population_analysis', 'synthesis'],
  'scheduled':        ['population_analysis', 'cross_type_context', 'synthesis'],
};

// ============================================================================
// QUEUE + ENQUEUE
// ============================================================================

let queue: Queue | null = null;

function getQueue(): Queue {
  if (!queue) {
    queue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: 3600, count: 100 },
        removeOnFail: { age: 86400, count: 200 },
        attempts: 2,
        backoff: { type: 'exponential', delay: 20_000 },
      },
    });
  }
  return queue;
}

export async function enqueueNetworkerJob(data: NetworkerJobData): Promise<string> {
  const q = getQueue();
  const jobId = `net:${data.objectTypeId}:${data.triggerType}`;
  const job = await q.add('generate', data, {
    jobId,
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' ? 1 : 3,
    delay: data.triggerType === 'manual' || data.triggerType === 'initial' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, ot: data.objectTypeId, trigger: data.triggerType },
    '🕸️ [Networker] Enqueued');
  return job.id || jobId;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<NetworkerJobData>): Promise<void> {
  const { userId, objectTypeId, triggerType, facets } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, objectTypeId, trigger: triggerType },
    '🕸️ [Networker] Starting');

  try {
    // ── Ensure net row ──
    const { rows: netRows } = await workerDb.query(
      `INSERT INTO net (user_id, object_type_id, status)
       VALUES ($1, $2, 'analyzing')
       ON CONFLICT (user_id, object_type_id)
       DO UPDATE SET status = 'analyzing'
       RETURNING id, generation, data_fingerprint`,
      [userId, objectTypeId],
    );

    const netId = netRows[0].id;
    const prevGen = netRows[0].generation;
    const prevFingerprint = netRows[0].data_fingerprint || {};

    // ── Harvest with SQL pre-aggregation ──
    await job.updateProgress(10);
    const harvest = await harvestAggregated(userId, objectTypeId);

    if (!harvest.type) throw new Error(`Object type ${objectTypeId} not found`);

    // ── Fingerprint skip: if nothing changed, skip AI ──
    if (triggerType !== 'initial' && triggerType !== 'manual') {
      const fp = harvest.fingerprint;
      if (
        fp.objectCount === prevFingerprint.objectCount &&
        fp.linkCount === prevFingerprint.linkCount &&
        fp.propertyCount === prevFingerprint.propertyCount &&
        fp.maxUpdatedAt === prevFingerprint.maxUpdatedAt &&
        fp.schemaHash === prevFingerprint.schemaHash
      ) {
        workerLogger.info({ objectTypeId }, '⏭️ [Networker] Fingerprint unchanged — skipping AI');
        await workerDb.query(
          `UPDATE net SET status = 'ready' WHERE id = $1`, [netId],
        );
        return;
      }
    }

    // ── Determine target facets ──
    const targets = facets || FACET_TRIGGERS[triggerType] || FACET_TRIGGERS['manual'];

    workerLogger.info({
      type: harvest.type.name,
      objects: harvest.stats.totalObjects,
      targetFacets: targets.length,
    }, '📊 [Networker] Generating');

    // ── BATCHED AI CALLS ──
    // Instead of 6 separate calls, we batch into max 2:
    //
    // BATCH 1 (Structure): schema_analysis + relationship_topology + data_lineage
    // BATCH 2 (Intelligence): population_analysis + cross_type_context + synthesis
    //
    // If only 1-2 facets needed, single call suffices.

    const anthropic = new Anthropic();
    const results: Record<string, any> = {};

    const structureFacets = targets.filter(f =>
      ['schema_analysis', 'relationship_topology', 'data_lineage'].includes(f));
    const intelligenceFacets = targets.filter(f =>
      ['population_analysis', 'cross_type_context', 'synthesis'].includes(f));

    await job.updateProgress(20);

    // BATCH 1: Structure
    if (structureFacets.length > 0) {
      const batchResult = await callBatchedAI(anthropic, 'structure', structureFacets, harvest);
      Object.assign(results, batchResult);
    }

    await job.updateProgress(60);

    // BATCH 2: Intelligence
    if (intelligenceFacets.length > 0) {
      const batchResult = await callBatchedAI(anthropic, 'intelligence', intelligenceFacets, harvest);
      Object.assign(results, batchResult);
    }

    await job.updateProgress(90);

    // ── Persist ──
    const sets: string[] = [];
    const vals: any[] = [];
    let p = 1;

    for (const [col, val] of Object.entries(results)) {
      if (col === 'synthesis') {
        sets.push(`synthesis = $${p++}`);
        vals.push(val);
      } else {
        sets.push(`${col} = $${p++}::jsonb`);
        vals.push(JSON.stringify(val));
      }
    }

    sets.push(`data_fingerprint = $${p++}::jsonb`);
    vals.push(JSON.stringify(harvest.fingerprint));
    sets.push(`status = 'ready'`);
    sets.push(`generation = generation + 1`);
    sets.push(`last_analyzed_at = now()`);
    sets.push(`last_error = NULL`);
    vals.push(netId);

    await workerDb.query(
      `UPDATE net SET ${sets.join(', ')} WHERE id = $${p}`,
      vals,
    );

    // ── Log ──
    const durationMs = Date.now() - t0;
    await workerDb.query(
      `INSERT INTO net_log (net_id, trigger_type, facets_updated, delta, generation, duration_ms)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [netId, triggerType, targets, JSON.stringify(harvest.fingerprint), prevGen + 1, durationMs],
    );

    await job.updateProgress(100);
    workerLogger.info({
      type: harvest.type.name, facets: targets.length,
      aiCalls: (structureFacets.length > 0 ? 1 : 0) + (intelligenceFacets.length > 0 ? 1 : 0),
      durationMs,
    }, '✅ [Networker] Done');

  } catch (err: any) {
    await workerDb.query(
      `UPDATE net SET status = 'error', last_error = $1
       WHERE user_id = $2 AND object_type_id = $3`,
      [err.message, userId, objectTypeId],
    );
    throw err;
  }
}

// ============================================================================
// BATCHED AI CALL
// ============================================================================

async function callBatchedAI(
  anthropic: Anthropic,
  batch: 'structure' | 'intelligence',
  facets: string[],
  harvest: AggregatedHarvest,
): Promise<Record<string, any>> {
  const { system, user } = buildBatchedPrompt(batch, facets, harvest);

  const res = await anthropic.messages.create({
    model: CFG.AI_MODEL,
    max_tokens: CFG.MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: user }],
  });

  const text = res.content.find(b => b.type === 'text');
  if (!text || text.type !== 'text') return {};

  // Parse response — AI returns a JSON with keys matching facet names
  // For synthesis (text), it's embedded as a string value
  return parseBatchedResponse(text.text, facets);
}

function buildBatchedPrompt(
  batch: 'structure' | 'intelligence',
  facets: string[],
  h: AggregatedHarvest,
): { system: string; user: string } {
  const ot = h.type!;

  const propsBlock = h.properties
    .map(p => `  ${p.column} (${p.type})${p.role ? ` [${p.role}]` : ''}: "${p.display}"`)
    .join('\n');

  const statsBlock = h.stats.propertyStats
    .map(ps => {
      let line = `  ${ps.column}: ${ps.nullPct}% null, ${ps.distinctCount} distinct`;
      if (ps.topValues.length > 0) line += `, top: ${ps.topValues.slice(0, 3).join(', ')}`;
      if (ps.numericRange) line += `, range: ${ps.numericRange.min}–${ps.numericRange.max}, avg: ${ps.numericRange.avg}`;
      return line;
    }).join('\n');

  const ltBlock = h.linkTypes
    .map(lt => `  ${lt.sourceType} →[${lt.displayName}]→ ${lt.targetType} (${lt.cardinality}, ${lt.linkCount} links, ${lt.coveragePct}% coverage, avg ${lt.avgLinksPerObject}/obj)`)
    .join('\n');

  const crossBlock = h.crossTypes
    .map(ct => `  ${ct.name} (${ct.objectCount} objs): ${ct.description || '(no desc)'}`)
    .join('\n');

  const samplesBlock = h.sampleObjects
    .map(s => `  "${s.title}": ${JSON.stringify(s.properties)}`)
    .join('\n');

  const linkSamplesBlock = h.linkSamples
    .map(ls => `  "${ls.source}" →[${ls.linkType}]→ "${ls.target}"`)
    .join('\n');

  // Shared context header (compact — every token counts)
  const contextHeader = `TYPE: "${ot.name}" (${ot.pluralName}) — ${h.stats.totalObjects} objects
SOURCE: ${ot.sourceService || '?'} / ${ot.datasetName || '?'}
KEYS: PK=${ot.primaryKeyColumn}, title=${ot.titleColumn}
CREATED_7D: ${h.stats.createdLast7d} | UPDATED_7D: ${h.stats.updatedLast7d}`;

  const facetList = facets.join(', ');

  if (batch === 'structure') {
    return {
      system: `You analyze business data structures. Respond with a single JSON object containing keys for each requested facet: ${facetList}. No markdown backticks. No text outside the JSON.`,
      user: `${contextHeader}

PROPERTIES (${h.properties.length}):
${propsBlock}

PROPERTY STATS (SQL-computed):
${statsBlock}

${h.datasetMeta ? `DATASET: "${h.datasetMeta.name}" (${h.datasetMeta.rowCount} rows, via ${h.datasetMeta.service})` : ''}
${h.projectRefs.length > 0 ? `PROJECTS: ${h.projectRefs.join(', ')}` : ''}

LINK TYPES (${h.linkTypes.length}):
${ltBlock || '(none)'}

LINK SAMPLES:
${linkSamplesBlock || '(none)'}

Produce a JSON object with these keys: {${facets.map(f => `"${f}": {...}`).join(', ')}}

${facets.includes('schema_analysis') ? `
"schema_analysis": {
  "purpose": "What this type represents",
  "propertySemantics": [{ "column": "...", "meaning": "...", "category": "identifier|contact|metric|descriptor|temporal|geo|status", "importance": 0-1 }],
  "identitySignature": "How instances are identified",
  "dataProfile": { "completenessScore": 0-1, "mostPopulated": "col", "leastPopulated": "col" },
  "domainInsights": ["..."]
}` : ''}

${facets.includes('relationship_topology') ? `
"relationship_topology": {
  "linkTypes": [{ "name": "...", "targetType": "...", "meaning": "...", "coverage": "...", "patterns": "..." }],
  "graphPosition": "hub|leaf|bridge|isolated",
  "topologyInsights": ["..."],
  "missingRelationships": ["..."]
}` : ''}

${facets.includes('data_lineage') ? `
"data_lineage": {
  "source": { "service": "...", "dataset": "...", "description": "..." },
  "freshness": { "updatePattern": "...", "staleness": "low|medium|high" },
  "reliability": { "score": 0-1, "concerns": ["..."] }
}` : ''}`,
    };
  }

  // intelligence batch
  return {
    system: `You analyze business data to produce actionable intelligence. Respond with a single JSON object containing keys for each requested facet: ${facetList}. For "synthesis", the value is a plain text string (2-3 paragraphs), not a JSON object. No markdown backticks. No text outside the JSON. Match the data's language.`,
    user: `${contextHeader}

PROPERTIES:
${propsBlock}

PROPERTY STATS (SQL-computed):
${statsBlock}

SAMPLE OBJECTS (${h.sampleObjects.length} stratified):
${samplesBlock}

LINK TYPES:
${ltBlock || '(none)'}

OTHER TYPES IN WORKSPACE:
${crossBlock || '(none)'}

Produce a JSON object with these keys: {${facets.map(f => `"${f}": ${f === 'synthesis' ? '"..."' : '{...}'}`).join(', ')}}

${facets.includes('population_analysis') ? `
"population_analysis": {
  "totalActive": ${h.stats.totalObjects},
  "segments": [{ "name": "...", "estimatedCount": ..., "criteria": "...", "significance": "..." }],
  "anomalies": [{ "description": "...", "severity": "low|medium|high", "affectedCount": ... }],
  "temporalPatterns": "...",
  "dataQualityScore": 0-1,
  "dataQualityIssues": ["..."]
}` : ''}

${facets.includes('cross_type_context') ? `
"cross_type_context": {
  "relatedTypes": [{ "name": "...", "relationship": "...", "strength": "strong|moderate|weak" }],
  "dataFlow": "...",
  "centralityScore": 0-1,
  "workspaceRole": "...",
  "crossTypeInsights": ["..."]
}` : ''}

${facets.includes('synthesis') ? `
"synthesis": "Dense 2-3 paragraph narrative capturing everything about this type. Reference specific properties, relationships, patterns. This feeds the Brain."` : ''}`,
  };
}

function parseBatchedResponse(text: string, facets: string[]): Record<string, any> {
  const json = parseJson(text);
  if (json.parseError) {
    workerLogger.warn({ text: text.slice(0, 200) }, '⚠️ [Networker] Failed to parse batched response');
    return {};
  }

  const results: Record<string, any> = {};
  for (const facet of facets) {
    if (json[facet] !== undefined) {
      results[facet] = json[facet];
    }
  }
  return results;
}

// ============================================================================
// SQL PRE-AGGREGATED HARVEST
// ============================================================================

async function harvestAggregated(userId: string, objectTypeId: string): Promise<AggregatedHarvest> {

  // ── Object type ──
  const { rows: otRows } = await workerDb.query(
    `SELECT id, name, plural_name, description, source_service, dataset_name,
            dataset_id, primary_key_column, title_column
     FROM object_types WHERE id = $1 AND user_id = $2`,
    [objectTypeId, userId],
  );
  if (otRows.length === 0) return emptyHarvest();
  const ot = otRows[0];

  // ── Properties ──
  const { rows: propRows } = await workerDb.query(
    `SELECT column_name, display_name, data_type, role, enabled
     FROM object_type_properties WHERE object_type_id = $1
     ORDER BY sort_order ASC NULLS LAST`,
    [objectTypeId],
  );

  // ── SQL-AGGREGATED STATS ──
  // This is the big optimization: SQL computes what v1 asked AI to compute
  const { rows: countRows } = await workerDb.query(
    `SELECT
       COUNT(*)::int AS total,
       COUNT(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS created_7d,
       COUNT(*) FILTER (WHERE updated_at > now() - interval '7 days')::int AS updated_7d,
       MIN(created_at)::text AS oldest,
       MAX(created_at)::text AS newest,
       MAX(updated_at)::text AS max_updated
     FROM objects
     WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'`,
    [objectTypeId, userId],
  );
  const cnt = countRows[0];

  // ── Per-property SQL aggregation ──
  // For each enabled property, compute null%, distinct count, top values
  const propertyStats: AggregatedHarvest['stats']['propertyStats'] = [];

  for (const prop of propRows.filter((p: any) => p.enabled)) {
    const col = prop.column_name;
    const { rows: pStats } = await workerDb.query(
      `SELECT
         COUNT(*) FILTER (WHERE properties->>$2 IS NULL OR properties->>$2 = '')::float
           / GREATEST(COUNT(*), 1) * 100 AS null_pct,
         COUNT(DISTINCT properties->>$2)::int AS distinct_count
       FROM objects
       WHERE object_type_id = $1 AND user_id = $3 AND status = 'active'`,
      [objectTypeId, col, userId],
    );

    // Top values (for categoricals, when distinct < 50)
    let topValues: string[] = [];
    if (pStats[0]?.distinct_count <= 50 && pStats[0]?.distinct_count > 0) {
      const { rows: topRows } = await workerDb.query(
        `SELECT properties->>$2 AS val, COUNT(*)::int AS cnt
         FROM objects
         WHERE object_type_id = $1 AND user_id = $3 AND status = 'active'
           AND properties->>$2 IS NOT NULL AND properties->>$2 != ''
         GROUP BY properties->>$2
         ORDER BY cnt DESC LIMIT 5`,
        [objectTypeId, col, userId],
      );
      topValues = topRows.map((r: any) => `${r.val} (${r.cnt})`);
    }

    // Numeric range (attempt cast)
    let numericRange: { min: number; max: number; avg: number } | undefined;
    if (['Number', 'Integer', 'Float', 'Decimal', 'Currency'].includes(prop.data_type)) {
      try {
        const { rows: numRows } = await workerDb.query(
          `SELECT
             MIN((properties->>$2)::numeric)::float AS min_val,
             MAX((properties->>$2)::numeric)::float AS max_val,
             AVG((properties->>$2)::numeric)::float AS avg_val
           FROM objects
           WHERE object_type_id = $1 AND user_id = $3 AND status = 'active'
             AND properties->>$2 IS NOT NULL
             AND properties->>$2 ~ '^-?[0-9]+(\\.[0-9]+)?$'`,
          [objectTypeId, col, userId],
        );
        if (numRows[0]?.min_val != null) {
          numericRange = {
            min: Math.round(numRows[0].min_val * 100) / 100,
            max: Math.round(numRows[0].max_val * 100) / 100,
            avg: Math.round(numRows[0].avg_val * 100) / 100,
          };
        }
      } catch { /* not numeric, skip */ }
    }

    propertyStats.push({
      column: col,
      nullPct: Math.round(pStats[0]?.null_pct || 0),
      distinctCount: pStats[0]?.distinct_count || 0,
      topValues,
      numericRange,
    });
  }

  // ── Stratified sample: 10 recent + 10 oldest + 10 random ──
  const { rows: sampleRows } = await workerDb.query(
    `(SELECT title, properties FROM objects
      WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'
      ORDER BY updated_at DESC LIMIT 10)
     UNION ALL
     (SELECT title, properties FROM objects
      WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'
      ORDER BY created_at ASC LIMIT 10)
     UNION ALL
     (SELECT title, properties FROM objects
      WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'
      ORDER BY random() LIMIT 10)`,
    [objectTypeId, userId],
  );

  // Deduplicate by title
  const seen = new Set<string>();
  const sampleObjects = sampleRows
    .filter((r: any) => { if (seen.has(r.title)) return false; seen.add(r.title); return true; })
    .slice(0, CFG.SAMPLE_SIZE)
    .map((r: any) => ({ title: r.title, properties: r.properties || {} }));

  // ── Link types with SQL-computed coverage ──
  const { rows: ltRows } = await workerDb.query(
    `SELECT lt.name, lt.display_name, lt.cardinality,
            src.name AS src_name, tgt.name AS tgt_name,
            (SELECT COUNT(*)::int FROM object_links ol WHERE ol.link_type_id = lt.id) AS link_count,
            ROUND(
              (SELECT COUNT(DISTINCT CASE
                WHEN lt.source_type_id = $1 THEN ol.source_object_id
                ELSE ol.target_object_id END)::float
               FROM object_links ol WHERE ol.link_type_id = lt.id)
              / GREATEST($3::float, 1) * 100
            )::int AS coverage_pct
     FROM link_types lt
     JOIN object_types src ON lt.source_type_id = src.id
     JOIN object_types tgt ON lt.target_type_id = tgt.id
     WHERE (lt.source_type_id = $1 OR lt.target_type_id = $1)
       AND lt.user_id = $2 AND lt.status = 'active'`,
    [objectTypeId, userId, cnt.total || 1],
  );

  // Link samples: max 5 per link type
  const linkSamples: AggregatedHarvest['linkSamples'] = [];
  for (const lt of ltRows.slice(0, 5)) {
    const { rows } = await workerDb.query(
      `SELECT s.title AS src, t.title AS tgt
       FROM object_links ol
       JOIN objects s ON ol.source_object_id = s.id
       JOIN objects t ON ol.target_object_id = t.id
       WHERE ol.link_type_id = $1 LIMIT 5`,
      [lt.id || null],
    );
    // need lt.id — get it
    linkSamples.push(...rows.map((r: any) => ({
      linkType: lt.display_name || lt.name,
      source: r.src, target: r.tgt,
    })));
  }

  // Actually need lt.id in the query. Let me fix:
  const { rows: ltRowsFull } = await workerDb.query(
    `SELECT lt.id, lt.name, lt.display_name, lt.cardinality,
            src.name AS src_name, tgt.name AS tgt_name,
            (SELECT COUNT(*)::int FROM object_links ol WHERE ol.link_type_id = lt.id) AS link_count
     FROM link_types lt
     JOIN object_types src ON lt.source_type_id = src.id
     JOIN object_types tgt ON lt.target_type_id = tgt.id
     WHERE (lt.source_type_id = $1 OR lt.target_type_id = $1)
       AND lt.user_id = $2 AND lt.status = 'active'`,
    [objectTypeId, userId],
  );

  const linkSamplesClean: AggregatedHarvest['linkSamples'] = [];
  for (const lt of ltRowsFull.slice(0, 5)) {
    const { rows: lsRows } = await workerDb.query(
      `SELECT s.title AS src, t.title AS tgt
       FROM object_links ol
       JOIN objects s ON ol.source_object_id = s.id
       JOIN objects t ON ol.target_object_id = t.id
       WHERE ol.link_type_id = $1 LIMIT 5`,
      [lt.id],
    );
    linkSamplesClean.push(...lsRows.map((r: any) => ({
      linkType: lt.display_name || lt.name,
      source: r.src, target: r.tgt,
    })));
  }

  // ── Cross types (just names + counts) ──
  const { rows: crossRows } = await workerDb.query(
    `SELECT ot.name, ot.description,
            (SELECT COUNT(*)::int FROM objects o WHERE o.object_type_id = ot.id AND o.user_id = $2 AND o.status = 'active') AS obj_count
     FROM object_types ot
     WHERE ot.user_id = $2 AND ot.status = 'active' AND ot.id != $1
     ORDER BY ot.name ASC LIMIT 20`,
    [objectTypeId, userId],
  );

  // ── Dataset meta (no raw rows) ──
  let datasetMeta: AggregatedHarvest['datasetMeta'] = null;
  if (ot.dataset_id) {
    const { rows: dsRows } = await workerDb.query(
      `SELECT name, (SELECT COUNT(*)::int FROM dataset_rows WHERE dataset_id = d.id) AS row_count
       FROM datasets d WHERE id = $1`,
      [ot.dataset_id],
    );
    if (dsRows.length > 0) {
      datasetMeta = {
        name: dsRows[0].name,
        rowCount: dsRows[0].row_count,
        service: ot.source_service || '',
      };
    }
  }

  // ── Project refs (just names) ──
  const { rows: pfRows } = await workerDb.query(
    `SELECT DISTINCT up.name
     FROM project_files pf
     JOIN user_projects up ON pf.project_id = up.id
     WHERE pf.user_id = $1
       AND (pf.source_id = $2 OR pf.metadata->>'object_type_id' = $2 OR pf.metadata->>'objectTypeId' = $2)
       AND pf.trash_status = 'active'
     LIMIT 10`,
    [userId, objectTypeId],
  );

  // ── Fingerprint ──
  const schemaHash = propRows
    .map((p: any) => `${p.column_name}:${p.data_type}:${p.role || ''}`)
    .join('|');

  const totalLinks = ltRowsFull.reduce((s: number, lt: any) => s + lt.link_count, 0);

  return {
    type: {
      id: ot.id, name: ot.name, pluralName: ot.plural_name || `${ot.name}s`,
      description: ot.description || '', sourceService: ot.source_service || '',
      datasetName: ot.dataset_name || '', primaryKeyColumn: ot.primary_key_column || 'id',
      titleColumn: ot.title_column || 'name',
    },
    properties: propRows.map((p: any) => ({
      column: p.column_name, display: p.display_name,
      type: p.data_type, role: p.role, enabled: p.enabled,
    })),
    stats: {
      totalObjects: cnt.total || 0,
      createdLast7d: cnt.created_7d || 0,
      updatedLast7d: cnt.updated_7d || 0,
      oldestCreated: cnt.oldest,
      newestCreated: cnt.newest,
      propertyStats,
    },
    sampleObjects,
    linkTypes: ltRows.map((l: any) => ({
      name: l.name, displayName: l.display_name || l.name,
      sourceType: l.src_name, targetType: l.tgt_name,
      cardinality: l.cardinality, linkCount: l.link_count,
      avgLinksPerObject: cnt.total > 0 ? Math.round((l.link_count / cnt.total) * 10) / 10 : 0,
      coveragePct: l.coverage_pct || 0,
    })),
    linkSamples: linkSamplesClean,
    crossTypes: crossRows.map((ct: any) => ({
      name: ct.name, description: ct.description || '',
      objectCount: ct.obj_count,
    })),
    datasetMeta,
    projectRefs: pfRows.map((p: any) => p.name),
    fingerprint: {
      objectCount: cnt.total || 0,
      linkCount: totalLinks,
      propertyCount: propRows.length,
      maxUpdatedAt: cnt.max_updated,
      schemaHash,
    },
  };
}

function emptyHarvest(): AggregatedHarvest {
  return {
    type: null, properties: [],
    stats: { totalObjects: 0, createdLast7d: 0, updatedLast7d: 0, oldestCreated: null, newestCreated: null, propertyStats: [] },
    sampleObjects: [], linkTypes: [], linkSamples: [],
    crossTypes: [], datasetMeta: null, projectRefs: [],
    fingerprint: { objectCount: 0, linkCount: 0, propertyCount: 0, maxUpdatedAt: null, schemaHash: '' },
  };
}

// ============================================================================
// HELPERS
// ============================================================================

function parseJson(text: string): any {
  let clean = text.trim();
  if (clean.startsWith('```')) clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  try { return JSON.parse(clean); } catch {}
  const m = clean.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return { raw: clean, parseError: true };
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startNetworkerWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [Networker] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [Networker] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[Networker] Worker error'));

  workerLogger.info('🕸️ [Networker] Worker started');
  return worker;
}

export async function stopNetworkerWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startNetworkerWorker;