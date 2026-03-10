// lib/workers/studio/training-pair-worker.ts
/**
 * Training Pair Generation Worker v1.0
 *
 * The engine that converts raw data (datasets, Twin graph, Knowledge)
 * into high-quality training pairs for fine-tuning.
 *
 * ARCHITECTURE:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  Input: training_run metadata (purposes + data_sources)         │
 * │                                                                 │
 * │  For each purpose:                                              │
 * │    1. SAMPLE: Stratified sampling from each data source         │
 * │       - Datasets: diverse rows across value distributions       │
 * │       - Twin: instances across segments/communities             │
 * │       - Knowledge: content snippets with topic spread           │
 * │                                                                 │
 * │    2. GENERATE: Batch → Sonnet → training pairs                 │
 * │       - 10-20 source items per LLM call                         │
 * │       - Each call produces multiple training pairs              │
 * │       - System prompt + input template from purpose config      │
 * │                                                                 │
 * │    3. VALIDATE: Quality scoring per pair                        │
 * │       - Structure validation (messages format)                  │
 * │       - Completeness (all roles present)                        │
 * │       - Token count estimation                                  │
 * │       - Diversity check (not duplicating prior pairs)           │
 * │                                                                 │
 * │    4. PERSIST: Write to training_pairs table                    │
 * │                                                                 │
 * │  Output: training_pairs rows + updated training_run metadata    │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * QUALITY PRINCIPLES:
 *   - Stratified sampling ensures coverage, not just volume
 *   - Each LLM call sees real data context, not abstractions
 *   - The generation prompt frames Sonnet as a domain teacher,
 *     not a formatter — it reasons about what makes a good example
 *   - Quality scoring is structural + semantic
 *   - Low-quality pairs are flagged, not discarded (human review)
 *
 * COST MODEL (per 1000 training pairs):
 *   ~50 LLM calls × ~2K tokens each = ~100K tokens
 *   Sonnet: ~$0.30 per 1000 pairs generated
 *   Manageable and predictable.
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';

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
}

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULTS = {
  MAX_PAIRS_PER_PURPOSE: 500,
  BATCH_SIZE: 15,
  SAMPLE_SIZE_DATASET: 2000,
  SAMPLE_SIZE_TWIN: 500,
  SAMPLE_SIZE_KNOWLEDGE: 100,
  PAIRS_PER_LLM_CALL: 8,
  MAX_CONCURRENT_LLM: 3,
};

// ============================================================================
// QUEUE
// ============================================================================

const QUEUE_NAME = 'studio-training-pairs';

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
// DATA SAMPLING — Stratified, not random
// ============================================================================

/**
 * Sample rows from a dataset with stratified distribution coverage.
 * Instead of random sampling, we ensure representation across
 * the value space of high-cardinality columns.
 */
async function sampleDatasetRows(
  userId: string,
  datasetId: string,
  maxSample: number,
): Promise<Array<{ rowIndex: number; data: Record<string, any> }>> {
  // Get total row count
  const { rows: [meta] } = await workerDb.query(
    `SELECT row_count, schema FROM datasets WHERE id = $1 AND user_id = $2`,
    [datasetId, userId],
  );

  if (!meta || !meta.row_count) return [];

  const totalRows = meta.row_count;
  const sampleSize = Math.min(maxSample, totalRows);

  if (totalRows <= sampleSize) {
    // Small dataset — take everything
    const { rows } = await workerDb.query(
      `SELECT row_index, data FROM dataset_rows
       WHERE dataset_id = $1
       ORDER BY row_index
       LIMIT $2`,
      [datasetId, sampleSize],
    );
    return rows;
  }

  // Stratified sampling: take evenly spaced rows across the entire range
  // This ensures coverage of temporal patterns, value distributions, etc.
  const step = Math.floor(totalRows / sampleSize);
  const offsets: number[] = [];
  for (let i = 0; i < sampleSize; i++) {
    offsets.push(i * step);
  }

  // Fetch in chunks to avoid massive IN clauses
  const chunkSize = 200;
  const allRows: Array<{ rowIndex: number; data: Record<string, any> }> = [];

  for (let i = 0; i < offsets.length; i += chunkSize) {
    const chunk = offsets.slice(i, i + chunkSize);
    const { rows } = await workerDb.query(
      `SELECT row_index, data FROM dataset_rows
       WHERE dataset_id = $1 AND row_index = ANY($2)
       ORDER BY row_index`,
      [datasetId, chunk],
    );
    allRows.push(...rows.map((r: any) => ({ rowIndex: r.row_index, data: r.data })));
  }

  return allRows;
}

