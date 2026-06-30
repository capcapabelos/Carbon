// lib/workers/studio/training-pair-worker.ts — v5 (Industry-Grade Modular)
/**
 * Training Pair Generation Worker — Pure Orchestrator
 *
 * This file is ONLY the job coordinator. All business logic lives in
 * specialized modules following NVIDIA NeMo Data Designer patterns:
 *
 *   schema-profiler  → Analyze data shape, types, distributions, correlations
 *   prompt-builder   → Construct dynamic Jinja-style prompts from real data
 *   seed-generator   → LLM calls to produce seed pairs from constructed prompts
 *   pair-expander    → Template fill + 8 augmentation strategies
 *   quality-judge    → Reward model scoring (5-axis, Nemotron pattern)
 *   dedup-balancer   → MinHash LSH dedup + difficulty curriculum balancing
 *
 * Pipeline: Profile → Build Prompt → Generate Seeds → Expand → Judge → Balance → Persist
 *
 * COST MODEL:
 *   Seed generation:  1 call × ~6K tokens  ≈ $0.02
 *   Quality judging:  1-3 calls × ~4K each ≈ $0.03-0.08
 *   TOTAL: $0.05-0.10 per run (vs $0.01 in v3, but 20x quality gain)
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { readDatasetFromIceberg } from '@/lib/lakehouse/read-client';

// ── Module imports (the 7 specialized files) ──
import { profileSchema, type SchemaProfile } from './schema-profiler';
import { buildPrompt } from './prompt-builder';
import { generateSeeds, type SeedPair } from './seed-generator';
import { expandPairs, type GeneratedPair, type DifficultyLevel } from './pair-expander';
import { judgePairs, type JudgeScores } from './quality-judge';
import { deduplicateAndBalance } from './dedup-balancer';
import { adaptPurpose, type FullPurpose, type PipelineConfig } from './purpose-adapter';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';

// ============================================================================
// TYPES
// ============================================================================

export interface PairGenerationJobData {
  userId: string;
  workspaceId: string;               // Workspace context (stamped on INSERTs under RLS)
  trainingRunId: string;
  purposes: Array<FullPurpose>;      // Now receives the FULL purpose object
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
    qualityThreshold?: number;        // 0-1, default 0.6
    enableJudge?: boolean;            // default true
    enableDedup?: boolean;            // default true
    difficultyDistribution?: {
      easy: number;
      medium: number;
      hard: number;
    };
    llmModel?: string;                // Override model for seed generation
    judgeModel?: string;              // Override model for judging
    temperature?: number;             // Override temperature for seeds
  };
}

export interface PairGenerationResult {
  totalPairs: number;
  totalTokens: number;
  avgQuality: number;
  durationMs: number;
  breakdown: { seed: number; expand: number; diversify: number };
  qualityBreakdown: { judged: number; rejected: number; avgJudgeScore: number };
  difficultyBreakdown: { easy: number; medium: number; hard: number };
  pipelineSteps: PipelineStepLog[];
}

interface PipelineStepLog {
  step: string;
  durationMs: number;
  inputCount: number;
  outputCount: number;
  metadata?: Record<string, any>;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULTS = {
  MAX_PAIRS_PER_PURPOSE: 500,
  SAMPLE_SIZE: 1000,
  QUALITY_THRESHOLD: 0.6,
  DIFFICULTY_DISTRIBUTION: { easy: 0.40, medium: 0.35, hard: 0.25 },
  MIN_PAIRS: 10,             // OpenAI requires minimum 10 examples for fine-tuning
};

const QUEUE_NAME = 'studio-training-pairs';

// ============================================================================
// QUEUE
// ============================================================================

let pairQueue: Queue | null = null;

export function getPairQueue(): Queue {
  if (!pairQueue) pairQueue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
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
// DATA SAMPLING — Fetches raw rows from all source types
// ============================================================================

async function sampleDatasetRows(
  userId: string, datasetId: string, maxSample: number,
): Promise<{ rows: Array<{ rowIndex: number; data: Record<string, any> }>; totalCount: number }> {
  const { rows: [meta] } = await workerDb.query(
    `SELECT row_count, schema FROM datasets WHERE id = $1 AND created_by = $2`, [datasetId, userId],
  );
  const total = meta?.row_count || 0;
  if (total === 0) return { rows: [], totalCount: 0 };
  const schema = Array.isArray(meta?.schema) ? meta.schema : [];

  const sampleSize = Math.min(maxSample, total);
  let query: string;
  let params: any[];

  if (total <= sampleSize) {
    query = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index LIMIT $2`;
    params = [datasetId, sampleSize];
  } else {
    const step = Math.floor(total / sampleSize);
    const offset = Math.floor(Math.random() * step);
    query = `SELECT row_index, data FROM dataset_rows
             WHERE dataset_id = $1 AND (row_index + $2) % $3 = 0
             LIMIT $4`;
    params = [datasetId, offset, step, sampleSize];
  }

  // Route through the lakehouse read seam (Stage 0b · reader 'studio.training_pairs').
  // Defaults to Postgres (mode=off) → identical to before; flips to Iceberg via
  // lakehouse_read_flags. Like studio.digest, the Iceberg path can't replicate the
  // row_index stride/modulo sampling (no row_index until Phase 4), so it takes an
  // arbitrary limit-N sample — fine for an approximate training-pair sampler. The
  // synthetic row_index is the scan position; it is not consumed downstream.
  const __src = await resolveDatasetRowSource('studio.training_pairs', datasetId, { workspaceId: null });
  const { rows } = await __src.run<{ rows: Array<{ row_index: number; data: Record<string, any> }> }>({
    postgres: () => workerDb.query(query, params),
    iceberg: async () => {
      const ice = await readDatasetFromIceberg(datasetId, { schema, limit: sampleSize });
      return { rows: ice.map((r, i) => ({ row_index: i, data: r as Record<string, any> })) };
    },
  });
  return {
    rows: rows.map((r: any) => ({ rowIndex: r.row_index, data: r.data })),
    totalCount: total,
  };
}

async function sampleTwinInstances(
  userId: string, typeId: string, max: number,
): Promise<Array<Record<string, any>>> {
  const { neo4jQuery } = await import('@/lib/db/neo4j');
  const instances = await neo4jQuery<any>(
    `MATCH (o:Object {userId: $userId, objectTypeId: $typeId})
     RETURN o.id AS id, o.name AS name, properties(o) AS props LIMIT $limit`,
    { userId, typeId, limit: max }, 'READ',
  );
  return instances.map((i: any) => {
    const clean: Record<string, any> = { name: i.name };
    for (const [k, v] of Object.entries(i.props || {})) {
      if (!k.startsWith('_') && !['userId', 'objectTypeId', 'id'].includes(k)) clean[k] = v;
    }
    return clean;
  });
}

async function sampleKnowledgeContent(
  userId: string, itemId: string, itemType: string, max: number,
): Promise<Array<Record<string, any>>> {
  const query = itemType === 'folder'
    ? `SELECT name, metadata FROM project_files WHERE parent_id = $1 AND created_by = $2 AND trash_status = 'active' ORDER BY name LIMIT $3`
    : `SELECT name, metadata FROM project_files WHERE id = $1 AND created_by = $2 LIMIT $3`;
  const { rows } = await workerDb.query(query, [itemId, userId, max]);
  return rows.map((r: any) => ({
    name: r.name,
    content: r.metadata?.content || r.metadata?.summary || '',
    topics: (r.metadata?.topics || []).join(', '),
  })).filter((r: any) => r.content);
}

/**
 * Collects sample data from all configured data sources.
 * This is the "seed dataset" in NeMo Data Designer terminology.
 */
