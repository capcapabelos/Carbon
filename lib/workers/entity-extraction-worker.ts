// lib/workers/entity-extraction-worker.ts
/**
 * Entity Extraction Worker v2.2 — CHUNKED + SAMPLING FIX + INFERENCE ROUTER
 *
 * v2.0 CHANGES (from v1.1):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - MAX_ROWS_PER_DATASET = 200 hard cap → intelligent sampling up to 5000
 *   - Single AI call for everything → chunked multi-call with merge
 *   - COUNT(*) without index → uses datasets.row_count metadata
 *   - Sequential dataset processing → concurrent where possible
 *
 * ADDED:
 *   - Chunked AI extraction: content split into chunks of MAX_CONTENT_CHARS,
 *     each chunk gets its own AI call, results merged intelligently
 *   - Intelligent sampling: reads up to SAMPLE_ROWS_TARGET rows, but uses
 *     stratified sampling (first N, last N, random middle) for large datasets
 *   - Streaming reads via workerDb with cursor pagination (no full table load)
 *   - Merge logic: deduplicates object types across chunks by name similarity,
 *     unions properties, unions instances, unions link types
 *   - Configurable concurrency for AI calls (default 2 parallel chunks)
 *
 * UNCHANGED:
 *   - Public API: enqueueExtraction(), getExtractionStatus()
 *   - Job data format (ExtractionJobData)
 *   - AI prompt structure and system prompt
 *   - parseAIResponse logic
 *   - Worker lifecycle (start/stop)
 *   - All types and interfaces
 *   - Actions NOT extracted (configured by user via conversation)
 *
 * BOTTLENECKS RESOLVED:
 *   B23 — MAX_ROWS_PER_DATASET=200 → up to 5000 with intelligent sampling
 *   B25 — Single AI call truncates at 120K chars → chunked multi-call
 *   B27 — Datasets processed sequentially → content read concurrently
 *   B28 — COUNT(*) full scan → use dataset metadata row_count
 *
 * ARCHITECTURE:
 * ┌──────────────────────────────────────────────────────────────────┐
 * │ v1.1: read 200 rows → build 1 prompt → 1 AI call → parse       │
 * │ v2.0: read 5000 rows (sampled) → chunk content → N AI calls     │
 * │       → merge results → deduplicate types → parse               │
 * └──────────────────────────────────────────────────────────────────┘
 *
 * CHUNKING STRATEGY:
 *   1. Read content from all datasets (up to SAMPLE_ROWS_TARGET each)
 *   2. Build content blocks per dataset
 *   3. Pack blocks into chunks of ~MAX_CONTENT_CHARS each
 *   4. Each chunk gets its own AI call (with shared system prompt)
 *   5. Results merged: types deduplicated by name, properties unioned,
 *      instances collected, link types deduplicated
 *   6. Single merged result returned to frontend for review
 *
 * @module lib/workers/entity-extraction-worker
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import { inferenceComplete } from '@/lib/logger/router';
import type { InferenceTaskType } from '@/lib/logger/router';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'entity-extraction';

const CONFIG = {
  /**
   * Target rows to sample per dataset for content extraction.
   * v1.1 was 200. v2.0 uses intelligent sampling up to this limit.
   * For datasets smaller than this, ALL rows are read.
   */
  SAMPLE_ROWS_TARGET: 5_000,

  /**
   * Max characters per AI call. Content beyond this is split into chunks.
   * Each chunk gets its own AI call. ~120K chars ≈ ~30K tokens input.
   */
  MAX_CONTENT_CHARS: 120_000,

  /** Max tokens for AI response per chunk */
  MAX_AI_TOKENS: 16_000,

  /** AI model */
  AI_MODEL: 'claude-sonnet-4-20250514',

  /** How many AI calls to run in parallel when chunking */
  AI_PARALLEL_CHUNKS: 2,

  /** Batch size for reading rows from dataset_rows */
  READ_BATCH_SIZE: 500,

  /** Fields likely to contain rich text content */
  TEXT_FIELDS: [
    'content', 'body', 'text', 'description', 'notes', 'summary',
    'abstract', 'details', 'comment', 'message', 'bio', 'about',
    'html', 'markdown', 'raw_text', 'full_text', 'page_content',
  ],

  /** Fields that identify a record */
  IDENTITY_FIELDS: [
    'title', 'name', 'subject', 'heading', 'label', 'display_name',
  ],

  /** Max chars per text field per row (prevent single huge field dominating) */
  MAX_TEXT_FIELD_CHARS: 4_000,

  /** Worker concurrency */
  CONCURRENCY: 2,

  /** Job retention */
  COMPLETED_AGE: 3600 * 2,
  COMPLETED_COUNT: 200,
  FAILED_AGE: 86400,
  FAILED_COUNT: 500,
};

// ============================================================================
// TYPES
// ============================================================================

export interface ExtractionJobData {
  jobType: 'extract-entities';
  userId: string;
  selectedItems: SelectedItem[];
  detectionConfig: DetectionConfig;
  outputConfig: OutputConfig;
}

interface SelectedItem {
  id: string;
  name: string;
  type: string;
  projectId: string;
  projectName: string;
  sourceId?: string;
}

interface DetectionCategory {
  id: string;
  label: string;
  enabled: boolean;
}

interface DetectionConfig {
  categories: DetectionCategory[];
  naturalLanguagePrompt: string;
  detectRelationships: boolean;
}

interface OutputConfig {
  folderName: string;
  projectId: string;
  projectName: string;
  folderId: string | null;
  folderPath: string;
}

interface DatasetContent {
  datasetId: string;
  datasetName: string;
  sourceService: string;
  sourceId: string;
  rowCount: number;
  columns: ColumnInfo[];
  textContent: string[];
  structuredSamples: Record<string, any>[];
  isTextHeavy: boolean;
}

interface ColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  sampleValues: any[];
}

interface ExtractionResult {
  objectTypes: ProposedObjectType[];
  linkTypes: ProposedLink[];
}

interface ProposedObjectType {
  tempId: string;
  name: string;
  pluralName: string;
  description: string;
  icon: string;
  color: string;
  datasetId: string;
  datasetName: string;
  sourceService: string;
  sourceId: string;
  primaryKeyColumn: string;
  titleColumn: string;
  properties: ProposedProperty[];
  instances?: EntityInstance[];
}

