// lib/workers/studio/training-pair-worker.ts — v2
/**
 * Training Pair Generation Worker — 3-Tier Architecture
 *
 * ┌─────────────────────────────────────────────────────────────────────┐
 * │  TIER 1: TEMPLATE ENGINE — 80% of pairs, 0 LLM tokens             │
 * │                                                                     │
 * │  Uses the purpose's systemPrompt + inputTemplate + outputFormat     │
 * │  as literal templates. Fills them with actual data from rows.       │
 * │  Pure engineering — SQL + string interpolation. No API calls.       │
 * │                                                                     │
 * │  Works best for: classification, extraction, regression,            │
 * │  anomaly-detection — any task where input→output is derivable.      │
 * ├─────────────────────────────────────────────────────────────────────┤
 * │  TIER 2: AUGMENTATION ENGINE — 15% of pairs, minimal tokens        │
 * │                                                                     │
 * │  Takes a batch of Tier 1 pairs (e.g. 20), asks LLM to generate    │
 * │  5 rephrased variations. Input: existing pair. Output: variation.   │
 * │  ~10x cheaper than generating from raw data.                        │
 * │                                                                     │
 * │  Adds: phrasing diversity, question reformulations, edge cases.     │
 * ├─────────────────────────────────────────────────────────────────────┤
 * │  TIER 3: SYNTHESIS ENGINE — 5% of pairs, full LLM                  │
 * │                                                                     │
 * │  For tasks where templates can't produce output (generation, Q&A).  │
 * │  Sends small data context batches → LLM reasons about the domain.   │
 * │  Used sparingly, only when Tier 1 is insufficient.                  │
 * └─────────────────────────────────────────────────────────────────────┘
 *
 * COST MODEL (1M row dataset, 500 pairs target):
 *   Tier 1: 400 pairs × 0 tokens     = $0.00
 *   Tier 2:  75 pairs × ~500 tokens   = ~$0.02
 *   Tier 3:  25 pairs × ~2000 tokens  = ~$0.05
 *   TOTAL: ~$0.07 vs old approach ~$0.30
 *
 *   For 5000 pairs: ~$0.50 vs old ~$3.00
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import {
  analyzeSchema, generateLabelers, applyLabelers,
  fillTemplate, extractPlaceholders,
  type SchemaProfile, type Labeler,
} from './labeling-functions';

// ============================================================================
// TYPES
// ============================================================================

export interface PairGenerationJobData {
  userId: string;
  trainingRunId: string;
  purposes: Array<{
    id: string;
    title: string;
    taskType: string;
    systemPrompt: string;
    inputTemplate: string;
    outputFormat: string;
  }>;
  dataSources: Array<{
    id: string;
    name: string;
    type: string;
    sourceType: 'dataset' | 'knowledge' | 'twin';
    count: number;
  }>;
  config: {
    maxPairsPerPurpose: number;
    batchSize: number;
  };
}

interface TrainingMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface GeneratedPair {
  messages: TrainingMessage[];
  qualityScore: number;
  tokenEstimate: number;
  sourceRowIds?: string[];
  tier: 1 | 2 | 3;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULTS = {
  MAX_PAIRS_PER_PURPOSE: 500,
  SAMPLE_SIZE_DATASET: 2000,
  SAMPLE_SIZE_TWIN: 500,
  SAMPLE_SIZE_KNOWLEDGE: 100,
  // Tier distribution
  TIER1_RATIO: 0.80,
  TIER2_RATIO: 0.15,
  TIER3_RATIO: 0.05,
  // Tier 2: augmentation
  AUGMENT_BATCH_SIZE: 15,     // Tier 1 pairs to send for augmentation
  AUGMENT_VARIATIONS: 3,      // variations per batch
  // Tier 3: synthesis
  SYNTHESIS_BATCH_SIZE: 6,    // data rows per LLM call
  SYNTHESIS_PAIRS_PER_CALL: 3,
};

// Task types where Tier 1 (template) works well
const TEMPLATE_FRIENDLY_TASKS = new Set([
  'classification', 'extraction', 'regression',
  'anomaly-detection', 'recommendation',
]);

const QUEUE_NAME = 'studio-training-pairs';

// ============================================================================
// QUEUE
// ============================================================================

let pairQueue: Queue | null = null;

export function getPairQueue(): Queue {
  if (!pairQueue) {
    pairQueue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
  }
  return pairQueue;
}

export async function enqueuePairGeneration(data: PairGenerationJobData): Promise<string> {
  const queue = getPairQueue();
  const jobId = `pairs_${data.trainingRunId}`;
  await queue.add('generate-pairs', data, {
    jobId,
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 1800 },
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 },
  });
  return jobId;
}

// ============================================================================
// DATA SAMPLING — Stratified
// ============================================================================

async function sampleDatasetRows(
  userId: string, datasetId: string, maxSample: number,
): Promise<Array<{ rowIndex: number; data: Record<string, any> }>> {
  const { rows: [meta] } = await workerDb.query(
    `SELECT row_count FROM datasets WHERE id = $1 AND user_id = $2`,
    [datasetId, userId],
  );
  if (!meta?.row_count) return [];

  const total = meta.row_count;
  const sampleSize = Math.min(maxSample, total);

  if (total <= sampleSize) {
    const { rows } = await workerDb.query(
      `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index LIMIT $2`,
      [datasetId, sampleSize],
    );
    return rows.map((r: any) => ({ rowIndex: r.row_index, data: r.data }));
  }

  // Stratified: evenly spaced across entire range
  const step = Math.floor(total / sampleSize);
  const offsets: number[] = [];
  for (let i = 0; i < sampleSize; i++) offsets.push(i * step);

  const allRows: Array<{ rowIndex: number; data: Record<string, any> }> = [];
  const chunkSize = 200;
  for (let i = 0; i < offsets.length; i += chunkSize) {
    const chunk = offsets.slice(i, i + chunkSize);
    const { rows } = await workerDb.query(
      `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND row_index = ANY($2) ORDER BY row_index`,
      [datasetId, chunk],
    );
    allRows.push(...rows.map((r: any) => ({ rowIndex: r.row_index, data: r.data })));
  }
  return allRows;
}

async function sampleTwinInstances(
  userId: string, typeId: string, maxSample: number,
): Promise<Array<Record<string, any>>> {
  const { neo4jQuery } = await import('@/lib/db/neo4j');
  const instances = await neo4jQuery<any>(
    `MATCH (o:Object {userId: $userId, objectTypeId: $typeId})
     WITH o, COALESCE(o.communityId, 'none') AS cid
     ORDER BY cid, o.degree DESC
     RETURN o.id AS id, o.name AS name, o.primaryKey AS primaryKey,
       properties(o) AS props
     LIMIT $limit`,
    { userId, typeId, limit: maxSample }, 'READ',
  );

  return instances.map((inst: any) => {
    const props = inst.props || {};
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(props)) {
      if (!k.startsWith('_') && !['userId', 'objectTypeId', 'id'].includes(k)) clean[k] = v;
    }
    return { id: inst.id, name: inst.name, primaryKey: inst.primaryKey, ...clean };
  });
}

async function sampleKnowledgeContent(
  userId: string, itemId: string, itemType: string, maxSample: number,
): Promise<Array<{ id: string; name: string; content: string }>> {
  if (itemType === 'folder') {
    const { rows } = await workerDb.query(
      `SELECT id, name, metadata FROM project_files
       WHERE parent_id = $1 AND user_id = $2 AND trash_status = 'active'
       ORDER BY name LIMIT $3`,
      [itemId, userId, maxSample],
    );
    return rows.map((r: any) => ({
      id: r.id, name: r.name,
      content: r.metadata?.content || r.metadata?.summary || '',
    })).filter((r: any) => r.content);
  }

  const { rows: [item] } = await workerDb.query(
    `SELECT id, name, metadata FROM project_files WHERE id = $1 AND user_id = $2`,
    [itemId, userId],
  );
  if (!item?.metadata?.content) return [];
  return [{ id: item.id, name: item.name, content: item.metadata.content }];
}

// ============================================================================
// TIER 1: LABELING FUNCTIONS ENGINE — Snorkel-style, 0 LLM tokens
// ============================================================================
// Uses analyzeSchema() + generateLabelers() + applyLabelers() from labeling-functions.ts
// Multiple programmatic labelers vote on each row. Quality = agreement ratio.
// fillTemplate and extractPlaceholders are imported from labeling-functions.ts.

/**
 * Generates Tier 1 pairs from dataset rows using labeling functions.
 * 1. Analyze schema from sample rows (once per source)
 * 2. Generate labelers from schema + purpose (once per purpose×source)
 * 3. Apply labelers to each row (per row, pure computation)
 */
