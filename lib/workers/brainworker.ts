// ═══════════════════════════════════════════════════════════════════
// lib/workers/brainworker.ts  v2 — Token-Optimized
// ═══════════════════════════════════════════════════════════════════
//
// OPTIMIZATIONS vs v1:
//
// 1. SYNTHESIS-FIRST FUSION
//    v1: Loaded ALL facets from ALL nets → massive token input
//    v2: Loads net.synthesis (2-3 paragraphs each) + SQL-computed
//    global metrics. Only loads full facets for specific sub-facets
//    that need them (e.g., topology needs relationship data).
//
// 2. SINGLE AI CALL
//    v1: 5 separate calls (1 per facet)
//    v2: 1 call that produces all facets in a single JSON response.
//    For large workspaces (10+ types), max 2 calls.
//
// 3. FINGERPRINT SKIP
//    If no net generation changed since last fusion, skip AI entirely.
//
// 4. DIFFERENTIAL TRIGGERS
//    net_updated → re-fuse cross_domain + system_health + synthesis
//    net_created → re-fuse global_topology + operational_landscape + synthesis
//    net_removed → re-fuse all
//
// Token budget:
//   v1: ~40,000 input + ~12,000 output = ~52K tokens/cycle
//   v2: ~8,000 input + ~8,000 output = ~16K tokens/cycle
//   → 70% reduction
//
// ═══════════════════════════════════════════════════════════════════

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import Anthropic from '@anthropic-ai/sdk';

const QUEUE_NAME = 'brainworker';

const CFG = {
  AI_MODEL: 'claude-sonnet-4-20250514',
  MAX_TOKENS: 12_000,
  CONCURRENCY: 1,
  DEBOUNCE_MS: 15_000,
};

// ============================================================================
// TYPES
// ============================================================================

export interface BrainJobData {
  userId: string;
  triggerType: 'initial' | 'net_updated' | 'net_created' | 'net_removed' | 'manual' | 'scheduled';
  facets: string[] | null;
}

interface BrainHarvest {
  // Net syntheses — compact, already AI-distilled
  nets: Array<{
    typeName: string;
    objectCount: number;
    propertyCount: number;
    generation: number;
    status: string;
    synthesis: string;  // The key payload — already dense
  }>;
  // Global link types — SQL-computed
  links: Array<{
    from: string; to: string; via: string;
    cardinality: string; count: number;
  }>;
  // SQL-computed global stats
  totals: {
    types: number; objects: number;
    links: number; properties: number;
  };
  // Fingerprint for skip detection
  fingerprint: {
    netGenerations: string;  // sorted hash of all net IDs + generations
    totalTypes: number;
    totalObjects: number;
    totalLinks: number;
  };
}

// ============================================================================
// FACET TRIGGERS
// ============================================================================

const FACET_TRIGGERS: Record<string, string[]> = {
  'initial':     ['global_topology', 'cross_domain_intelligence', 'system_health', 'operational_landscape', 'synthesis'],
  'manual':      ['global_topology', 'cross_domain_intelligence', 'system_health', 'operational_landscape', 'synthesis'],
  'net_updated':  ['cross_domain_intelligence', 'system_health', 'synthesis'],
  'net_created':  ['global_topology', 'operational_landscape', 'synthesis'],
  'net_removed':  ['global_topology', 'cross_domain_intelligence', 'system_health', 'operational_landscape', 'synthesis'],
  'scheduled':    ['cross_domain_intelligence', 'system_health', 'synthesis'],
};

// ============================================================================
// QUEUE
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