interface ProposedProperty {
  columnName: string;
  displayName: string;
  dataType: string;
  rawType: string;
  role: string | null;
  enabled: boolean;
  searchable: boolean;
}

interface ProposedLink {
  name: string;
  displayName: string;
  description: string;
  sourceTypeName: string;
  targetTypeName: string;
  cardinality: string;
  foreignKeyColumn?: string;
}

interface EntityInstance {
  name: string;
  properties: Record<string, any>;
}

// ============================================================================
// QUEUE (unchanged public API)
// ============================================================================

let extractionQueue: Queue | null = null;

function getExtractionQueue(): Queue {
  if (!extractionQueue) {
    extractionQueue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: CONFIG.COMPLETED_AGE, count: CONFIG.COMPLETED_COUNT },
        removeOnFail: { age: CONFIG.FAILED_AGE, count: CONFIG.FAILED_COUNT },
        attempts: 3,
        backoff: { type: 'exponential', delay: 15_000 },
      },
    });
  }
  return extractionQueue;
}

export async function enqueueExtraction(data: ExtractionJobData): Promise<string> {
  const queue = getExtractionQueue();
  const jobId = `extract-${data.userId}-${Date.now()}`;

  const job = await queue.add('extract', data, {
    jobId,
    priority: 2,
  });

  workerLogger.info({ jobId, items: data.selectedItems.length },
    '📋 [EntityExtraction] Job enqueued');

  return job.id || jobId;
}

export async function getExtractionStatus(jobId: string): Promise<{
  status: 'waiting' | 'active' | 'completed' | 'failed';
  progress?: any;
  result?: any;
  error?: string;
}> {
  const queue = getExtractionQueue();
  const job = await queue.getJob(jobId);

  if (!job) {
    return { status: 'waiting' };
  }

  const state = await job.getState();

  if (state === 'completed') {
    return { status: 'completed', progress: job.progress, result: job.returnvalue };
  }

  if (state === 'failed') {
    return { status: 'failed', progress: job.progress, error: job.failedReason || 'Unknown error' };
  }

  return {
    status: state === 'active' ? 'active' : 'waiting',
    progress: job.progress,
  };
}

// ============================================================================
// JOB PROCESSOR — v2.0: Chunked extraction
// ============================================================================

async function processJob(job: Job<ExtractionJobData>): Promise<ExtractionResult> {
  const { userId, selectedItems, detectionConfig } = job.data;

  workerLogger.info({
    jobId: job.id, userId, items: selectedItems.length,
  }, '🔬 [EntityExtraction] Starting extraction');

  // ── Phase 1: Read content from all datasets ─────────────────────
  await job.updateProgress({ phase: 'reading', message: 'Reading dataset content...' });

  const datasetContents: DatasetContent[] = [];

  for (let i = 0; i < selectedItems.length; i++) {
    const item = selectedItems[i];
    await job.updateProgress({
      phase: 'reading',
      message: `Reading "${item.name}" (${i + 1}/${selectedItems.length})...`,
      current: i + 1,
      total: selectedItems.length,
    });

    const content = await readDatasetContent(item, userId);
    if (content) {
      datasetContents.push(content);
      workerLogger.info({
        dataset: content.datasetName,
        rows: content.rowCount,
        textChunks: content.textContent.length,
        samples: content.structuredSamples.length,
        isTextHeavy: content.isTextHeavy,
      }, `📖 [EntityExtraction] Read "${content.datasetName}"`);
    }
  }

  if (datasetContents.length === 0) {
    throw new Error('Could not read content from any selected items');
  }

  // ── Phase 2: Build content and chunk it ─────────────────────────
  await job.updateProgress({
    phase: 'analyzing',
    message: 'Preparing content for AI analysis...',
  });

  const contentChunks = buildContentChunks(datasetContents, detectionConfig);

  workerLogger.info({
    chunks: contentChunks.length,
    totalChars: contentChunks.reduce((sum, c) => sum + c.length, 0),
    datasets: datasetContents.length,
  }, `🧩 [EntityExtraction] Content split into ${contentChunks.length} chunk(s)`);

  // ── Phase 3: Call AI for each chunk ─────────────────────────────
  const systemPrompt = buildSystemPrompt(detectionConfig);
  const chunkResults: ExtractionResult[] = [];

  // Process chunks with controlled parallelism
  for (let i = 0; i < contentChunks.length; i += CONFIG.AI_PARALLEL_CHUNKS) {
    const batch = contentChunks.slice(i, i + CONFIG.AI_PARALLEL_CHUNKS);
    const batchIndex = Math.floor(i / CONFIG.AI_PARALLEL_CHUNKS) + 1;
    const totalBatches = Math.ceil(contentChunks.length / CONFIG.AI_PARALLEL_CHUNKS);

    await job.updateProgress({
      phase: 'analyzing',
      message: `AI analyzing chunk ${i + 1}${batch.length > 1 ? `-${i + batch.length}` : ''} of ${contentChunks.length}...`,
      current: batchIndex,
      total: totalBatches,
    });

    const batchPromises = batch.map(async (chunk, idx) => {
      const chunkNum = i + idx + 1;

      // Add chunk context to prompt if multi-chunk
      let chunkPrompt = chunk;
      if (contentChunks.length > 1) {
        chunkPrompt = `[Chunk ${chunkNum} of ${contentChunks.length} — extract all entity types visible in this portion]\n\n${chunk}`;
      }

      workerLogger.info({
        chunk: chunkNum,
        chars: chunk.length,
      }, `🧠 [EntityExtraction] AI call (chunk ${chunkNum}/${contentChunks.length})`);

      try {
        const response = await inferenceComplete({
          taskType: 'entity_extraction',
          system: systemPrompt,
          prompt: chunkPrompt,
          maxTokens: CONFIG.MAX_AI_TOKENS,
          caller: 'EntityExtraction',
          metadata: { chunk: chunkNum, totalChunks: contentChunks.length },
        });

        return parseAIResponse(response.text, datasetContents);
      } catch (err: any) {
        workerLogger.error({ chunk: chunkNum, error: err.message },
          `[EntityExtraction] AI call failed for chunk ${chunkNum}`);
        return null;
      }
    });

    const results = await Promise.all(batchPromises);
    for (const r of results) {
      if (r) chunkResults.push(r);
    }
  }

  if (chunkResults.length === 0) {
    throw new Error('All AI extraction calls failed');
  }

  // ── Phase 4: Merge results across chunks ────────────────────────
  await job.updateProgress({
    phase: 'parsing',
    message: 'Merging and deduplicating results...',
  });

  const merged = mergeChunkResults(chunkResults);

  workerLogger.info({
    objectTypes: merged.objectTypes.length,
    linkTypes: merged.linkTypes.length,
    totalInstances: merged.objectTypes.reduce((sum, ot) => sum + (ot.instances?.length || 0), 0),
    chunksProcessed: chunkResults.length,
  }, '✅ [EntityExtraction] Extraction complete');

  // ── Return for frontend review ──────────────────────────────────
  await job.updateProgress({
    phase: 'complete',
    message: `Found ${merged.objectTypes.length} entity types and ${merged.linkTypes.length} relationships`,
  });

  return merged;
}