function generateTier1PairsFromDataset(
  purpose: PairGenerationJobData['purposes'][0],
  rows: Array<{ rowIndex: number; data: Record<string, any> }>,
  maxPairs: number,
  totalRowCount: number,
): GeneratedPair[] {
  if (rows.length === 0) return [];

  // Step 1: Analyze schema from sample
  const schema = analyzeSchema(rows.map(r => r.data), totalRowCount);

  // Step 2: Generate labelers for this purpose + schema
  const labelers = generateLabelers(purpose, schema);

  if (labelers.length === 0) {
    workerLogger.info({ purpose: purpose.title }, '[Tier1] No labelers generated — schema/templates incompatible');
    return [];
  }

  workerLogger.info({
    purpose: purpose.title,
    labelerCount: labelers.length,
    labelerTypes: [...new Set(labelers.map(l => l.type))],
  }, '[Tier1] Labelers generated');

  // Step 3: Apply labelers to each row, collect voted results
  const pairs: GeneratedPair[] = [];

  for (const row of rows) {
    if (pairs.length >= maxPairs) break;

    const voted = applyLabelers(row.data, labelers, purpose);
    if (!voted) continue;

    const messages: TrainingMessage[] = [
      { role: 'system', content: purpose.systemPrompt },
      { role: 'user', content: voted.userContent },
      { role: 'assistant', content: voted.assistantContent },
    ];

    const tokenEstimate = messages.reduce((s, m) => s + Math.ceil(m.content.length / 4), 0);

    pairs.push({
      messages,
      qualityScore: voted.quality,
      tokenEstimate,
      sourceRowIds: [String(row.rowIndex)],
      tier: 1,
    });
  }

  workerLogger.info({
    purpose: purpose.title, generated: pairs.length,
    avgQuality: pairs.length > 0 ? Math.round((pairs.reduce((s, p) => s + p.qualityScore, 0) / pairs.length) * 100) / 100 : 0,
  }, '[Tier1] Pairs generated via labeling functions');

  return pairs;
}