async function collectSampleData(
  userId: string,
  dataSources: PairGenerationJobData['dataSources'],
): Promise<{ rows: Array<Record<string, any>>; totalSourceRows: number }> {
  const allRows: Array<Record<string, any>> = [];
  let totalSourceRows = 0;

  for (const source of dataSources) {
    if (source.sourceType === 'dataset') {
      const { rows, totalCount } = await sampleDatasetRows(userId, source.id, DEFAULTS.SAMPLE_SIZE);
      allRows.push(...rows.map(r => r.data));
      totalSourceRows += totalCount;
    } else if (source.sourceType === 'twin') {
      const instances = await sampleTwinInstances(userId, source.id, DEFAULTS.SAMPLE_SIZE);
      allRows.push(...instances);
      totalSourceRows += instances.length;
    } else if (source.sourceType === 'knowledge') {
      const items = await sampleKnowledgeContent(userId, source.id, source.type, 50);
      allRows.push(...items);
      totalSourceRows += items.length;
    }
  }

  return { rows: allRows, totalSourceRows };
}

// ============================================================================
// PERSISTENCE
// ============================================================================

async function writePairsBatch(
  userId: string, workspaceId: string, runId: string, purposeId: string,
  pairs: GeneratedPair[], sourceType: string, sourceId: string, startIdx: number,
): Promise<number> {
  if (pairs.length === 0) return 0;

  const values: any[] = [];
  const placeholders: string[] = [];
  let idx = 1;

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    placeholders.push(
      `($${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++})`
    );
    values.push(
      runId, workspaceId, userId, purposeId, startIdx + i,
      JSON.stringify(p.messages), sourceType, sourceId,
      p.sourceRowIds || null, p.qualityScore, p.tokenEstimate,
      JSON.stringify({
        phase: p.phase,
        difficulty: p.difficulty,
        strategy: p.strategy || null,
        judgeScores: p.judgeScores || null,
      }),
    );
  }

  await workerDb.query(
    `INSERT INTO training_pairs
       (training_run_id, workspace_id, created_by, purpose_id, pair_index, messages,
        source_type, source_id, source_row_ids, quality_score, token_count, metadata)
     VALUES ${placeholders.join(',')}`,
    values,
  );
  return pairs.length;
}