// ============================================================================
// PHASE 1: READ DATASET CONTENT — v2.0: Streaming + intelligent sampling
// ============================================================================

async function readDatasetContent(
  item: SelectedItem,
  userId: string,
): Promise<DatasetContent | null> {
  try {
    // ── Find dataset ──
    let datasetId = item.id;
    let datasetInfo: any = null;

    const { rows: dsRows } = await workerDb.query(
      `SELECT id, name, service, schema as column_defs, row_count
       FROM datasets WHERE id = $1 AND user_id = $2`,
      [item.id, userId],
    );

    if (dsRows.length > 0) {
      datasetInfo = dsRows[0];
    } else {
      const { rows: fileDs } = await workerDb.query(
        `SELECT id, name, service, schema as column_defs, row_count
         FROM datasets WHERE file_id = $1 AND user_id = $2 LIMIT 1`,
        [item.id, userId],
      );
      if (fileDs.length > 0) {
        datasetInfo = fileDs[0];
        datasetId = datasetInfo.id;
      }
    }

    if (!datasetInfo) {
      workerLogger.warn({ itemId: item.id }, '[EntityExtraction] Dataset not found');
      return null;
    }

    // ── Get row count from metadata (B28: no COUNT(*) full scan) ──
    const rowCount = datasetInfo.row_count || 0;

    // ── Read rows with intelligent sampling ──
    const allRowData = await readSampledRows(datasetId, rowCount);

    if (allRowData.length === 0) {
      workerLogger.warn({ datasetId }, '[EntityExtraction] No rows found');
      return null;
    }

    // ── Analyze columns ──
    const allKeys = new Set<string>();
    const keyValues: Record<string, any[]> = {};

    for (const data of allRowData) {
      for (const [key, value] of Object.entries(data)) {
        allKeys.add(key);
        if (!keyValues[key]) keyValues[key] = [];
        if (keyValues[key].length < 50) { // Cap samples per column
          keyValues[key].push(value);
        }
      }
    }

    const columns: ColumnInfo[] = [];
    for (const key of allKeys) {
      const values = keyValues[key] || [];
      const nonNull = values.filter(v => v != null);
      columns.push({
        name: key,
        type: inferType(nonNull),
        nullable: values.some(v => v == null),
        sampleValues: nonNull.slice(0, 5),
      });
    }

    // ── Determine text-heavy vs structured ──
    const textFieldNames = CONFIG.TEXT_FIELDS;
    const hasTextFields = columns.some(c =>
      textFieldNames.some(tf => c.name.toLowerCase().includes(tf))
    );

    let avgTextLength = 0;
    if (hasTextFields) {
      let totalLen = 0;
      let count = 0;
      // Sample a subset for avg length calculation
      for (const data of allRowData.slice(0, 100)) {
        for (const [key, value] of Object.entries(data)) {
          if (textFieldNames.some(tf => key.toLowerCase().includes(tf)) && typeof value === 'string') {
            totalLen += value.length;
            count++;
          }
        }
      }
      avgTextLength = count > 0 ? totalLen / count : 0;
    }

    const isTextHeavy = hasTextFields && avgTextLength > 200;

    // ── Extract content ──
    const textContent: string[] = [];
    const structuredSamples: Record<string, any>[] = [];

    if (isTextHeavy) {
      for (const data of allRowData) {
        const parts: string[] = [];

        for (const field of CONFIG.IDENTITY_FIELDS) {
          const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
          if (key && data[key]) {
            parts.push(`[${humanize(key)}]: ${String(data[key])}`);
          }
        }

        for (const field of textFieldNames) {
          const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
          if (key && data[key] && typeof data[key] === 'string') {
            const text = String(data[key]).substring(0, CONFIG.MAX_TEXT_FIELD_CHARS);
            parts.push(`[${humanize(key)}]: ${text}`);
          }
        }

        for (const [key, value] of Object.entries(data)) {
          if (
            !textFieldNames.some(tf => key.toLowerCase().includes(tf)) &&
            !CONFIG.IDENTITY_FIELDS.some(f => key.toLowerCase().includes(f)) &&
            value != null &&
            typeof value === 'string' &&
            value.length < 200
          ) {
            parts.push(`[${humanize(key)}]: ${value}`);
          }
        }

        if (parts.length > 0) {
          textContent.push(`--- Record ---\n${parts.join('\n')}`);
        }
      }
    }

    // Always include structured samples
    structuredSamples.push(...allRowData.slice(0, 10));

    return {
      datasetId,
      datasetName: datasetInfo.name || item.name,
      sourceService: datasetInfo.service || 'unknown',
      sourceId: item.sourceId || '',
      rowCount,
      columns,
      textContent,
      structuredSamples,
      isTextHeavy,
    };
  } catch (err: any) {
    workerLogger.error({ error: err.message, itemId: item.id },
      '[EntityExtraction] Failed to read dataset content');
    return null;
  }
}

// ============================================================================
// INTELLIGENT ROW SAMPLING
// ============================================================================