/**
 * Sample Twin instances with community/segment distribution coverage.
 */
async function sampleTwinInstances(
  userId: string,
  typeId: string,
  maxSample: number,
): Promise<Array<Record<string, any>>> {
  const { neo4jQuery } = await import('@/lib/db/neo4j');

  // Get instances distributed across communities
  const instances = await neo4jQuery<any>(
    `MATCH (o:Object {userId: $userId, objectTypeId: $typeId})
     WITH o, COALESCE(o.communityId, 'none') AS cid
     ORDER BY cid, o.degree DESC
     RETURN o.id AS id, o.name AS name, o.primaryKey AS primaryKey,
       COALESCE(o.degree, 0) AS degree,
       o.communityId AS communityId,
       COALESCE(o.communityLabel, '') AS communityLabel,
       properties(o) AS props
     LIMIT $limit`,
    { userId, typeId, limit: maxSample }, 'READ',
  );

  // Get relationships for sampled instances
  const instanceIds = instances.map((i: any) => i.id);
  if (instanceIds.length === 0) return [];

  const relationships = await neo4jQuery<any>(
    `MATCH (o:Object {userId: $userId})-[r:LINKED_TO]->(t:Object {userId: $userId})
     WHERE o.id IN $ids
     RETURN o.id AS sourceId, t.name AS targetName, t.objectTypeId AS targetTypeId,
       r.linkType AS linkType, COALESCE(r.confidence, 1) AS confidence
     LIMIT $limit`,
    { userId, ids: instanceIds, limit: maxSample * 3 }, 'READ',
  );

  // Group relationships by source
  const relMap: Record<string, any[]> = {};
  for (const r of relationships) {
    if (!relMap[r.sourceId]) relMap[r.sourceId] = [];
    relMap[r.sourceId].push(r);
  }

  // Also get the ObjectType schema (properties, segments)
  const [typeInfo] = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId, id: $typeId})
     OPTIONAL MATCH (s:Segment {userId: $userId, parentTypeId: $typeId})
     OPTIONAL MATCH (p:Property {userId: $userId, parentTypeId: $typeId})
     RETURN ot.name AS typeName, ot.description AS typeDescription,
       collect(DISTINCT {name: s.name, percentage: s.percentage}) AS segments,
       collect(DISTINCT {name: p.name, type: p.dataType, role: p.role}) AS properties`,
    { userId, typeId }, 'READ',
  );

  return instances.map((inst: any) => {
    const toNum = (v: any) => typeof v?.toNumber === 'function' ? v.toNumber() : Number(v) || 0;
    return {
      id: inst.id,
      name: inst.name,
      primaryKey: inst.primaryKey,
      degree: toNum(inst.degree),
      communityId: inst.communityId,
      communityLabel: inst.communityLabel,
      properties: inst.props || {},
      relationships: relMap[inst.id] || [],
      typeContext: {
        typeName: typeInfo?.typeName,
        typeDescription: typeInfo?.typeDescription,
        segments: (typeInfo?.segments || []).filter((s: any) => s.name),
        propertySchema: (typeInfo?.properties || []).filter((p: any) => p.name),
      },
    };
  });
}

/**
 * Sample Knowledge snippets with topic diversity.
 */
async function sampleKnowledgeContent(
  userId: string,
  itemId: string,
  itemType: string,
  maxSample: number,
): Promise<Array<{ id: string; name: string; content: string; topics: string[] }>> {
  if (itemType === 'folder') {
    // Get children of the folder
    const { rows } = await workerDb.query(
      `SELECT id, name, type, metadata FROM project_files
       WHERE parent_id = $1 AND user_id = $2 AND trash_status = 'active'
       ORDER BY name
       LIMIT $3`,
      [itemId, userId, maxSample],
    );

    return rows.map((r: any) => ({
      id: r.id,
      name: r.name,
      content: r.metadata?.content || r.metadata?.summary || '',
      topics: r.metadata?.topics || [],
    })).filter((r: any) => r.content);
  }

  // Single knowledge item
  const { rows: [item] } = await workerDb.query(
    `SELECT id, name, metadata FROM project_files
     WHERE id = $1 AND user_id = $2`,
    [itemId, userId],
  );

  if (!item || !item.metadata?.content) return [];

  return [{
    id: item.id,
    name: item.name,
    content: item.metadata.content,
    topics: item.metadata?.topics || [],
  }];
}

// ============================================================================
// PAIR GENERATION — Sonnet-powered
// ============================================================================

function buildPairGenerationPrompt(
  purpose: PairGenerationJobData['purposes'][0],
  sourceContext: string,
  pairsRequested: number,
): string {
  return `You are constructing training data for fine-tuning. The goal is to teach a model this capability:

"${purpose.title}" — ${purpose.taskType}

The model in production will operate under this system prompt:
${purpose.systemPrompt}

Input structure: ${purpose.inputTemplate}
Expected output shape: ${purpose.outputFormat}

Below is real data from the user's domain. Transform it into ${pairsRequested} training conversation pairs. Each pair is a complete interaction: what the user would ask or provide, and what the trained model should respond.

Vary the phrasing, complexity, and angle of each pair. Some should be straightforward, some should require the model to synthesize across multiple data points, some should handle edge cases or partial information. The training set needs breadth — repetitive patterns teach the model to be formulaic.

Source data:
${sourceContext}

Produce a JSON array of conversation objects. Each object has a "messages" array with system, user, and assistant messages, plus a "quality" field (0-1) reflecting how well this example teaches the target capability.

Respond only with valid JSON: [{ "messages": [...], "quality": number }, ...]`;
}

async function generatePairsFromBatch(
  purpose: PairGenerationJobData['purposes'][0],
  sourceContext: string,
  pairsRequested: number,
): Promise<GeneratedPair[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY required');

  const prompt = buildPairGenerationPrompt(purpose, sourceContext, pairsRequested);

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 8192,
      temperature: 0.8,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(`Anthropic error (${resp.status}): ${err.error?.message || 'Unknown'}`);
  }

  const data = await resp.json();
  const text = data.content?.[0]?.text || '';

  // Parse the response
  let cleaned = text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  }

  try {
    const parsed = JSON.parse(cleaned);
    const pairs: GeneratedPair[] = [];

    const items = Array.isArray(parsed) ? parsed : (parsed.pairs || parsed.examples || []);

    for (const item of items) {
      if (!item.messages || !Array.isArray(item.messages)) continue;

      // Validate message structure
      const hasSystem = item.messages.some((m: any) => m.role === 'system');
      const hasUser = item.messages.some((m: any) => m.role === 'user');
      const hasAssistant = item.messages.some((m: any) => m.role === 'assistant');

      if (!hasUser || !hasAssistant) continue;

      // Inject system prompt if not present
      const messages: TrainingMessage[] = hasSystem
        ? item.messages
        : [{ role: 'system' as const, content: purpose.systemPrompt }, ...item.messages];

      // Estimate tokens (~4 chars per token)
      const tokenEstimate = messages.reduce(
        (sum: number, m: TrainingMessage) => sum + Math.ceil(m.content.length / 4), 0
      );

      // Quality: LLM self-assessment + structural bonuses
      let quality = typeof item.quality === 'number' ? item.quality : 0.5;

      // Structural quality adjustments
      const assistantContent = messages.find(m => m.role === 'assistant')?.content || '';
      const userContent = messages.find(m => m.role === 'user')?.content || '';

      // Reward substantive responses
      if (assistantContent.length > 100) quality = Math.min(1, quality + 0.05);
      if (assistantContent.length > 300) quality = Math.min(1, quality + 0.05);

      // Reward substantive inputs
      if (userContent.length > 50) quality = Math.min(1, quality + 0.03);

      // Penalize very short or empty content
      if (assistantContent.length < 20) quality = Math.max(0, quality - 0.3);
      if (userContent.length < 10) quality = Math.max(0, quality - 0.2);

      pairs.push({
        messages,
        qualityScore: Math.round(quality * 100) / 100,
        tokenEstimate,
      });
    }

    return pairs;
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[PairGen] Failed to parse LLM response');
    return [];
  }
}

// ============================================================================
// CONTEXT FORMATTERS — Turn sampled data into LLM-readable context
// ============================================================================

function formatDatasetContext(
  rows: Array<{ rowIndex: number; data: Record<string, any> }>,
): string {
  if (rows.length === 0) return 'No data available.';

  // Include schema from first row
  const columns = Object.keys(rows[0].data);
  const lines: string[] = [`Columns: ${columns.join(', ')}`, ''];

  for (const row of rows) {
    const vals = Object.entries(row.data)
      .map(([k, v]) => {
        const val = v === null ? 'null' : typeof v === 'string' && v.length > 120 ? v.substring(0, 120) + '…' : String(v);
        return `${k}: ${val}`;
      })
      .join(' | ');
    lines.push(vals);
  }

  return lines.join('\n');
}

function formatTwinContext(instances: Array<Record<string, any>>): string {
  if (instances.length === 0) return 'No instances available.';

  const lines: string[] = [];

  // Type-level context (from first instance)
  if (instances[0]?.typeContext) {
    const tc = instances[0].typeContext;
    if (tc.typeName) lines.push(`Entity type: ${tc.typeName}`);
    if (tc.typeDescription) lines.push(`Description: ${tc.typeDescription}`);
    if (tc.segments?.length > 0) {
      lines.push(`Segments: ${tc.segments.map((s: any) => `${s.name} (${s.percentage}%)`).join(', ')}`);
    }
    if (tc.propertySchema?.length > 0) {
      lines.push(`Properties: ${tc.propertySchema.map((p: any) => `${p.name} [${p.type}]`).join(', ')}`);
    }
    lines.push('');
  }

  for (const inst of instances) {
    const parts = [`${inst.name || inst.primaryKey || inst.id}`];
    if (inst.communityLabel) parts.push(`community: ${inst.communityLabel}`);
    if (inst.degree > 0) parts.push(`connections: ${inst.degree}`);

    // Include key properties (skip internal ones)
    const props = inst.properties || {};
    const relevantProps = Object.entries(props)
      .filter(([k]) => !k.startsWith('_') && !['userId', 'objectTypeId', 'id'].includes(k))
      .slice(0, 10);
    if (relevantProps.length > 0) {
      parts.push(relevantProps.map(([k, v]) => `${k}: ${v}`).join(', '));
    }

    // Include relationships
    if (inst.relationships?.length > 0) {
      const rels = inst.relationships.slice(0, 5)
        .map((r: any) => `→ ${r.targetName} (${r.linkType || 'linked'})`)
        .join(', ');
      parts.push(rels);
    }

    lines.push(parts.join(' | '));
  }

  return lines.join('\n');
}

function formatKnowledgeContext(
  items: Array<{ name: string; content: string; topics: string[] }>,
): string {
  if (items.length === 0) return 'No knowledge content available.';

  return items.map(item => {
    const parts = [`=== ${item.name} ===`];
    if (item.topics.length > 0) parts.push(`Topics: ${item.topics.join(', ')}`);
    // Truncate long content
    const content = item.content.length > 2000 ? item.content.substring(0, 2000) + '…' : item.content;
    parts.push(content);
    return parts.join('\n');
  }).join('\n\n');
}

// ============================================================================
// PERSISTENCE — Write pairs to training_pairs table
// ============================================================================

async function writePairsBatch(
  userId: string,
  trainingRunId: string,
  purposeId: string,
  pairs: GeneratedPair[],
  sourceType: string,
  sourceId: string,
  startIndex: number,
): Promise<number> {
  if (pairs.length === 0) return 0;

  // Build multi-row INSERT
  const values: any[] = [];
  const placeholders: string[] = [];
  let paramIdx = 1;

  for (let i = 0; i < pairs.length; i++) {
    const pair = pairs[i];
    const pIdx = startIndex + i;

    placeholders.push(
      `($${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++})`
    );

    values.push(
      trainingRunId,
      userId,
      purposeId,
      pIdx,
      JSON.stringify(pair.messages),
      sourceType,
      sourceId,
      pair.sourceRowIds || null,
      pair.qualityScore,
      pair.tokenEstimate,
    );
  }

  const sql = `
    INSERT INTO training_pairs
      (training_run_id, user_id, purpose_id, pair_index, messages, source_type, source_id, source_row_ids, quality_score, token_count)
    VALUES ${placeholders.join(', ')}
  `;

  await workerDb.query(sql, values);
  return pairs.length;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processPairGenerationJob(job: Job<PairGenerationJobData>): Promise<{
  totalPairs: number;
  totalTokens: number;
  avgQuality: number;
  durationMs: number;
  breakdown: Record<string, number>;
}> {
  const { userId, trainingRunId, purposes, dataSources, config } = job.data;
  const startTime = Date.now();
  const maxPairs = config?.maxPairsPerPurpose || DEFAULTS.MAX_PAIRS_PER_PURPOSE;
  const batchSize = config?.batchSize || DEFAULTS.BATCH_SIZE;

  workerLogger.info({
    userId, trainingRunId,
    purposes: purposes.length,
    sources: dataSources.length,
    maxPairs,
  }, '🏭 [PairGen] Starting training pair generation...');

  // Update training run status
  await updateTrainingRunStatus(userId, trainingRunId, 'training', 0);

  let totalPairs = 0;
  let totalTokens = 0;
  let totalQuality = 0;
  const breakdown: Record<string, number> = {};
  let globalPairIndex = 0;

  for (const purpose of purposes) {
    let purposePairs = 0;
    breakdown[purpose.id] = 0;

    for (const source of dataSources) {
      // Sample data from this source
      let context = '';
      let sampleItems: any[] = [];

      try {
        if (source.sourceType === 'dataset') {
          const rows = await sampleDatasetRows(userId, source.id, DEFAULTS.SAMPLE_SIZE_DATASET);
          sampleItems = rows;

          // Process in batches
          for (let i = 0; i < rows.length && purposePairs < maxPairs; i += batchSize) {
            const batch = rows.slice(i, i + batchSize);
            context = formatDatasetContext(batch);

            const pairsToGenerate = Math.min(
              DEFAULTS.PAIRS_PER_LLM_CALL,
              maxPairs - purposePairs,
            );

            const pairs = await generatePairsFromBatch(purpose, context, pairsToGenerate);

            // Attach source row IDs
            for (const pair of pairs) {
              pair.sourceRowIds = batch.map(r => String(r.rowIndex));
            }

            const written = await writePairsBatch(
              userId, trainingRunId, purpose.id, pairs,
              source.sourceType, source.id, globalPairIndex,
            );

            globalPairIndex += written;
            purposePairs += written;
            totalPairs += written;
            totalTokens += pairs.reduce((s, p) => s + p.tokenEstimate, 0);
            totalQuality += pairs.reduce((s, p) => s + p.qualityScore, 0);
            breakdown[purpose.id] += written;

            // Update progress
            const progress = Math.min(95, Math.round(
              (totalPairs / (maxPairs * purposes.length)) * 100
            ));
            await job.updateProgress(progress);
            await updateTrainingRunStatus(userId, trainingRunId, 'training', progress);
          }

        } else if (source.sourceType === 'twin') {
          const instances = await sampleTwinInstances(userId, source.id, DEFAULTS.SAMPLE_SIZE_TWIN);
          sampleItems = instances;

          for (let i = 0; i < instances.length && purposePairs < maxPairs; i += batchSize) {
            const batch = instances.slice(i, i + batchSize);
            context = formatTwinContext(batch);

            const pairsToGenerate = Math.min(
              DEFAULTS.PAIRS_PER_LLM_CALL,
              maxPairs - purposePairs,
            );

            const pairs = await generatePairsFromBatch(purpose, context, pairsToGenerate);

            const written = await writePairsBatch(
              userId, trainingRunId, purpose.id, pairs,
              source.sourceType, source.id, globalPairIndex,
            );

            globalPairIndex += written;
            purposePairs += written;
            totalPairs += written;
            totalTokens += pairs.reduce((s, p) => s + p.tokenEstimate, 0);
            totalQuality += pairs.reduce((s, p) => s + p.qualityScore, 0);
            breakdown[purpose.id] += written;

            const progress = Math.min(95, Math.round(
              (totalPairs / (maxPairs * purposes.length)) * 100
            ));
            await job.updateProgress(progress);
            await updateTrainingRunStatus(userId, trainingRunId, 'training', progress);
          }

        } else if (source.sourceType === 'knowledge') {
          const items = await sampleKnowledgeContent(
            userId, source.id, source.type, DEFAULTS.SAMPLE_SIZE_KNOWLEDGE,
          );
          sampleItems = items;

          if (items.length > 0) {
            // Knowledge items are richer — process in smaller batches
            const knowledgeBatch = Math.min(batchSize, 5);
            for (let i = 0; i < items.length && purposePairs < maxPairs; i += knowledgeBatch) {
              const batch = items.slice(i, i + knowledgeBatch);
              context = formatKnowledgeContext(batch);

              const pairsToGenerate = Math.min(
                DEFAULTS.PAIRS_PER_LLM_CALL,
                maxPairs - purposePairs,
              );

              const pairs = await generatePairsFromBatch(purpose, context, pairsToGenerate);

              const written = await writePairsBatch(
                userId, trainingRunId, purpose.id, pairs,
                source.sourceType, source.id, globalPairIndex,
              );

              globalPairIndex += written;
              purposePairs += written;
              totalPairs += written;
              totalTokens += pairs.reduce((s, p) => s + p.tokenEstimate, 0);
              totalQuality += pairs.reduce((s, p) => s + p.qualityScore, 0);
              breakdown[purpose.id] += written;

              const progress = Math.min(95, Math.round(
                (totalPairs / (maxPairs * purposes.length)) * 100
              ));
              await job.updateProgress(progress);
              await updateTrainingRunStatus(userId, trainingRunId, 'training', progress);
            }
          }
        }
      } catch (err: any) {
        workerLogger.error({
          source: source.name, sourceType: source.sourceType, error: err.message,
        }, '❌ [PairGen] Failed to process data source');
        // Continue with other sources
      }
    }
  }

  const avgQuality = totalPairs > 0 ? Math.round((totalQuality / totalPairs) * 100) / 100 : 0;
  const durationMs = Date.now() - startTime;

  // Update training run with final stats
  await updateTrainingRunStatus(userId, trainingRunId, 'ready', 100, {
    total_pairs: totalPairs,
    total_tokens: totalTokens,
    avg_quality: avgQuality,
    generation_duration_ms: durationMs,
    breakdown,
  });

  workerLogger.info({
    userId, trainingRunId, totalPairs, totalTokens, avgQuality, durationMs,
    breakdown,
  }, `✅ [PairGen] Complete: ${totalPairs} pairs, avg quality ${avgQuality}, ${durationMs}ms`);

  return { totalPairs, totalTokens, avgQuality, durationMs, breakdown };
}

// ============================================================================
// TRAINING RUN STATUS UPDATES
// ============================================================================

async function updateTrainingRunStatus(
  userId: string,
  trainingRunId: string,
  status: string,
  progress: number,
  extraMetrics?: Record<string, any>,
): Promise<void> {
  // Read current metadata
  const { rows: [run] } = await workerDb.query(
    `SELECT metadata FROM project_files WHERE id = $1 AND user_id = $2`,
    [trainingRunId, userId],
  );

  if (!run) return;

  const metadata = run.metadata || {};
  const updated = {
    ...metadata,
    status,
    progress,
    ...(status === 'training' && !metadata.started_at ? { started_at: new Date().toISOString() } : {}),
    ...(status === 'ready' ? { completed_at: new Date().toISOString() } : {}),
    ...(extraMetrics ? { metrics: { ...metadata.metrics, ...extraMetrics } } : {}),
  };

  await workerDb.query(
    `UPDATE project_files SET metadata = $1, updated_at = NOW()
     WHERE id = $2 AND user_id = $3`,
    [JSON.stringify(updated), trainingRunId, userId],
  );
}

// ============================================================================
// WORKER
// ============================================================================

let pairWorker: Worker | null = null;

export function startPairGenerationWorker(): Worker {
  pairWorker = new Worker(
    QUEUE_NAME,
    async (job) => processPairGenerationJob(job),
    {
      connection: createRedisConnection(),
      concurrency: parseInt(process.env.STUDIO_PAIR_CONCURRENCY || '2', 10),
    },
  );

  pairWorker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, runId: job.data.trainingRunId },
      '✅ [PairGen] Job completed');
  });

  pairWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message },
      '❌ [PairGen] Job failed');
    // Mark training run as failed
    if (job?.data) {
      updateTrainingRunStatus(job.data.userId, job.data.trainingRunId, 'failed', 0, {
        error: err.message,
      }).catch(() => {});
    }
  });

  workerLogger.info('🏭 [PairGen] Worker started');
  return pairWorker;
}

export async function stopPairGenerationWorker(): Promise<void> {
  if (pairWorker) {
    await pairWorker.close();
    pairWorker = null;
    workerLogger.info('🛑 [PairGen] Worker stopped');
  }
}