async function updateRunStatus(
  userId: string, runId: string, status: string, progress: number,
  extra?: Record<string, any>,
): Promise<void> {
  const { rows: [run] } = await workerDb.query(
    `SELECT metadata FROM project_files WHERE id=$1 AND created_by=$2`,
    [runId, userId],
  );
  if (!run) return;
  const md = run.metadata || {};
  await workerDb.query(
    `UPDATE project_files SET metadata=$1, updated_at=NOW() WHERE id=$2 AND created_by=$3`,
    [JSON.stringify({
      ...md, status, progress,
      ...(status === 'training' && !md.started_at ? { started_at: new Date().toISOString() } : {}),
      ...(status === 'ready' ? { completed_at: new Date().toISOString() } : {}),
      ...(extra ? { metrics: { ...md.metrics, ...extra } } : {}),
    }), runId, userId],
  );
}

// ============================================================================
// PIPELINE STEP RUNNER — Timed execution with structured logging
// ============================================================================

async function runStep<T>(
  name: string,
  inputCount: number,
  fn: () => Promise<T>,
  logger: typeof workerLogger,
): Promise<{ result: T; log: PipelineStepLog }> {
  const start = Date.now();
  logger.info({ step: name, inputCount }, `⏳ [${name}] Starting...`);

  const result = await fn();
  const durationMs = Date.now() - start;

  let outputCount = 0;
  if (Array.isArray(result)) outputCount = result.length;
  else if (result && typeof result === 'object' && 'columns' in (result as any)) {
    outputCount = (result as any).columns?.length || 0;
  }

  logger.info({ step: name, durationMs, outputCount }, `✅ [${name}] Done (${durationMs}ms)`);

  return {
    result,
    log: { step: name, durationMs, inputCount, outputCount },
  };
}

// ============================================================================
// JOB PROCESSOR — The 6-step pipeline
// ============================================================================