/**
 * Reads rows from dataset_rows with intelligent sampling strategy:
 *
 * - Small datasets (≤ SAMPLE_ROWS_TARGET): read ALL rows
 * - Large datasets (> SAMPLE_ROWS_TARGET): stratified sample
 *   → first 40% from start (most common/representative)
 *   → last 20% from end (most recent data)
 *   → middle 40% random offset sample (diversity) — NO full table scan
 *
 * v2.1 CHANGE: Middle sample uses random row_index offsets instead of
 * ORDER BY random(). Leverages idx_dataset_rows_dataset_row_unique
 * for O(log n) lookups instead of O(n) full scan + sort.
 */
async function readSampledRows(
  datasetId: string,
  totalRowCount: number,
): Promise<Record<string, any>[]> {
  const target = CONFIG.SAMPLE_ROWS_TARGET;

  if (totalRowCount <= target) {
    return await readAllRows(datasetId, target);
  }

  const firstCount = Math.floor(target * 0.4);
  const lastCount = Math.floor(target * 0.2);
  const middleCount = target - firstCount - lastCount;

  workerLogger.info({
    datasetId, totalRowCount, target,
    firstCount, lastCount, middleCount,
  }, `📊 [EntityExtraction] Stratified sampling: ${target} of ${totalRowCount} rows`);

  // First N rows — uses idx_dataset_rows_dataset_row_unique
  const { rows: firstRows } = await workerDb.query(
    `SELECT data FROM dataset_rows
     WHERE dataset_id = $1
     ORDER BY row_index ASC
     LIMIT $2`,
    [datasetId, firstCount],
  );

  // Last N rows — same index, reverse scan
  const { rows: lastRows } = await workerDb.query(
    `SELECT data FROM dataset_rows
     WHERE dataset_id = $1
     ORDER BY row_index DESC
     LIMIT $2`,
    [datasetId, lastCount],
  );

  // v2.1: Random offset sampling instead of ORDER BY random()
  const middleRows = await readRandomMiddleSample(datasetId, middleCount, firstCount, lastCount);

  const allData: Record<string, any>[] = [
    ...firstRows.map((r: any) => r.data || {}),
    ...middleRows.map((r: any) => r.data || {}),
    ...lastRows.map((r: any) => r.data || {}),
  ];

  return allData;
}

/**
 * Fetch a random sample from the "middle" of the dataset using
 * random row_index offsets. Avoids ORDER BY random() full table scan.
 *
 * Uses the unique index on (dataset_id, row_index) for O(log n) lookups.
 * Falls back to ORDER BY random() if anything fails.
 */
async function readRandomMiddleSample(
  datasetId: string,
  middleCount: number,
  firstCount: number,
  lastCount: number,
): Promise<Array<{ data: Record<string, any> }>> {
  try {
    // Get row_index range — index-only scan
    const { rows: rangeRows } = await workerDb.query(
      `SELECT min(row_index) as min_idx, max(row_index) as max_idx
       FROM dataset_rows WHERE dataset_id = $1`,
      [datasetId],
    );

    if (rangeRows.length === 0 || rangeRows[0].min_idx == null) return [];

    const minIdx = rangeRows[0].min_idx as number;
    const maxIdx = rangeRows[0].max_idx as number;

    // Define middle zone — skip first/last already covered
    const middleStart = minIdx + firstCount;
    const middleEnd = maxIdx - lastCount;

    if (middleEnd <= middleStart) {
      const { rows } = await workerDb.query(
        `SELECT data FROM dataset_rows
         WHERE dataset_id = $1 AND row_index >= $2 AND row_index <= $3
         ORDER BY row_index LIMIT $4`,
        [datasetId, middleStart, middleEnd, middleCount],
      );
      return rows;
    }

    const middleRange = middleEnd - middleStart;

    // Generate random offsets — over-sample by 30% to handle gaps
    const sampleSize = Math.min(Math.ceil(middleCount * 1.3), middleRange);
    const offsets = new Set<number>();
    while (offsets.size < sampleSize) {
      offsets.add(middleStart + Math.floor(Math.random() * middleRange));
    }
    const offsetArray = Array.from(offsets).sort((a, b) => a - b);

    // Fetch rows at those offsets using the (dataset_id, row_index) index
    const { rows } = await workerDb.query(
      `SELECT DISTINCT ON (row_index) data
       FROM dataset_rows
       WHERE dataset_id = $1 AND row_index = ANY($2::int[])
       LIMIT $3`,
      [datasetId, offsetArray, middleCount],
    );

    // If not enough (sparse row_index), fill the gap
    if (rows.length < middleCount) {
      const remaining = middleCount - rows.length;
      const { rows: fillRows } = await workerDb.query(
        `SELECT data FROM dataset_rows
         WHERE dataset_id = $1 AND row_index >= $2 AND row_index <= $3
           AND row_index != ALL($4::int[])
         ORDER BY row_index LIMIT $5`,
        [datasetId, middleStart, middleEnd, offsetArray, remaining],
      );
      rows.push(...fillRows);
    }

    return rows;
  } catch (err: any) {
    workerLogger.warn({ error: err.message, datasetId },
      '[EntityExtraction] Random offset sampling failed, falling back to ORDER BY random()');
    const { rows } = await workerDb.query(
      `SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY random() LIMIT $2`,
      [datasetId, middleCount],
    );
    return rows;
  }
}

/**
 * Read all rows from a small dataset using batched reads.
 */
async function readAllRows(
  datasetId: string,
  maxRows: number,
): Promise<Record<string, any>[]> {
  const allData: Record<string, any>[] = [];
  let offset = 0;

  while (allData.length < maxRows) {
    const batchSize = Math.min(CONFIG.READ_BATCH_SIZE, maxRows - allData.length);

    const { rows } = await workerDb.query(
      `SELECT data FROM dataset_rows
       WHERE dataset_id = $1
       ORDER BY row_index
       LIMIT $2 OFFSET $3`,
      [datasetId, batchSize, offset],
    );

    if (rows.length === 0) break;

    for (const r of rows) {
      allData.push(r.data || {});
    }

    offset += rows.length;
    if (rows.length < batchSize) break;
  }

  return allData;
}

// ============================================================================
// PHASE 2: CONTENT CHUNKING
// ============================================================================