/**
 * Generates Tier 1 pairs from Twin/Knowledge entities.
 */
function generateTier1PairsFromEntities(
  purpose: PairGenerationJobData['purposes'][0],
  entities: Array<Record<string, any>>,
  maxPairs: number,
): GeneratedPair[] {
  if (entities.length === 0) return [];

  const schema = analyzeSchema(entities, entities.length);
  const labelers = generateLabelers(purpose, schema);
  if (labelers.length === 0) return [];

  const pairs: GeneratedPair[] = [];

  for (const entity of entities) {
    if (pairs.length >= maxPairs) break;

    const voted = applyLabelers(entity, labelers, purpose);
    if (!voted) continue;

    pairs.push({
      messages: [
        { role: 'system', content: purpose.systemPrompt },
        { role: 'user', content: voted.userContent },
        { role: 'assistant', content: voted.assistantContent },
      ],
      qualityScore: voted.quality,
      tokenEstimate: Math.ceil((purpose.systemPrompt.length + voted.userContent.length + voted.assistantContent.length) / 4),
      tier: 1,
    });
  }

  return pairs;
}

// ============================================================================
// TIER 2: AUGMENTATION ENGINE — Rephrase existing pairs, minimal tokens
// ============================================================================

async function augmentPairs(
  purpose: PairGenerationJobData['purposes'][0],
  sourcePairs: GeneratedPair[],
  variationsRequested: number,
): Promise<GeneratedPair[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return [];

  // Compact representation of source pairs for LLM
  const pairSummaries = sourcePairs.slice(0, DEFAULTS.AUGMENT_BATCH_SIZE).map((p, i) => {
    const user = p.messages.find(m => m.role === 'user')?.content || '';
    const assistant = p.messages.find(m => m.role === 'assistant')?.content || '';
    return `Example ${i + 1}:\nUser: ${user.substring(0, 300)}\nAssistant: ${assistant.substring(0, 300)}`;
  }).join('\n\n');

  const prompt = `You have ${sourcePairs.length} training examples for "${purpose.title}" (${purpose.taskType}). Generate ${variationsRequested} new variations that rephrase the questions differently, use different angles, or handle edge cases. Keep the same domain knowledge but vary the language and complexity.

Existing examples:
${pairSummaries}

Produce ${variationsRequested} new conversation pairs as JSON array. Each has "messages" (system/user/assistant) and "quality" (0-1).
Respond only with valid JSON: [{ "messages": [...], "quality": number }, ...]`;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 8192,
        temperature: 0.85,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!resp.ok) return [];
    const data = await resp.json();
    return parseLLMPairs(data.content?.[0]?.text || '', purpose.systemPrompt, 2);
  } catch {
    return [];
  }
}