async function processJob(job: Job<PairGenerationJobData>): Promise<PairGenerationResult> {
  const { userId, workspaceId, trainingRunId, purposes, dataSources, config } = job.data;
  const startTime = Date.now();

  const pipelineSteps: PipelineStepLog[] = [];
  let totalPairs = 0;
  let totalTokens = 0;
  let totalQuality = 0;
  let globalIndex = 0;
  const phaseCounts = { seed: 0, expand: 0, diversify: 0 };
  let totalJudged = 0;
  let totalRejected = 0;
  let totalJudgeScore = 0;

  workerLogger.info({
    userId, trainingRunId,
    purposes: purposes.length,
    sources: dataSources.length,
  }, '🏭 [PairGen v5] Starting modular pipeline...');

  await updateRunStatus(userId, trainingRunId, 'training', 5);
  await job.updateProgress(5);

  // ══════════════════════════════════════════════════════════════
  // STEP 0: COLLECT SAMPLE DATA
  // ══════════════════════════════════════════════════════════════

  const { result: sampleData, log: collectLog } = await runStep(
    'collect-data', dataSources.length,
    () => collectSampleData(userId, dataSources),
    workerLogger,
  );
  pipelineSteps.push({ ...collectLog, outputCount: sampleData.rows.length });

  if (sampleData.rows.length === 0) {
    workerLogger.warn('No data rows found from any source');
    await updateRunStatus(userId, trainingRunId, 'ready', 100, { total_pairs: 0, error: 'no_data' });
    return {
      totalPairs: 0, totalTokens: 0, avgQuality: 0,
      durationMs: Date.now() - startTime, breakdown: phaseCounts,
      qualityBreakdown: { judged: 0, rejected: 0, avgJudgeScore: 0 },
      difficultyBreakdown: { easy: 0, medium: 0, hard: 0 },
      pipelineSteps,
    };
  }

  const smartMax = Math.min(
    config?.maxPairsPerPurpose || DEFAULTS.MAX_PAIRS_PER_PURPOSE,
    Math.max(sampleData.totalSourceRows * 3, 20),
  );

  await job.updateProgress(10);

  for (let pi = 0; pi < purposes.length; pi++) {
    const purpose = purposes[pi];
    const allSampleRows = sampleData.rows;

    // ══════════════════════════════════════════════════════════════
    // STEP 1: PROFILE SCHEMA
    // ══════════════════════════════════════════════════════════════

    const { result: schema, log: profileLog } = await runStep(
      'profile-schema', allSampleRows.length,
      async () => profileSchema(allSampleRows.slice(0, 200), sampleData.totalSourceRows),
      workerLogger,
    );
    pipelineSteps.push(profileLog);
    await job.updateProgress(15);

    // ══════════════════════════════════════════════════════════════
    // STEP 1.5: ADAPT PURPOSE → PIPELINE CONFIG
    // This is where the purpose becomes concrete configuration.
    // Every subsequent step reads from pipeConfig, NOT from raw purpose.
    // ══════════════════════════════════════════════════════════════

    const pipeConfig = adaptPurpose(purpose, schema, {
      maxPairsPerPurpose: config?.maxPairsPerPurpose || DEFAULTS.MAX_PAIRS_PER_PURPOSE,
      qualityThreshold: config?.qualityThreshold,
      enableJudge: config?.enableJudge,
      enableDedup: config?.enableDedup,
    });

    const perPurposeMax = Math.min(
      pipeConfig.balance.maxPairs,
      Math.max(sampleData.totalSourceRows * 3, 20),
    );

    workerLogger.info({
      purpose: pipeConfig.purposeTitle,
      taskCategory: pipeConfig.taskCategory,
      isCanvas: (pipeConfig as any).isCanvasAgent,
      promptStyle: pipeConfig.prompt.promptStyle,
      seedCount: pipeConfig.seeds.count,
      strategies: pipeConfig.expansion.strategies.filter(s => s.enabled).length,
      judgeEnabled: pipeConfig.judge.enabled,
      perPurposeMax,
    }, `[PipeConfig] Purpose "${pipeConfig.purposeTitle}" adapted to ${pipeConfig.taskCategory} pipeline`);

    // ══════════════════════════════════════════════════════════════
    // STEP 2: BUILD PROMPT — uses pipeConfig.prompt for style/focus
    // ══════════════════════════════════════════════════════════════

    const { result: prompt, log: promptLog } = await runStep(
      'build-prompt', schema.columns.length,
      async () => buildPrompt(
        {
          id: pipeConfig.purposeId,
          title: pipeConfig.purposeTitle,
          taskType: pipeConfig.taskCategory,
          systemPrompt: pipeConfig.prompt.systemMessage,
          inputTemplate: pipeConfig.prompt.inputStructure,
          outputFormat: pipeConfig.prompt.outputStructure,
        },
        schema,
        allSampleRows,
      ),
      workerLogger,
    );
    pipelineSteps.push(promptLog);
    await job.updateProgress(20);

    // ══════════════════════════════════════════════════════════════
    // STEP 3: GENERATE SEEDS — uses pipeConfig.seeds for count/temp
    // ══════════════════════════════════════════════════════════════

    const { result: seeds, log: seedLog } = await runStep(
      'generate-seeds', 1,
      async () => generateSeeds(prompt, {
        model: config?.llmModel,
        temperature: pipeConfig.seeds.temperature,
      }),
      workerLogger,
    );
    pipelineSteps.push(seedLog);
    await job.updateProgress(40);
    await updateRunStatus(userId, trainingRunId, 'training', 40);

    // ══════════════════════════════════════════════════════════════
    // STEP 4: EXPAND PAIRS — uses pipeConfig.expansion for strategies
    // ══════════════════════════════════════════════════════════════

    const expandTarget = Math.floor(perPurposeMax * pipeConfig.expansion.maxExpandRatio);

    const { result: expandedPairs, log: expandLog } = await runStep(
      'expand-pairs', seeds.length,
      async () => expandPairs(seeds, allSampleRows, pipeConfig.prompt.systemMessage, schema, expandTarget),
      workerLogger,
    );
    pipelineSteps.push(expandLog);
    await job.updateProgress(60);
    await updateRunStatus(userId, trainingRunId, 'training', 60);

    let allPairs = expandedPairs;

    // ══════════════════════════════════════════════════════════════
    // STEP 5: JUDGE QUALITY — uses pipeConfig.judge for weights/threshold
    // ══════════════════════════════════════════════════════════════

    if (pipeConfig.judge.enabled && allPairs.length > 0) {
      const beforeCount = allPairs.length;
      const { result: judgedPairs, log: judgeLog } = await runStep(
        'judge-quality', allPairs.length,
        async () => judgePairs(
          allPairs,
          {
            id: pipeConfig.purposeId,
            title: pipeConfig.purposeTitle,
            taskType: pipeConfig.taskCategory,
            systemPrompt: pipeConfig.prompt.systemMessage,
            inputTemplate: pipeConfig.prompt.inputStructure,
            outputFormat: pipeConfig.prompt.outputStructure,
          },
          pipeConfig.judge.threshold,
          { model: config?.judgeModel, batchSize: pipeConfig.judge.batchSize },
        ),
        workerLogger,
      );
      pipelineSteps.push(judgeLog);
      totalJudged += beforeCount;
      totalRejected += beforeCount - judgedPairs.length;
      totalJudgeScore += judgedPairs.reduce((s, p) => s + (p.judgeScores?.overall || p.qualityScore), 0);
      allPairs = judgedPairs;
    }

    await job.updateProgress(75);
    await updateRunStatus(userId, trainingRunId, 'training', 75);

    // ══════════════════════════════════════════════════════════════
    // STEP 6: DEDUPLICATE & BALANCE — uses pipeConfig.balance
    // ══════════════════════════════════════════════════════════════

    if (pipeConfig.balance.enabled && allPairs.length > 0) {
      const { result: balancedPairs, log: dedupLog } = await runStep(
        'dedup-balance', allPairs.length,
        async () => deduplicateAndBalance(allPairs, perPurposeMax, pipeConfig.balance.difficultyDistribution),
        workerLogger,
      );
      pipelineSteps.push(dedupLog);
      allPairs = balancedPairs;
    } else {
      allPairs = allPairs.slice(0, perPurposeMax);
    }

    // ── Enforce minimum pair count (OpenAI requires ≥10 for fine-tuning) ──
    if (allPairs.length < DEFAULTS.MIN_PAIRS && allPairs.length > 0) {
      workerLogger.warn({
        current: allPairs.length,
        minimum: DEFAULTS.MIN_PAIRS,
      }, `[PairGen] Below minimum (${allPairs.length}/${DEFAULTS.MIN_PAIRS}) — relaxing judge threshold to recover pairs`);

      // Re-include pairs that were rejected by the judge but are above a lower threshold
      if (pipeConfig.judge.enabled && expandedPairs.length > allPairs.length) {
        const relaxedThreshold = Math.max(pipeConfig.judge.threshold - 0.2, 0.3);
        const recovered = expandedPairs
          .filter(p => !allPairs.includes(p))
          .filter(p => p.qualityScore >= relaxedThreshold)
          .sort((a, b) => b.qualityScore - a.qualityScore)
          .slice(0, DEFAULTS.MIN_PAIRS - allPairs.length);
        if (recovered.length > 0) {
          allPairs.push(...recovered);
          workerLogger.info({ recovered: recovered.length, total: allPairs.length },
            `[PairGen] Recovered ${recovered.length} pairs with relaxed threshold (${relaxedThreshold})`);
        }
      }
    }

    await job.updateProgress(90);
    await updateRunStatus(userId, trainingRunId, 'training', 90);

    // ── Phase accounting ──
    for (const p of allPairs) {
      if (p.phase === 'seed') phaseCounts.seed++;
      else if (p.phase === 'expand') phaseCounts.expand++;
      else phaseCounts.diversify++;
    }

    // ── Persist ──
    const written = await writePairsBatch(
      userId, workspaceId, trainingRunId, purpose.id, allPairs,
      dataSources[0]?.sourceType || 'dataset',
      dataSources[0]?.id || '',
      globalIndex,
    );
    globalIndex += written;
    totalPairs += written;
    totalTokens += allPairs.reduce((s, p) => s + p.tokenEstimate, 0);
    totalQuality += allPairs.reduce((s, p) => s + p.qualityScore, 0);
  }

  // ── Finalize ──
  await job.updateProgress(95);

  const avgQuality = totalPairs > 0 ? Math.round((totalQuality / totalPairs) * 100) / 100 : 0;
  const avgJudgeScore = (totalJudged - totalRejected) > 0
    ? Math.round((totalJudgeScore / (totalJudged - totalRejected)) * 100) / 100 : 0;
  const durationMs = Date.now() - startTime;

  const result: PairGenerationResult = {
    totalPairs, totalTokens, avgQuality, durationMs,
    breakdown: phaseCounts,
    qualityBreakdown: { judged: totalJudged, rejected: totalRejected, avgJudgeScore },
    difficultyBreakdown: { easy: 0, medium: 0, hard: 0 },
    pipelineSteps,
  };

  await updateRunStatus(userId, trainingRunId, 'ready', 100, {
    total_pairs: totalPairs,
    total_tokens: totalTokens,
    avg_quality: avgQuality,
    avg_judge_score: avgJudgeScore,
    generation_duration_ms: durationMs,
    phase_breakdown: phaseCounts,
    quality_breakdown: result.qualityBreakdown,
    pipeline_steps: pipelineSteps.map(s => ({
      step: s.step, duration_ms: s.durationMs,
      input: s.inputCount, output: s.outputCount,
    })),
  });

  workerLogger.info({
    totalPairs, totalTokens, avgQuality, avgJudgeScore, durationMs, phaseCounts,
    pipeline: pipelineSteps.map(s => `${s.step}: ${s.durationMs}ms (${s.inputCount}→${s.outputCount})`),
  }, `✅ [PairGen v5] Complete: ${totalPairs} pairs in ${(durationMs / 1000).toFixed(1)}s`);

  return result;
}

// ============================================================================
// WORKER
// ============================================================================

let pairWorker: Worker | null = null;

export function startPairGenerationWorker(): Worker {
  pairWorker = new Worker(QUEUE_NAME, async (job) => processJob(job), {
    connection: createRedisConnection(),
    concurrency: 2,
  });

  pairWorker.on('completed', (job) =>
    workerLogger.info({ jobId: job.id }, '✅ [PairGen v5] Job completed'));
  pairWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, '❌ [PairGen v5] Job failed');
    if (job?.data) {
      updateRunStatus(job.data.userId, job.data.trainingRunId, 'failed', 0, { error: err.message }).catch(() => {});
    }
  });

  workerLogger.info('🏭 [PairGen v5] Worker started — modular pipeline');
  return pairWorker;
}

export async function stopPairGenerationWorker(): Promise<void> {
  if (pairWorker) { await pairWorker.close(); pairWorker = null; }
}