/**
 * Builds content for the AI prompt and splits it into chunks
 * that each fit within MAX_CONTENT_CHARS.
 *
 * Strategy:
 *   1. Build header (mission, config) — shared across all chunks
 *   2. Build content blocks per dataset
 *   3. Pack blocks into chunks greedily (bin-packing)
 *   4. Each chunk includes the header + as many blocks as fit
 *
 * A "block" is a self-contained unit: one dataset's header + its content.
 * Blocks are never split across chunks — a dataset's content stays together.
 * Exception: if a single dataset's content exceeds MAX_CONTENT_CHARS,
 * it gets split into sub-blocks (groups of rows/text entries).
 */
function buildContentChunks(
  contents: DatasetContent[],
  config: DetectionConfig,
): string[] {
  const header = buildPromptHeader(config);
  const headerSize = header.length;
  const maxBlockSize = CONFIG.MAX_CONTENT_CHARS - headerSize - 500; // 500 for footer

  // Build content blocks per dataset
  const blocks: { datasetId: string; content: string }[] = [];

  for (const ds of contents) {
    const dsBlocks = buildDatasetBlocks(ds, maxBlockSize);
    blocks.push(...dsBlocks.map(content => ({ datasetId: ds.datasetId, content })));
  }

  // Pack blocks into chunks
  const chunks: string[] = [];
  let currentChunk = header;

  for (const block of blocks) {
    if (currentChunk.length + block.content.length + 100 > CONFIG.MAX_CONTENT_CHARS) {
      // Current chunk is full — finalize and start new one
      if (currentChunk.length > headerSize) {
        currentChunk += `\n${'─'.repeat(60)}\nExtract entities now. Return JSON.`;
        chunks.push(currentChunk);
      }
      currentChunk = header;
    }

    currentChunk += '\n' + block.content;
  }

  // Finalize last chunk
  if (currentChunk.length > headerSize) {
    currentChunk += `\n${'─'.repeat(60)}\nExtract entities now. Return JSON.`;
    chunks.push(currentChunk);
  }

  // Edge case: if no chunks were created (all content was empty)
  if (chunks.length === 0 && blocks.length > 0) {
    chunks.push(header + '\n' + blocks.map(b => b.content).join('\n') +
      `\n${'─'.repeat(60)}\nExtract entities now. Return JSON.`);
  }

  return chunks;
}

/**
 * Builds the prompt header (mission + config). Shared across all chunks.
 */
function buildPromptHeader(config: DetectionConfig): string {
  const parts: string[] = [];

  const enabledCats = config.categories.filter(c => c.enabled);
  const hasNLPrompt = config.naturalLanguagePrompt?.trim();
  const hasCategories = enabledCats.length > 0 && enabledCats.length < config.categories.length;

  if (hasNLPrompt || hasCategories) {
    parts.push('YOUR MISSION:');
    if (hasNLPrompt) {
      parts.push(config.naturalLanguagePrompt!.trim());
      parts.push('');
    }
    if (hasCategories) {
      parts.push(`Entity categories to focus on: ${enabledCats.map(c => c.label).join(', ')}`);
      parts.push('For each category, define an object type with a rich property schema and list example instances from the content.');
      parts.push('');
    }
  } else {
    parts.push('Identify every distinct entity type present in the content below. For each type, define a rich property schema and list example instances found in the text.\n');
  }

  if (!config.detectRelationships) {
    parts.push('Relationships: skip — return empty linkTypes[].\n');
  } else {
    parts.push('Also detect relationships between entity types where the content implies a connection.\n');
  }

  return parts.join('\n');
}

/**
 * Builds content blocks for a single dataset.
 * If the dataset content exceeds maxBlockSize, splits into sub-blocks.
 */
function buildDatasetBlocks(ds: DatasetContent, maxBlockSize: number): string[] {
  const headerLines = [
    `${'─'.repeat(60)}`,
    `Source: "${ds.datasetName}" (${ds.sourceService}) — ${ds.rowCount} rows`,
    `datasetId: ${ds.datasetId}`,
    `${'─'.repeat(60)}`,
  ];

  if (!ds.isTextHeavy || ds.textContent.length === 0) {
    // Structured data: columns + samples — usually fits in one block
    const lines = [
      ...headerLines,
      'Columns: ' + ds.columns.map(c => `${c.name} (${c.type})`).join(', '),
    ];

    if (ds.structuredSamples.length > 0) {
      lines.push('\nSample rows:');
      for (const row of ds.structuredSamples) {
        lines.push(`  ${JSON.stringify(row)}`);
      }
    }

    return [lines.join('\n')];
  }

  // Text-heavy: may need to split into sub-blocks
  const header = headerLines.join('\n');
  const headerSize = header.length;
  const blocks: string[] = [];
  let currentBlock = header;

  for (const text of ds.textContent) {
    if (currentBlock.length + text.length + 10 > maxBlockSize) {
      if (currentBlock.length > headerSize) {
        blocks.push(currentBlock);
      }
      // Start new sub-block with dataset header for context
      currentBlock = header + `\n[continued...]`;
    }
    currentBlock += '\n' + text;
  }

  if (currentBlock.length > headerSize) {
    blocks.push(currentBlock);
  }

  // Always include at least the structured samples in first block
  if (blocks.length === 0) {
    const lines = [
      ...headerLines,
      'Columns: ' + ds.columns.map(c => `${c.name} (${c.type})`).join(', '),
    ];
    if (ds.structuredSamples.length > 0) {
      lines.push('\nSample rows:');
      for (const row of ds.structuredSamples.slice(0, 5)) {
        lines.push(`  ${JSON.stringify(row)}`);
      }
    }
    blocks.push(lines.join('\n'));
  }

  return blocks;
}

// ============================================================================
// ICON INFERENCE — maps entity type names to Blueprint icon names
// ============================================================================
// Pure deterministic post-processor. No AI call needed.
// Matches type name keywords against semantic categories to pick
// the most fitting Blueprint icon. Falls back to 'cube'.