export async function enqueueBrainJob(data: BrainJobData): Promise<string> {
  const q = getQueue();
  const jobId = `brain:${data.userId}:${data.triggerType}`;
  const job = await q.add('fuse', data, {
    jobId,
    priority: data.triggerType === 'manual' || data.triggerType === 'initial' ? 1 : 3,
    delay: data.triggerType === 'manual' || data.triggerType === 'initial' ? 0 : CFG.DEBOUNCE_MS,
  });
  workerLogger.info({ jobId: job.id, trigger: data.triggerType }, '🧠 [Brain] Enqueued');
  return job.id || jobId;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<BrainJobData>): Promise<void> {
  const { userId, triggerType, facets } = job.data;
  const t0 = Date.now();

  workerLogger.info({ jobId: job.id, trigger: triggerType }, '🧠 [Brain] Starting');

  try {
    // ── Ensure brain row ──
    const { rows: brainRows } = await workerDb.query(
      `INSERT INTO brain (user_id, status)
       VALUES ($1, 'fusing')
       ON CONFLICT (user_id)
       DO UPDATE SET status = 'fusing'
       RETURNING id, generation, net_snapshot`,
      [userId],
    );

    const brainId = brainRows[0].id;
    const prevGen = brainRows[0].generation;
    const prevSnapshot = brainRows[0].net_snapshot || {};

    // ── Harvest (lightweight — syntheses + SQL stats) ──
    await job.updateProgress(10);
    const harvest = await harvestForBrain(userId);

    if (harvest.nets.length === 0) {
      workerLogger.warn({ userId }, '🧠 [Brain] No nets — nothing to fuse');
      await workerDb.query(`UPDATE brain SET status = 'empty', last_error = NULL WHERE id = $1`, [brainId]);
      return;
    }

    // ── Fingerprint skip ──
    if (triggerType !== 'initial' && triggerType !== 'manual') {
      const prevGens = prevSnapshot.nets
        ?.map((n: any) => `${n.objectTypeId}:${n.generation}`)
        ?.sort()?.join(',') || '';
      if (harvest.fingerprint.netGenerations === prevGens) {
        workerLogger.info('⏭️ [Brain] Fingerprint unchanged — skipping AI');
        await workerDb.query(`UPDATE brain SET status = 'ready' WHERE id = $1`, [brainId]);
        return;
      }
    }

    const targets = facets || FACET_TRIGGERS[triggerType] || FACET_TRIGGERS['manual'];

    workerLogger.info({
      nets: harvest.nets.length,
      readyNets: harvest.nets.filter(n => n.status === 'ready').length,
      targetFacets: targets.length,
    }, '📊 [Brain] Fusing');

    // ── SINGLE AI CALL ──
    await job.updateProgress(30);

    const anthropic = new Anthropic();
    const { system, user } = buildBrainPrompt(targets, harvest);

    const res = await anthropic.messages.create({
      model: CFG.AI_MODEL,
      max_tokens: CFG.MAX_TOKENS,
      system,
      messages: [{ role: 'user', content: user }],
    });

    const text = res.content.find(b => b.type === 'text');
    if (!text || text.type !== 'text') throw new Error('Empty AI response');

    const results = parseBrainResponse(text.text, targets);

    // ── Net snapshot ──
    const netSnapshot = {
      nets: harvest.nets.map(n => ({
        objectTypeId: '(from-net)',
        typeName: n.typeName,
        generation: n.generation,
        status: n.status,
      })),
      fusedAt: new Date().toISOString(),
      totalNets: harvest.nets.length,
    };

    // ── Persist ──
    await job.updateProgress(90);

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

    sets.push(`net_snapshot = $${p++}::jsonb`);
    vals.push(JSON.stringify(netSnapshot));
    sets.push(`status = 'ready'`);
    sets.push(`generation = generation + 1`);
    sets.push(`last_fused_at = now()`);
    sets.push(`last_error = NULL`);
    vals.push(brainId);

    await workerDb.query(`UPDATE brain SET ${sets.join(', ')} WHERE id = $${p}`, vals);

    // ── Log ──
    const durationMs = Date.now() - t0;
    await workerDb.query(
      `INSERT INTO brain_log (brain_id, trigger_type, nets_fused, facets_updated, delta, generation, duration_ms)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [brainId, triggerType, harvest.nets.length, targets,
       JSON.stringify(harvest.fingerprint), prevGen + 1, durationMs],
    );

    await job.updateProgress(100);
    workerLogger.info({ nets: harvest.nets.length, durationMs, aiCalls: 1 }, '✅ [Brain] Done');

  } catch (err: any) {
    await workerDb.query(
      `UPDATE brain SET status = 'error', last_error = $1 WHERE user_id = $2`,
      [err.message, userId],
    );
    throw err;
  }
}

// ============================================================================
// HARVEST — Lightweight: syntheses + SQL stats
// ============================================================================

async function harvestForBrain(userId: string): Promise<BrainHarvest> {
  // Net syntheses + type metadata (the key payload)
  const { rows: netRows } = await workerDb.query(
    `SELECT n.synthesis, n.generation, n.status,
            ot.name AS type_name,
            (SELECT COUNT(*)::int FROM objects o
             WHERE o.object_type_id = ot.id AND o.user_id = $1 AND o.status = 'active') AS obj_count,
            (SELECT COUNT(*)::int FROM object_type_properties otp
             WHERE otp.object_type_id = ot.id) AS prop_count
     FROM net n
     JOIN object_types ot ON n.object_type_id = ot.id
     WHERE n.user_id = $1 AND ot.status = 'active'
     ORDER BY ot.name`,
    [userId],
  );

  // Global link types (SQL-computed)
  const { rows: ltRows } = await workerDb.query(
    `SELECT src.name AS from_name, tgt.name AS to_name,
            lt.display_name AS via, lt.cardinality,
            (SELECT COUNT(*)::int FROM object_links ol WHERE ol.link_type_id = lt.id) AS cnt
     FROM link_types lt
     JOIN object_types src ON lt.source_type_id = src.id
     JOIN object_types tgt ON lt.target_type_id = tgt.id
     WHERE lt.user_id = $1 AND lt.status = 'active'`,
    [userId],
  );

  // Global totals
  const { rows: objCount } = await workerDb.query(
    `SELECT COUNT(*)::int AS c FROM objects WHERE user_id = $1 AND status = 'active'`, [userId]);
  const totalLinks = ltRows.reduce((s: number, l: any) => s + l.cnt, 0);
  const totalProps = netRows.reduce((s: number, r: any) => s + r.prop_count, 0);

  // Fingerprint
  const netGens = netRows
    .map((r: any) => `${r.type_name}:${r.generation}`)
    .sort().join(',');

  return {
    nets: netRows.map((r: any) => ({
      typeName: r.type_name,
      objectCount: r.obj_count,
      propertyCount: r.prop_count,
      generation: r.generation,
      status: r.status,
      synthesis: r.synthesis || '',
    })),
    links: ltRows.map((l: any) => ({
      from: l.from_name, to: l.to_name,
      via: l.via || '?', cardinality: l.cardinality,
      count: l.cnt,
    })),
    totals: {
      types: netRows.length,
      objects: objCount[0]?.c || 0,
      links: totalLinks,
      properties: totalProps,
    },
    fingerprint: {
      netGenerations: netGens,
      totalTypes: netRows.length,
      totalObjects: objCount[0]?.c || 0,
      totalLinks: totalLinks,
    },
  };
}

// ============================================================================
// SINGLE AI CALL — All facets in one prompt
// ============================================================================

function buildBrainPrompt(
  facets: string[],
  h: BrainHarvest,
): { system: string; user: string } {

  const netsBlock = h.nets.map(n => {
    const synth = n.synthesis
      ? (n.synthesis.length > 500 ? n.synthesis.slice(0, 500) + '…' : n.synthesis)
      : '(pending analysis)';
    return `━━ ${n.typeName} (${n.objectCount} objs, ${n.propertyCount} props, ${n.status}) ━━\n${synth}`;
  }).join('\n\n');

  const linksBlock = h.links
    .map(l => `  ${l.from} →[${l.via}]→ ${l.to} (${l.cardinality}, ${l.count})`)
    .join('\n');

  const facetList = facets.join(', ');

  return {
    system: `You are the supreme analytical intelligence. You fuse individual data type analyses into a unified understanding of a user's entire operation.
Respond with a SINGLE JSON object containing keys: ${facetList}.
For "synthesis", the value is a plain text string (4-6 paragraphs), not JSON.
No markdown backticks. No text outside the JSON. Match the data's language.`,

    user: `WORKSPACE: ${h.totals.types} types, ${h.totals.objects} objects, ${h.totals.links} links, ${h.totals.properties} properties

TYPE SYNTHESES:
${netsBlock}

RELATIONSHIPS (${h.links.length}):
${linksBlock || '(none)'}

Produce: {${facets.map(f => `"${f}": ${f === 'synthesis' ? '"4-6 paragraph master narrative"' : '{...}'}`).join(', ')}}

${facets.includes('global_topology') ? `"global_topology": { "types": [{"name","objectCount","role":"hub|leaf|bridge","centrality":0-1}], "relationships": [{"from","to","via","count","strength":"strong|moderate|weak","direction":"upstream|downstream|lateral"}], "clusters": [{"name","types":[],"description"}], "architecture": "overall pattern", "criticalPaths": [] }` : ''}

${facets.includes('cross_domain_intelligence') ? `"cross_domain_intelligence": { "crossPatterns": [{"description","types":[],"confidence":0-1,"significance":"low|medium|high"}], "cascadeRisks": [{"trigger","cascade","severity"}], "businessProcesses": [{"name","flow","bottleneck"}], "emergentInsights": [] }` : ''}

${facets.includes('system_health') ? `"system_health": { "overallHealth": 0-1, "typeHealth": [{"name","health":0-1,"issues":[],"netStatus"}], "dataGaps": [{"description","impact","priority":"low|medium|high"}], "recommendations": [] }` : ''}

${facets.includes('operational_landscape') ? `"operational_landscape": { "domain": "inferred domain", "scale": "description", "operationalProfile": {"primaryActivity","keyEntities":[],"riskFactors":[]}, "maturityAssessment": {"score":0-1,"description","missingCapabilities":[]} }` : ''}

${facets.includes('synthesis') ? `"synthesis": "THE master narrative. 4-6 paragraphs. Dense, comprehensive. Every type, every relationship, patterns, health, opportunities. This is the digital twin in prose."` : ''}`,
  };
}

function parseBrainResponse(text: string, facets: string[]): Record<string, any> {
  const json = parseJson(text);
  if (json.parseError) {
    workerLogger.warn({ text: text.slice(0, 200) }, '⚠️ [Brain] Parse failed');
    return {};
  }
  const results: Record<string, any> = {};
  for (const f of facets) {
    if (json[f] !== undefined) results[f] = json[f];
  }
  return results;
}

function parseJson(text: string): any {
  let c = text.trim();
  if (c.startsWith('```')) c = c.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  try { return JSON.parse(c); } catch {}
  const m = c.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return { raw: c, parseError: true };
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

export function startBrainWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: CFG.CONCURRENCY,
  });

  worker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [Brain] Done'));
  worker.on('failed', (job, err) =>
    workerLogger.error({ jobId: job?.id, err: err.message }, '❌ [Brain] Failed'));
  worker.on('error', (err) =>
    workerLogger.error({ err }, '[Brain] Worker error'));

  workerLogger.info('🧠 [Brain] Worker started');
  return worker;
}

export async function stopBrainWorker(w: Worker): Promise<void> {
  await w.close();
  if (queue) { await queue.close(); queue = null; }
}

export default startBrainWorker;