// ============================================================================
// TIER 3: SYNTHESIS ENGINE — Full LLM generation from data context
// ============================================================================

async function synthesizePairs(
  purpose: PairGenerationJobData['purposes'][0],
  dataContext: string,
  pairsRequested: number,
): Promise<GeneratedPair[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return [];

  const prompt = `You are constructing training data for fine-tuning. Capability: "${purpose.title}" (${purpose.taskType}).

System prompt the model will use: ${purpose.systemPrompt}

Source data:
${dataContext.substring(0, 3000)}

Generate ${pairsRequested} high-quality training conversation pairs. Vary complexity and angle.
Respond only with valid JSON: [{ "messages": [{"role":"system","content":"..."},{"role":"user","content":"..."},{"role":"assistant","content":"..."}], "quality": number }, ...]`;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 8192,
        temperature: 0.8,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!resp.ok) return [];
    const data = await resp.json();
    return parseLLMPairs(data.content?.[0]?.text || '', purpose.systemPrompt, 3);
  } catch {
    return [];
  }
}

// ============================================================================
// SHARED: Parse LLM response into pairs (with truncation recovery)
// ============================================================================

function parseLLMPairs(raw: string, systemPrompt: string, tier: 2 | 3): GeneratedPair[] {
  let cleaned = raw.trim();
  if (cleaned.startsWith('```')) cleaned = cleaned.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');

  let parsed: any = null;
  try { parsed = JSON.parse(cleaned); } catch {
    // Truncated JSON recovery
    const lastGood = Math.max(cleaned.lastIndexOf('}]'), cleaned.lastIndexOf('},'));
    if (lastGood > 0) {
      let truncated = cleaned.substring(0, lastGood + 1);
      if (!truncated.trim().endsWith(']')) truncated += ']';
      try { parsed = JSON.parse(truncated); } catch { /* give up */ }
    }
  }
  if (!parsed) return [];

  const items = Array.isArray(parsed) ? parsed : (parsed.pairs || parsed.examples || []);
  const pairs: GeneratedPair[] = [];

  for (const item of items) {
    if (!item.messages || !Array.isArray(item.messages)) continue;
    const hasUser = item.messages.some((m: any) => m.role === 'user');
    const hasAssistant = item.messages.some((m: any) => m.role === 'assistant');
    if (!hasUser || !hasAssistant) continue;

    const hasSystem = item.messages.some((m: any) => m.role === 'system');
    const messages: TrainingMessage[] = hasSystem
      ? item.messages
      : [{ role: 'system' as const, content: systemPrompt }, ...item.messages];

    const tokenEstimate = messages.reduce((s: number, m: TrainingMessage) => s + Math.ceil(m.content.length / 4), 0);
    let quality = typeof item.quality === 'number' ? item.quality : 0.6;
    const aLen = (messages.find(m => m.role === 'assistant')?.content || '').length;
    if (aLen > 100) quality = Math.min(1, quality + 0.05);
    if (aLen < 20) quality = Math.max(0, quality - 0.3);

    pairs.push({ messages, qualityScore: Math.round(quality * 100) / 100, tokenEstimate, tier });
  }

  return pairs;
}