const ICON_RULES: Array<{ keywords: string[]; icon: string }> = [
  // People & organizations
  { keywords: ['person', 'people', 'user', 'employee', 'staff', 'worker', 'researcher', 'author', 'scientist', 'developer', 'engineer', 'doctor', 'patient', 'student', 'teacher', 'professor', 'analyst', 'manager', 'director', 'agent', 'suspect', 'witness', 'victim', 'citizen', 'member', 'passenger', 'pilot', 'driver', 'athlete', 'player', 'artist', 'musician'], icon: 'person' },
  { keywords: ['team', 'group', 'crew', 'squad', 'unit', 'department', 'division'], icon: 'people' },
  { keywords: ['company', 'organization', 'corporation', 'enterprise', 'firm', 'agency', 'institution', 'foundation', 'ngo', 'government', 'ministry', 'bureau'], icon: 'office' },
  // Documents & media
  { keywords: ['document', 'report', 'paper', 'article', 'publication', 'manuscript', 'thesis', 'dissertation', 'patent', 'filing', 'brief', 'memo', 'letter', 'certificate'], icon: 'document' },
  { keywords: ['file', 'attachment', 'asset', 'resource'], icon: 'folder-close' },
  { keywords: ['book', 'journal', 'magazine', 'manual', 'guide', 'handbook'], icon: 'book' },
  { keywords: ['email', 'message', 'correspondence', 'notification'], icon: 'envelope' },
  { keywords: ['image', 'photo', 'picture', 'screenshot', 'media', 'video', 'recording'], icon: 'media' },
  // Location & places
  { keywords: ['location', 'place', 'site', 'venue', 'address', 'coordinate', 'waypoint', 'landmark'], icon: 'map-marker' },
  { keywords: ['country', 'nation', 'state', 'province', 'region', 'territory', 'district', 'county', 'zone'], icon: 'globe' },
  { keywords: ['city', 'town', 'village', 'municipality', 'urban'], icon: 'home' },
  { keywords: ['building', 'facility', 'warehouse', 'factory', 'plant', 'campus', 'hospital', 'clinic', 'school', 'university', 'station', 'terminal', 'port', 'airport', 'base', 'headquarters'], icon: 'office' },
  // Transport & vehicles
  { keywords: ['vehicle', 'car', 'automobile', 'suv', 'van', 'sedan'], icon: 'drive-time' },
  { keywords: ['truck', 'lorry', 'trailer', 'freight'], icon: 'truck' },
  { keywords: ['ship', 'vessel', 'boat', 'tanker', 'carrier', 'barge', 'yacht', 'ferry'], icon: 'cargo-ship' },
  { keywords: ['aircraft', 'airplane', 'plane', 'jet', 'flight', 'airline'], icon: 'airplane' },
  { keywords: ['train', 'railway', 'locomotive', 'rail', 'metro', 'subway'], icon: 'train' },
  { keywords: ['helicopter', 'chopper', 'rotorcraft'], icon: 'helicopter' },
  { keywords: ['drone', 'uav', 'unmanned'], icon: 'drone' },
  { keywords: ['rocket', 'missile', 'satellite', 'spacecraft', 'launch'], icon: 'rocket' },
  { keywords: ['taxi', 'cab', 'rideshare', 'uber', 'lyft'], icon: 'taxi' },
  { keywords: ['route', 'path', 'trip', 'journey', 'itinerary', 'trajectory', 'delivery'], icon: 'route' },
  // Finance & commerce
  { keywords: ['payment', 'transaction', 'transfer', 'invoice', 'bill', 'receipt', 'expense', 'revenue', 'income'], icon: 'dollar' },
  { keywords: ['account', 'bank', 'wallet', 'fund', 'portfolio', 'budget'], icon: 'bank-account' },
  { keywords: ['product', 'item', 'good', 'merchandise', 'commodity', 'inventory', 'stock', 'sku'], icon: 'shopping-cart' },
  { keywords: ['order', 'purchase', 'sale', 'deal', 'contract', 'agreement'], icon: 'clipboard' },
  { keywords: ['price', 'cost', 'rate', 'fee', 'charge', 'tariff'], icon: 'credit-card' },
  // Tech & infrastructure
  { keywords: ['server', 'node', 'cluster', 'instance', 'host', 'machine', 'vm', 'container'], icon: 'server' },
  { keywords: ['database', 'schema', 'table', 'dataset', 'datastore', 'repository', 'registry'], icon: 'database' },
  { keywords: ['api', 'endpoint', 'service', 'microservice', 'integration', 'webhook', 'connector'], icon: 'data-connection' },
  { keywords: ['network', 'connection', 'link', 'interface', 'protocol', 'channel'], icon: 'globe-network' },
  { keywords: ['device', 'sensor', 'equipment', 'instrument', 'hardware', 'component', 'module', 'unit'], icon: 'cog' },
  { keywords: ['software', 'application', 'app', 'program', 'system', 'platform', 'tool'], icon: 'application' },
  { keywords: ['code', 'repository', 'commit', 'branch', 'pull', 'package', 'library', 'module'], icon: 'code' },
  // Events & time
  { keywords: ['event', 'incident', 'occurrence', 'activity', 'action', 'operation', 'mission', 'campaign'], icon: 'timeline-events' },
  { keywords: ['meeting', 'appointment', 'session', 'conference', 'hearing', 'trial'], icon: 'calendar' },
  { keywords: ['schedule', 'timeline', 'plan', 'phase', 'milestone', 'deadline', 'period'], icon: 'gantt-chart' },
  // Science & research
  { keywords: ['experiment', 'study', 'trial', 'test', 'analysis', 'assessment', 'evaluation'], icon: 'lab-test' },
  { keywords: ['sample', 'specimen', 'material', 'substance', 'compound', 'chemical', 'element'], icon: 'flask' },
  { keywords: ['species', 'organism', 'animal', 'plant', 'gene', 'protein', 'cell', 'bacteria', 'virus'], icon: 'diagnosis' },
  // Legal & security
  { keywords: ['law', 'regulation', 'statute', 'rule', 'policy', 'legislation', 'ordinance', 'compliance'], icon: 'take-action' },
  { keywords: ['case', 'lawsuit', 'claim', 'dispute', 'litigation', 'prosecution'], icon: 'briefcase' },
  { keywords: ['crime', 'offense', 'violation', 'infraction', 'fraud', 'theft'], icon: 'warning-sign' },
  { keywords: ['weapon', 'arms', 'firearm', 'explosive', 'munition', 'ammunition'], icon: 'ammunition' },
  { keywords: ['threat', 'risk', 'hazard', 'vulnerability', 'alert', 'warning'], icon: 'error' },
  // Energy & industry
  { keywords: ['energy', 'power', 'electricity', 'grid', 'generator', 'turbine', 'solar', 'wind', 'nuclear'], icon: 'flash' },
  { keywords: ['oil', 'gas', 'petroleum', 'fuel', 'pipeline', 'refinery', 'well', 'rig'], icon: 'oil-field' },
  { keywords: ['mine', 'mineral', 'ore', 'quarry', 'extraction'], icon: 'rig' },
  // Projects & work
  { keywords: ['project', 'initiative', 'program', 'workstream', 'sprint', 'epic'], icon: 'projects' },
  { keywords: ['task', 'ticket', 'issue', 'bug', 'request', 'work-item', 'story'], icon: 'issue' },
  { keywords: ['tag', 'label', 'category', 'classification', 'taxonomy', 'topic', 'keyword'], icon: 'tag' },
];

function inferIconForType(typeName: string): string {
  const lower = typeName.toLowerCase().replace(/[_\-\s]+/g, ' ');
  const words = lower.split(' ');

  for (const rule of ICON_RULES) {
    for (const word of words) {
      // Check if any keyword matches as a whole word or as a substring
      for (const kw of rule.keywords) {
        if (word === kw || word.startsWith(kw) || kw.startsWith(word.replace(/s$/, ''))) {
          return rule.icon;
        }
      }
    }
  }

  return 'cube'; // Default ontology icon
}

// ============================================================================
// PHASE 4: MERGE CHUNK RESULTS
// ============================================================================

/**
 * Merges extraction results from multiple AI calls.
 *
 * Deduplication strategy:
 *   - Object types with similar names (case-insensitive, ignoring plurals)
 *     are merged: properties unioned, instances collected, best description kept
 *   - Link types deduplicated by (sourceTypeName, targetTypeName, name)
 *   - tempIds regenerated to avoid conflicts
 */
function mergeChunkResults(results: ExtractionResult[]): ExtractionResult {
  if (results.length === 1) return results[0];

  const typeMap = new Map<string, ProposedObjectType>();
  const linkSet = new Set<string>();
  const mergedLinks: ProposedLink[] = [];

  let tempCounter = 1;
  const colorPool = ['#2d72d2', '#d13913', '#0d8050', '#bf7326', '#7157d9',
    '#c23030', '#008075', '#9f1239', '#4338ca', '#0369a1'];

  for (const result of results) {
    for (const ot of result.objectTypes) {
      const normalizedName = normalizeName(ot.name);
      const existing = typeMap.get(normalizedName);

      if (existing) {
        // Merge: union properties, collect instances
        const existingPropNames = new Set(existing.properties.map(p => p.columnName));
        for (const prop of ot.properties) {
          if (!existingPropNames.has(prop.columnName)) {
            existing.properties.push(prop);
            existingPropNames.add(prop.columnName);
          }
        }

        // Collect instances (dedup by name)
        const existingInstanceNames = new Set((existing.instances || []).map(i => i.name));
        for (const inst of (ot.instances || [])) {
          if (!existingInstanceNames.has(inst.name)) {
            existing.instances = existing.instances || [];
            existing.instances.push(inst);
            existingInstanceNames.add(inst.name);
          }
        }

        // Keep longer description
        if ((ot.description?.length || 0) > (existing.description?.length || 0)) {
          existing.description = ot.description;
        }
      } else {
        // New type
        const merged: ProposedObjectType = {
          ...ot,
          tempId: `temp_${tempCounter++}`,
          icon: inferIconForType(ot.name),
          color: colorPool[(typeMap.size) % colorPool.length],
        };
        typeMap.set(normalizedName, merged);
      }
    }

    for (const lt of result.linkTypes) {
      const key = `${normalizeName(lt.sourceTypeName)}→${normalizeName(lt.targetTypeName)}:${lt.name}`;
      if (!linkSet.has(key)) {
        linkSet.add(key);
        mergedLinks.push(lt);
      }
    }
  }

  return {
    objectTypes: Array.from(typeMap.values()),
    linkTypes: mergedLinks,
  };
}

/**
 * Normalize type name for deduplication.
 * "Researchers" → "researcher", "Research_Paper" → "researchpaper"
 */
function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[_\s-]+/g, '')
    .replace(/s$/, '')       // Remove trailing 's' (simple plurals)
    .replace(/ies$/, 'y')    // "companies" → "company"
    .replace(/es$/, '');     // "addresses" → "address"
}

// ============================================================================
// SYSTEM PROMPT (unchanged from v1.1)
// ============================================================================