// ============================================================================
// FORMAT DATA CONTEXT (for Tier 3 only)
// ============================================================================

function formatRowsAsContext(rows: Array<{ data: Record<string, any> }>, maxRows: number = 6): string {
  const slice = rows.slice(0, maxRows);
  if (slice.length === 0) return '';
  const columns = Object.keys(slice[0].data);
  const lines = [`Columns: ${columns.join(', ')}`, ''];
  for (const row of slice) {
    lines.push(Object.entries(row.data).map(([k, v]) => {
      const val = v === null ? 'null' : typeof v === 'string' && v.length > 120 ? v.substring(0, 120) + '…' : String(v);
      return `${k}: ${val}`;
    }).join(' | '));
  }
  return lines.join('\n');
}

// ============================================================================
// PERSISTENCE
// ============================================================================

async function writePairsBatch(
  userId: string, trainingRunId: string, purposeId: string,
  pairs: GeneratedPair[], sourceType: string, sourceId: string, startIndex: number,
): Promise<number> {
  if (pairs.length === 0) return 0;

  const values: any[] = [];
  const placeholders: string[] = [];
  let idx = 1;

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    placeholders.push(`($${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++}, $${idx++})`);
    values.push(
      trainingRunId, userId, purposeId, startIndex + i,
      JSON.stringify(pair.messages), sourceType, sourceId,
      pair.sourceRowIds || null, pair.qualityScore, pair.tokenEstimate,
      JSON.stringify({ tier: pair.tier }),
    );
  }

  await workerDb.query(
    `INSERT INTO training_pairs
      (training_run_id, user_id, purpose_id, pair_index, messages, source_type, source_id, source_row_ids, quality_score, token_count, metadata)
    VALUES ${placeholders.join(', ')}`,
    values,
  );
  return pairs.length;
}

// ============================================================================
// STATUS UPDATE
// ============================================================================

async function updateRunStatus(
  userId: string, runId: string, status: string, progress: number, extra?: Record<string, any>,
): Promise<void> {
  const { rows: [run] } = await workerDb.query(
    `SELECT metadata FROM project_files WHERE id = $1 AND user_id = $2`, [runId, userId],
  );
  if (!run) return;
  const md = run.metadata || {};
  const updated = {
    ...md, status, progress,
    ...(status === 'training' && !md.started_at ? { started_at: new Date().toISOString() } : {}),
    ...(status === 'ready' ? { completed_at: new Date().toISOString() } : {}),
    ...(extra ? { metrics: { ...md.metrics, ...extra } } : {}),
  };
  await workerDb.query(
    `UPDATE project_files SET metadata = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3`,
    [JSON.stringify(updated), runId, userId],
  );
}

// ============================================================================
// JOB PROCESSOR — Orchestrates the 3 tiers
// ============================================================================