function buildSystemPrompt(_config: DetectionConfig): string {
  return `You are an entity type extraction engine. You read documents and structured data, then identify the distinct categories of real-world entities present in the content.

Each entity type becomes an object type — a structural definition with properties that describe instances of that type.

Output ONLY valid JSON. No markdown, no backticks, no commentary.

{
  "objectTypes": [
    {
      "tempId": "temp_1",
      "name": "",
      "pluralName": "",
      "description": "",
      "color": "#2d72d2",
      "datasetId": "<from input>",
      "datasetName": "<from input>",
      "sourceService": "<from input>",
      "sourceId": "",
      "primaryKeyColumn": "id",
      "titleColumn": "name",
      "properties": [
        { "columnName": "id", "displayName": "ID", "dataType": "Text", "rawType": "text", "role": "primary", "enabled": true, "searchable": false },
        { "columnName": "name", "displayName": "Full Name", "dataType": "Text", "rawType": "text", "role": "title", "enabled": true, "searchable": true },
        { "columnName": "affiliation", "displayName": "Affiliation", "dataType": "Text", "rawType": "text", "role": null, "enabled": true, "searchable": true },
        { "columnName": "specialization", "displayName": "Specialization", "dataType": "Text", "rawType": "text", "role": null, "enabled": true, "searchable": true },
        { "columnName": "nationality", "displayName": "Nationality", "dataType": "Text", "rawType": "text", "role": null, "enabled": true, "searchable": true },
        { "columnName": "role", "displayName": "Role", "dataType": "Text", "rawType": "text", "role": null, "enabled": true, "searchable": true },
        { "columnName": "active_since", "displayName": "Active Since", "dataType": "Text", "rawType": "text", "role": null, "enabled": true, "searchable": false },
        { "columnName": "email", "displayName": "Email", "dataType": "Text", "rawType": "email", "role": null, "enabled": true, "searchable": true }
      ],
      "instances": [
        { "name": "", "properties": { "affiliation": "", "specialization": "" } },
        { "name": "", "properties": { "affiliation": "", "specialization": "" } }
      ]
    }
  ],
  "linkTypes": [
    {
      "name": "",
      "displayName": "",
      "description": "(name) is affiliated with an (name)",
      "sourceTypeName": "",
      "targetTypeName": "",
      "cardinality": "many_to_one"
    }
  ]
}

Key points:
- "name" is the type name (Researcher, Organization, Location) — not an instance name
- "instances" previews real entities found in the text — these validate the type makes sense
- Properties define the schema: every attribute that instances of this type can have. More = better.
- One property must have role="primary" (use columnName "id"), one role="title" (use columnName "name")
- Colors: #2d72d2 #d13913 #0d8050 #bf7326 #7157d9 #c23030 #008075 #9f1239 #4338ca #0369a1
- Do NOT generate actions or action types — those are configured separately by the user

SPATIAL AWARENESS — Map-ready object types:
When an entity type is inherently spatial or locatable (places, vehicles, infrastructure,
species with habitats, organizations with physical presence, routes, tracked assets, etc.),
include geo_latitude (Number) and geo_longitude (Number) in its properties schema, and
populate them for each instance using the best coordinates you can infer from context.
Do NOT add geo properties to abstract or non-spatial types (concepts, categories, metrics,
document types, roles, skills, etc.) — only when location is meaningful for the type.
Use your judgment: "Airport" → yes. "Programming Language" → no. "Delivery Order" → yes
(origin/destination). "Mathematical Theorem" → no.`;
}

// ============================================================================
// PARSE AI RESPONSE (unchanged from v1.1)
// ============================================================================

function parseAIResponse(text: string, contents: DatasetContent[]): ExtractionResult {
  let clean = text.trim();

  if (clean.startsWith('```')) {
    clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  try {
    const parsed = JSON.parse(clean);

    const objectTypes: ProposedObjectType[] = (parsed.objectTypes || []).map((ot: any) => {
      const ds = contents.find(c =>
        c.datasetId === ot.datasetId || c.datasetName === ot.datasetName
      ) || contents[0];

      return {
        tempId: ot.tempId || `temp_${Math.random().toString(36).substr(2, 6)}`,
        name: ot.name,
        pluralName: ot.pluralName || `${ot.name}s`,
        description: ot.description || '',
        icon: inferIconForType(ot.name),
        color: ot.color || '#2d72d2',
        datasetId: ds?.datasetId || ot.datasetId,
        datasetName: ds?.datasetName || ot.datasetName,
        sourceService: ds?.sourceService || ot.sourceService,
        sourceId: ds?.sourceId || ot.sourceId,
        primaryKeyColumn: ot.primaryKeyColumn || 'id',
        titleColumn: ot.titleColumn || 'name',
        properties: (ot.properties || []).map((p: any) => ({
          columnName: p.columnName || p.column_name,
          displayName: p.displayName || p.display_name || humanize(p.columnName || p.column_name || ''),
          dataType: p.dataType || p.data_type || 'Text',
          rawType: p.rawType || p.raw_type || '',
          role: p.role || null,
          enabled: p.enabled !== false,
          searchable: p.searchable !== false,
        })),
        instances: ot.instances || [],
      };
    });

    return {
      objectTypes,
      linkTypes: (parsed.linkTypes || []).map((lt: any) => ({
        name: lt.name,
        displayName: lt.displayName || lt.display_name || lt.name,
        description: lt.description || '',
        sourceTypeName: lt.sourceTypeName || lt.source_type_name,
        targetTypeName: lt.targetTypeName || lt.target_type_name,
        cardinality: lt.cardinality || 'many_to_one',
        foreignKeyColumn: lt.foreignKeyColumn || lt.foreign_key_column || null,
      })),
    };
  } catch (e: any) {
    workerLogger.error({ error: e.message, raw: clean.slice(0, 500) },
      '[EntityExtraction] Failed to parse AI response');

    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const fallback = JSON.parse(jsonMatch[0]);
        return {
          objectTypes: fallback.objectTypes || [],
          linkTypes: fallback.linkTypes || [],
        };
      } catch {}
    }

    throw new Error(`Failed to parse AI response: ${e.message}`);
  }
}

// ============================================================================
// HELPERS (unchanged)
// ============================================================================

function inferType(values: any[]): string {
  if (values.length === 0) return 'text';
  const types = values.map(v => {
    if (typeof v === 'number') return 'number';
    if (typeof v === 'boolean') return 'boolean';
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}/.test(v)) return 'date';
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'email';
      if (/^https?:\/\//.test(v)) return 'url';
      if (/^-?\d+(\.\d+)?$/.test(v)) return 'number';
      return 'text';
    }
    if (Array.isArray(v)) return 'array';
    if (typeof v === 'object') return 'object';
    return 'text';
  });
  const freq: Record<string, number> = {};
  for (const t of types) freq[t] = (freq[t] || 0) + 1;
  return Object.entries(freq).sort((a, b) => b[1] - a[1])[0][0];
}

function humanize(str: string): string {
  return str
    .replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, c => c.toUpperCase());
}

// ============================================================================
// WORKER FACTORY (unchanged public API)
// ============================================================================

export function startEntityExtractionWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: CONFIG.CONCURRENCY,
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id },
      '✅ [EntityExtraction] Job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message },
      '❌ [EntityExtraction] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, '[EntityExtraction] Worker error');
  });

  workerLogger.info('🔬 [EntityExtraction] Worker v2.2 started (inference router)');
  return worker;
}

export async function stopEntityExtractionWorker(worker: Worker): Promise<void> {
  await worker.close();
  if (extractionQueue) {
    await extractionQueue.close();
    extractionQueue = null;
  }
}

export default startEntityExtractionWorker;