async function processJob(job: Job<PairGenerationJobData>): Promise<{
  totalPairs: number; totalTokens: number; avgQuality: number; durationMs: number;
  breakdown: { tier1: number; tier2: number; tier3: number };
}> {
  const { userId, trainingRunId, purposes, dataSources, config } = job.data;
  const startTime = Date.now();
  const maxPairs = config?.maxPairsPerPurpose || DEFAULTS.MAX_PAIRS_PER_PURPOSE;

  workerLogger.info({ userId, trainingRunId, purposes: purposes.length, sources: dataSources.length },
    '🏭 [PairGen] Starting 3-tier generation...');

  await updateRunStatus(userId, trainingRunId, 'training', 0);

  let totalPairs = 0;
  let totalTokens = 0;
  let totalQuality = 0;
  let globalIndex = 0;
  const tierCounts = { tier1: 0, tier2: 0, tier3: 0 };

  for (const purpose of purposes) {
    const tier1Target = Math.floor(maxPairs * DEFAULTS.TIER1_RATIO);
    const tier2Target = Math.floor(maxPairs * DEFAULTS.TIER2_RATIO);
    const tier3Target = maxPairs - tier1Target - tier2Target;

    const isTemplateFriendly = TEMPLATE_FRIENDLY_TASKS.has(purpose.taskType);
    const hasTemplates = purpose.inputTemplate.includes('{') && purpose.outputFormat.includes('{');

    // Adjust tiers based on task type
    const actualTier1 = (isTemplateFriendly && hasTemplates) ? tier1Target : 0;
    const actualTier3 = (isTemplateFriendly && hasTemplates) ? tier3Target : tier1Target + tier3Target;
    const actualTier2 = tier2Target;

    let purposePairs: GeneratedPair[] = [];

    for (const source of dataSources) {
      try {
        // ═══════════════════════════════════════════════
        // TIER 1: Labeling Functions Engine
        // ═══════════════════════════════════════════════
        if (actualTier1 > 0 && source.sourceType === 'dataset') {
          const rows = await sampleDatasetRows(userId, source.id, DEFAULTS.SAMPLE_SIZE_DATASET);
          // Get total row count for schema analysis
          const { rows: [meta] } = await workerDb.query(
            `SELECT row_count FROM datasets WHERE id = $1 AND user_id = $2`, [source.id, userId],
          );
          const totalRows = meta?.row_count || rows.length;

          const t1Pairs = generateTier1PairsFromDataset(purpose, rows, actualTier1, totalRows);
          purposePairs.push(...t1Pairs);

          workerLogger.info({ source: source.name, tier1: t1Pairs.length }, '[PairGen] Tier 1 complete');
        }

        if (actualTier1 > 0 && source.sourceType === 'twin') {
          const instances = await sampleTwinInstances(userId, source.id, DEFAULTS.SAMPLE_SIZE_TWIN);
          const t1Pairs = generateTier1PairsFromEntities(purpose, instances, actualTier1);
          purposePairs.push(...t1Pairs);
        }

        if (actualTier1 > 0 && source.sourceType === 'knowledge') {
          const items = await sampleKnowledgeContent(userId, source.id, source.type, DEFAULTS.SAMPLE_SIZE_KNOWLEDGE);
          const entities = items.map(i => ({ name: i.name, content: i.content }));
          const t1Pairs = generateTier1PairsFromEntities(purpose, entities, actualTier1);
          purposePairs.push(...t1Pairs);
        }

        // Update progress after Tier 1
        const t1Progress = Math.min(60, Math.round((purposePairs.length / maxPairs) * 60));
        await job.updateProgress(t1Progress);
        await updateRunStatus(userId, trainingRunId, 'training', t1Progress);

        // ═══════════════════════════════════════════════
        // TIER 2: Augmentation
        // ═══════════════════════════════════════════════
        if (actualTier2 > 0 && purposePairs.length > 0) {
          const augmented = await augmentPairs(purpose, purposePairs, actualTier2);
          purposePairs.push(...augmented);
          tierCounts.tier2 += augmented.length;

          workerLogger.info({ augmented: augmented.length }, '[PairGen] Tier 2 complete');
        }

        const t2Progress = Math.min(85, Math.round((purposePairs.length / maxPairs) * 85));
        await job.updateProgress(t2Progress);
        await updateRunStatus(userId, trainingRunId, 'training', t2Progress);

        // ═══════════════════════════════════════════════
        // TIER 3: Synthesis (only if needed)
        // ═══════════════════════════════════════════════
        if (actualTier3 > 0) {
          let context = '';
          if (source.sourceType === 'dataset') {
            const rows = await sampleDatasetRows(userId, source.id, DEFAULTS.SYNTHESIS_BATCH_SIZE);
            context = formatRowsAsContext(rows);
          } else if (source.sourceType === 'knowledge') {
            const items = await sampleKnowledgeContent(userId, source.id, source.type, 3);
            context = items.map(i => `=== ${i.name} ===\n${i.content.substring(0, 1500)}`).join('\n\n');
          } else if (source.sourceType === 'twin') {
            const instances = await sampleTwinInstances(userId, source.id, DEFAULTS.SYNTHESIS_BATCH_SIZE);
            context = instances.map(i => Object.entries(i).map(([k, v]) => `${k}: ${v}`).join(' | ')).join('\n');
          }

          if (context) {
            const remaining = maxPairs - purposePairs.length;
            const toGenerate = Math.min(actualTier3, remaining, DEFAULTS.SYNTHESIS_PAIRS_PER_CALL * 3);

            // Split into small batches
            for (let i = 0; i < toGenerate; i += DEFAULTS.SYNTHESIS_PAIRS_PER_CALL) {
              const batchSize = Math.min(DEFAULTS.SYNTHESIS_PAIRS_PER_CALL, toGenerate - i);
              const synth = await synthesizePairs(purpose, context, batchSize);
              purposePairs.push(...synth);
              tierCounts.tier3 += synth.length;
            }

            workerLogger.info({ synthesized: tierCounts.tier3 }, '[PairGen] Tier 3 complete');
          }
        }

        // ═══════════════════════════════════════════════
        // PERSIST
        // ═══════════════════════════════════════════════
        const t1Pairs = purposePairs.filter(p => p.tier === 1);
        const t2Pairs = purposePairs.filter(p => p.tier === 2);
        const t3Pairs = purposePairs.filter(p => p.tier === 3);
        tierCounts.tier1 += t1Pairs.length;

        const allPairs = [...t1Pairs, ...t2Pairs, ...t3Pairs].slice(0, maxPairs);

        const written = await writePairsBatch(
          userId, trainingRunId, purpose.id, allPairs,
          source.sourceType, source.id, globalIndex,
        );

        globalIndex += written;
        totalPairs += written;
        totalTokens += allPairs.reduce((s, p) => s + p.tokenEstimate, 0);
        totalQuality += allPairs.reduce((s, p) => s + p.qualityScore, 0);

        await job.updateProgress(95);
        await updateRunStatus(userId, trainingRunId, 'training', 95);

      } catch (err: any) {
        workerLogger.error({ source: source.name, error: err.message }, '❌ [PairGen] Source failed');
      }
    }

    // Reset for next purpose
    purposePairs = [];
  }

  const avgQuality = totalPairs > 0 ? Math.round((totalQuality / totalPairs) * 100) / 100 : 0;
  const durationMs = Date.now() - startTime;

  await updateRunStatus(userId, trainingRunId, 'ready', 100, {
    total_pairs: totalPairs, total_tokens: totalTokens,
    avg_quality: avgQuality, generation_duration_ms: durationMs,
    tier_breakdown: tierCounts,
  });

  workerLogger.info({
    totalPairs, totalTokens, avgQuality, durationMs, tierCounts,
  }, `✅ [PairGen] Complete: ${totalPairs} pairs (T1:${tierCounts.tier1} T2:${tierCounts.tier2} T3:${tierCounts.tier3})`);

  return { totalPairs, totalTokens, avgQuality, durationMs, breakdown: tierCounts };
}

// ============================================================================
// WORKER
// ============================================================================

let pairWorker: Worker | null = null;

export function startPairGenerationWorker(): Worker {
  pairWorker = new Worker(
    QUEUE_NAME,
    async (job) => processJob(job),
    { connection: createRedisConnection(), concurrency: 2 },
  );

  pairWorker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, '✅ [PairGen] Job completed');
  });

  pairWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, '❌ [PairGen] Job failed');
    if (job?.data) {
      updateRunStatus(job.data.userId, job.data.trainingRunId, 'failed', 0, { error: err.message }).catch(() => {});
    }
  });

  workerLogger.info('🏭 [PairGen] Worker started (3-tier architecture)');
  return pairWorker;
}

export async function stopPairGenerationWorker(): Promise<void> {
  if (pairWorker) { await pairWorker.close(); pairWorker = null; }
}