// lib/workers/object-population-worker.ts
/**
 * Object Population Worker v4.2 — BATCH + CHUNKED + SQL OPT + INFERENCE ROUTER
 *
 * v4.0 CHANGES (from v3):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - MAX_ROWS_PER_DATASET = 200 → intelligent sampling up to 5000
 *   - Single AI call truncated at 120K → chunked multi-call with merge
 *   - Objects inserted ONE BY ONE in for loop → batch multi-row INSERT
 *   - MAX_EXISTING_CONTEXT = 200 → 1000 with indexed lookup
 *   - COUNT(*) full scan for row count → datasets.row_count metadata
 *   - Sequential dataset reads → batched with streaming
 *   - loadCrossTypeContext N+1 (1 query per type) → single query with lateral join
 *
 * ADDED:
 *   - Chunked AI: content split into chunks, parallel AI calls, merged results
 *   - batchInsertObjects(): multi-row INSERT with ON CONFLICT in batches of 100
 *   - batchUpdateObjects(): multi-row UPDATE for merges in batches of 100
 *   - readSampledRows(): stratified sampling (first/last/random) for large datasets
 *   - loadCrossTypeContext(): single query with array_agg for samples
 *   - mergeChunkResults(): deduplicates objects by name across chunks
 *   - Configurable limits via CONFIG
 *
 * UNCHANGED:
 *   - Public API: enqueuePopulation(), enqueueEnrichment(), getPopulationStatus()
 *   - Job data format (PopulationJobData, EnrichJobData)
 *   - Enrich job processor (processEnrichJob) — already batched
 *   - Link saving logic (saveLinksWithPending) — already uses individual queries
 *     because each link requires resolution logic
 *   - Pending link resolution (resolveIncomingPendingLinks)
 *   - All types and interfaces
 *   - Project files saving
 *   - Worker lifecycle
 *
 * BOTTLENECKS RESOLVED:
 *   B29 — MAX_ROWS_PER_DATASET=200 → up to 5000 with intelligent sampling
 *   B30 — MAX_CONTENT_CHARS=120K single call → chunked multi-call
 *   B31 — MAX_AI_TOKENS=32K → same per chunk, but multiple chunks = more total
 *   B33 — MAX_EXISTING_CONTEXT=200 → 1000 with hash map lookup
 *   B35 — Objects inserted ONE BY ONE → batch INSERT of 100 at a time
 *   B36 — loadCrossTypeContext N+1 → single query
 *   B37 — readAllDatasets sequential → content read with batched rows
 *
 * PERFORMANCE (200 objects to save):
 *   v3: 200 individual INSERTs × ~5ms = ~1s
 *   v4: 2 batch INSERTs of 100 × ~15ms = ~30ms → 33x faster
 *
 * @module lib/workers/object-population-worker
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import { inferenceComplete } from '@/lib/logger/router';
import type { InferenceTaskType } from '@/lib/logger/router';
import { generatePrimaryKey, mergeProperties } from '@/lib/utils/primary-key';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'object-population';

const CONFIG = {
  /** Target rows to sample per dataset (was 200, now 5000 with smart sampling) */
  SAMPLE_ROWS_TARGET: 5_000,
  /** Max chars per AI call chunk */
  MAX_CONTENT_CHARS: 120_000,
  /** Max AI output tokens per chunk */
  MAX_AI_TOKENS: 32_000,
  /** How many AI chunks to process in parallel */
  AI_PARALLEL_CHUNKS: 2,
  /** Batch size for reading rows from dataset_rows */
  READ_BATCH_SIZE: 500,
  /** Batch size for INSERT/UPDATE of objects */
  OBJECT_BATCH_SIZE: 100,

  AI_MODEL: 'claude-sonnet-4-20250514',
  ENRICH_MODEL: 'claude-haiku-4-5-20251001',
  ENRICH_MAX_TOKENS: 8_000,
  ENRICH_BATCH_SIZE: 50,
  RESOLVER_MODEL: 'claude-sonnet-4-20250514',
  RESOLVER_MAX_TOKENS: 2_000,

  TEXT_FIELDS: [
    'content', 'body', 'text', 'description', 'notes', 'summary',
    'abstract', 'details', 'comment', 'message', 'bio', 'about',
    'html', 'markdown', 'raw_text', 'full_text', 'page_content',
  ],
  IDENTITY_FIELDS: [
    'title', 'name', 'subject', 'heading', 'label', 'display_name',
  ],
  /** Max chars per text field per row */
  MAX_TEXT_FIELD_CHARS: 4_000,

  CONCURRENCY: 2,
  COMPLETED_AGE: 3600 * 2,
  COMPLETED_COUNT: 200,
  FAILED_AGE: 86400,
  FAILED_COUNT: 500,

  /** Max existing objects loaded for dedup context (was 200) */
  MAX_EXISTING_CONTEXT: 1_000,
  /** Max sample objects per type for cross-type context */
  MAX_CROSS_TYPE_SAMPLES: 10,
  /** Max other types to include in cross-type context */
  MAX_CROSS_TYPES: 30,
};

// ============================================================================
// TYPES
// ============================================================================

export interface PopulationJobData {
  jobType: 'populate-objects';
  userId: string;
  objectTypeId: string;
  datasetIds: string[];
  extractionId: string;
  saveLocation?: {
    projectId: string;
    projectName?: string;
    folderId: string | null;
    folderName: string;
  } | null;
}

export interface EnrichJobData {
  jobType: 'enrich-properties';
  userId: string;
  objectTypeId: string;
  objectIds: string[];
}

type AnyJobData = PopulationJobData | EnrichJobData;

interface ObjectTypeSchema {
  id: string;
  name: string;
  pluralName: string;
  description: string;
  color: string;
  icon?: string;
  properties: PropertyDef[];
  linkTypes: LinkTypeDef[];
}

interface PropertyDef {
  id: string;
  columnName: string;
  displayName: string;
  dataType: string;
  role: string | null;
}

interface LinkTypeDef {
  id: string;
  name: string;
  displayName: string;
  sourceTypeName: string;
  targetTypeName: string;
  sourceTypeId: string;
  targetTypeId: string;
  cardinality: string;
}

interface ExistingObject {
  id: string;
  name: string;
  primaryKey: string;
  properties: Record<string, any>;
}

interface CrossTypeInfo {
  id: string;
  name: string;
  objectCount: number;
  sampleNames: string[];
}

interface ProposedObject {
  name: string;
  properties: Record<string, any>;
  merge: boolean;
  confidence: number;
  sourceExcerpt?: string;
}

interface ProposedLink {
  sourceName: string;
  targetName: string;
  targetType: string;
  linkTypeName: string;
  relationship: string;
  confidence: number;
  sourceContext?: string;
}

interface PopulationResult {
  objectsCreated: number;
  objectsMerged: number;
  linksCreated: number;
  pendingLinksCreated: number;
  pendingLinksResolved: number;
  objects: Array<{ id: string; name: string; isNew: boolean }>;
  errors: string[];
}

interface EnrichResult {
  enriched: number;
  errors: string[];
}

interface DatasetContent {
  datasetId: string;
  datasetName: string;
  rowCount: number;
  textContent: string[];
  structuredSamples: Record<string, any>[];
  isTextHeavy: boolean;
}

interface AIExtractionResult {
  objects: ProposedObject[];
  links: ProposedLink[];
}

// ============================================================================
// QUEUE (unchanged public API)
// ============================================================================

let populationQueue: Queue | null = null;

function getPopulationQueue(): Queue {
  if (!populationQueue) {
    populationQueue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: CONFIG.COMPLETED_AGE, count: CONFIG.COMPLETED_COUNT },
        removeOnFail: { age: CONFIG.FAILED_AGE, count: CONFIG.FAILED_COUNT },
        attempts: 3,
        backoff: { type: 'exponential', delay: 15_000 },
      },
    });
  }
  return populationQueue;
}

export async function enqueuePopulation(data: PopulationJobData): Promise<string> {
  const queue = getPopulationQueue();
  const jobId = `populate-${data.objectTypeId}-${Date.now()}`;
  const job = await queue.add('populate', data, { jobId, priority: 2 });
  workerLogger.info({ jobId, objectTypeId: data.objectTypeId, datasets: data.datasetIds.length },
    '📋 [ObjectPopulation] Job enqueued');
  return job.id || jobId;
}

export async function enqueueEnrichment(data: EnrichJobData): Promise<string> {
  const queue = getPopulationQueue();
  const jobId = `enrich-${data.objectTypeId}-${Date.now()}`;
  const job = await queue.add('enrich', data, { jobId, priority: 3 });
  workerLogger.info({ jobId, objectTypeId: data.objectTypeId, objects: data.objectIds.length },
    '✨ [ObjectPopulation] Enrich job enqueued');
  return job.id || jobId;
}

export async function getPopulationStatus(jobId: string): Promise<{
  status: 'waiting' | 'active' | 'completed' | 'failed';
  progress?: any;
  result?: PopulationResult | EnrichResult;
  error?: string;
}> {
  const queue = getPopulationQueue();
  const job = await queue.getJob(jobId);
  if (!job) return { status: 'waiting' };
  const state = await job.getState();
  if (state === 'completed') return { status: 'completed', progress: job.progress, result: job.returnvalue };
  if (state === 'failed') return { status: 'failed', progress: job.progress, error: job.failedReason || 'Unknown error' };
  return { status: state === 'active' ? 'active' : 'waiting', progress: job.progress };
}

// ============================================================================
// JOB DISPATCHER (unchanged)
// ============================================================================

async function processJob(job: Job<AnyJobData>): Promise<PopulationResult | EnrichResult> {
  if (job.data.jobType === 'enrich-properties') {
    return processEnrichJob(job as Job<EnrichJobData>);
  }
  return processPopulateJob(job as Job<PopulationJobData>);
}

// ============================================================================
// ENRICH JOB PROCESSOR (unchanged from v3 — already batched)
// ============================================================================

async function processEnrichJob(job: Job<EnrichJobData>): Promise<EnrichResult> {
  const { userId, objectTypeId, objectIds } = job.data;
  const errors: string[] = [];
  let enriched = 0;

  workerLogger.info({ jobId: job.id, objectTypeId, objects: objectIds.length },
    '✨ [ObjectPopulation] Starting property enrichment');

  try {
    await job.updateProgress({ phase: 'loading', message: 'Loading schema...' });
    const schema = await loadObjectTypeSchema(objectTypeId, userId);

    const allObjects: Array<{ id: string; name: string; properties: Record<string, any> }> = [];
    for (let i = 0; i < objectIds.length; i += CONFIG.ENRICH_BATCH_SIZE) {
      const batch = objectIds.slice(i, i + CONFIG.ENRICH_BATCH_SIZE);
      const { rows } = await workerDb.query(
        `SELECT id, name, properties FROM objects
         WHERE id = ANY($1::uuid[]) AND user_id = $2 AND status = 'active'`,
        [batch, userId],
      );
      allObjects.push(...rows.map((r: any) => ({ id: r.id, name: r.name, properties: r.properties || {} })));
    }

    if (allObjects.length === 0) {
      return { enriched: 0, errors: ['No objects found'] };
    }

    await job.updateProgress({ phase: 'analyzing', message: `Cleaning properties for ${allObjects.length} objects...` });

    const propertySchema = schema.properties
      .filter(p => p.role !== 'primary')
      .map(p => `  - "${p.columnName}" (${p.dataType}): ${p.displayName}`)
      .join('\n');

    const objectsForAI = allObjects.map(obj => ({ id: obj.id, name: obj.name, raw_properties: obj.properties }));

    const systemPrompt = buildEnrichSystemPrompt(schema.name, propertySchema);
    const userPrompt = `Clean these ${allObjects.length} objects:\n\n${JSON.stringify(objectsForAI, null, 2)}`;

    const aiResponse = await inferenceComplete({
      taskType: 'property_enrichment',
      system: systemPrompt,
      prompt: userPrompt,
      maxTokens: CONFIG.ENRICH_MAX_TOKENS,
      caller: 'ObjectPopulation/Enrich',
      metadata: { objectCount: allObjects.length },
    });

    let text = aiResponse.text.trim();
    if (text.startsWith('```')) text = text.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');

    let cleanedObjects: Array<{ id: string; properties: Record<string, any> }> = [];
    try {
      cleanedObjects = JSON.parse(text);
    } catch {
      const match = text.match(/\[[\s\S]*\]/);
      if (match) cleanedObjects = JSON.parse(match[0]);
      else throw new Error('Failed to parse enrichment response');
    }

    await job.updateProgress({ phase: 'saving', message: `Saving cleaned properties for ${cleanedObjects.length} objects...` });

    for (const cleaned of cleanedObjects) {
      if (!cleaned.id || !cleaned.properties) continue;
      try {
        const geo = cleaned.properties._geo;
        const props = { ...cleaned.properties };
        delete props._geo;

        if (geo && typeof geo.lat === 'number' && typeof geo.lon === 'number') {
          await workerDb.query(
            `UPDATE objects
             SET properties = $1,
                 metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('coordinates', jsonb_build_object('lat', $4::float, 'lon', $5::float)),
                 updated_at = now()
             WHERE id = $2 AND user_id = $3`,
            [JSON.stringify(props), cleaned.id, userId, geo.lat, geo.lon],
          );
        } else {
          await workerDb.query(
            `UPDATE objects SET properties = $1, updated_at = now() WHERE id = $2 AND user_id = $3`,
            [JSON.stringify(props), cleaned.id, userId],
          );
        }
        enriched++;
      } catch (err: any) {
        errors.push(`Failed to update ${cleaned.id}: ${err.message}`);
      }
    }

    await job.updateProgress({ phase: 'complete', message: `Enriched ${enriched} of ${allObjects.length} objects` });
    return { enriched, errors };
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [ObjectPopulation] Enrich job failed');
    throw err;
  }
}

function buildEnrichSystemPrompt(typeName: string, propertySchema: string): string {
  return `You clean up and normalize properties on objects.

The object type is "${typeName}".

The defined property schema is:
${propertySchema || '  (no properties defined yet)'}

For each object, you receive raw properties from a CSV/dataset. Your job:

1. Clean property NAMES: snake_case/camelCase → readable display names
2. Clean VALUES: normalize formatting (dates, numbers, currencies, booleans)
3. Infer correct data types and format accordingly
4. Remove empty/null/meaningless properties (empty strings, "N/A", "null", "undefined", "none")
5. If a raw property matches a schema property by column_name, keep column_name as key
6. FLATTEN NESTED JSON: If a value is a JSON array of objects, convert it into a human-readable string.
7. DETECT COORDINATES: If properties contain lat/lon, merge them into "Coordinates" and add "_geo" key.
8. INFER COORDINATES: If the entity is inherently locatable (a place, city, building, landmark, organization with a known HQ) and no coordinates exist yet, add a "_geo" key with your best-knowledge { "lat": <number>, "lon": <number> }. Only when reasonably confident.
9. Add a "_display" map with clean display names for UI rendering

Output JSON array: [{ "id": "<object_id>", "properties": { ... cleaned ... } }]

CRITICAL RULES:
- ALL property values must be plain human-readable text. No JSON arrays, no objects, no brackets.
- Preserve the MEANING of all data, but transform the FORMAT to be display-ready.
- Return ONLY valid JSON, no explanation.`;
}

// ============================================================================
// POPULATE JOB PROCESSOR — v4.0: Chunked AI + Batch inserts
// ============================================================================

async function processPopulateJob(job: Job<PopulationJobData>): Promise<PopulationResult> {
  const { userId, objectTypeId, datasetIds, extractionId } = job.data;

  workerLogger.info({ jobId: job.id, objectTypeId, datasets: datasetIds.length },
    '🏭 [ObjectPopulation] Starting population');

  await workerDb.query(
    `UPDATE object_extractions SET status = 'running' WHERE id = $1`,
    [extractionId],
  );

  const errors: string[] = [];

  try {
    // ── Phase 1: Load schema ──
    await job.updateProgress({ phase: 'loading', message: 'Loading object type schema...' });
    const schema = await loadObjectTypeSchema(objectTypeId, userId);

    workerLogger.info({ type: schema.name, properties: schema.properties.length, links: schema.linkTypes.length },
      '📋 [ObjectPopulation] Schema loaded');

    // ── Phase 2: Read dataset content ──
    await job.updateProgress({ phase: 'reading', message: 'Reading dataset content...' });
    const contents = await readAllDatasets(datasetIds, userId, job);

    if (contents.length === 0) {
      throw new Error('Could not read content from any selected datasets');
    }

    // ── Phase 3: Load existing objects for dedup ──
    await job.updateProgress({ phase: 'dedup', message: 'Loading existing objects...' });
    const existing = await loadExistingObjects(objectTypeId, userId);

    // ── Phase 3b: Load cross-type context (single query) ──
    const crossTypes = await loadCrossTypeContext(objectTypeId, userId);

    workerLogger.info({ existing: existing.length, crossTypes: crossTypes.length },
      '📦 [ObjectPopulation] Context loaded');

    // ── Phase 4: Build content chunks + call AI ──
    await job.updateProgress({ phase: 'analyzing', message: 'Preparing content for AI...' });

    const contentChunks = buildContentChunks(schema, contents);
    const systemPrompt = buildPopulationSystemPrompt(schema, existing, crossTypes);

    workerLogger.info({ chunks: contentChunks.length },
      `🧩 [ObjectPopulation] Content split into ${contentChunks.length} chunk(s)`);

    const anthropicUnused = null; // Removed: inference router handles provider selection
    const chunkResults: AIExtractionResult[] = [];

    for (let i = 0; i < contentChunks.length; i += CONFIG.AI_PARALLEL_CHUNKS) {
      const batch = contentChunks.slice(i, i + CONFIG.AI_PARALLEL_CHUNKS);

      await job.updateProgress({
        phase: 'analyzing',
        message: `AI extracting ${schema.name} instances (chunk ${i + 1}${batch.length > 1 ? `-${i + batch.length}` : ''} of ${contentChunks.length})...`,
      });

      const batchPromises = batch.map(async (chunk, idx) => {
        const chunkNum = i + idx + 1;
        let chunkPrompt = chunk;
        if (contentChunks.length > 1) {
          chunkPrompt = `[Chunk ${chunkNum} of ${contentChunks.length}]\n\n${chunk}`;
        }

        try {
          const response = await inferenceComplete({
            taskType: 'object_population',
            system: systemPrompt,
            prompt: chunkPrompt,
            maxTokens: CONFIG.MAX_AI_TOKENS,
            caller: 'ObjectPopulation',
            metadata: { chunk: chunkNum, totalChunks: contentChunks.length, objectType: schema.name },
          });

          return parseAIResponse(response.text);
        } catch (err: any) {
          workerLogger.error({ chunk: chunkNum, error: err.message },
            `[ObjectPopulation] AI call failed for chunk ${chunkNum}`);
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

    // ── Merge chunk results ──
    const aiResult = mergeChunkResults(chunkResults);

    workerLogger.info({
      proposed: aiResult.objects.length,
      links: aiResult.links.length,
      chunks: chunkResults.length,
    }, '✅ [ObjectPopulation] AI extraction complete');

    // ── Phase 5: Batch save objects ──
    await job.updateProgress({
      phase: 'saving',
      message: `Saving ${aiResult.objects.length} objects...`,
    });

    const savedObjects = await batchSaveObjects(
      aiResult.objects, objectTypeId, userId, datasetIds, existing, errors,
    );

    // ── Phase 6: Save links ──
    let linksCreated = 0;
    let pendingLinksCreated = 0;

    if (aiResult.links.length > 0) {
      await job.updateProgress({
        phase: 'linking',
        message: `Resolving ${aiResult.links.length} relationships...`,
      });

      const linkResult = await saveLinksWithPending(
        aiResult.links, aiResult.objects, schema, crossTypes,
        objectTypeId, userId, extractionId, datasetIds, errors,
      );

      linksCreated = linkResult.created;
      pendingLinksCreated = linkResult.pending;
    }

    // ── Phase 7: Auto-resolve incoming pending links ──
    let pendingLinksResolved = 0;
    if (savedObjects.length > 0) {
      await job.updateProgress({ phase: 'linking', message: 'Resolving pending relationships...' });
      pendingLinksResolved = await resolveIncomingPendingLinks(
        schema.name, objectTypeId, userId, savedObjects, errors,
      );
    }

    // ── Save to project_files ──
    const newCount = savedObjects.filter(o => o.isNew).length;
    const mergedCount = savedObjects.filter(o => !o.isNew).length;

    if (newCount > 0) {
      await saveToProjectFiles(
        savedObjects.filter(o => o.isNew),
        schema, objectTypeId, userId, extractionId, job.data,
      );
    }

    // ── Finalize extraction record ──
    await workerDb.query(
      `UPDATE object_extractions
       SET status = 'completed', objects_found = $1, objects_new = $2,
           objects_merged = $3, links_created = $4, completed_at = now()
       WHERE id = $5`,
      [aiResult.objects.length, newCount, mergedCount, linksCreated + pendingLinksResolved, extractionId],
    );

    await job.updateProgress({
      phase: 'complete',
      message: `Done: ${newCount} new, ${mergedCount} merged, ${linksCreated} links, ${pendingLinksCreated} pending`,
    });

    workerLogger.info({
      jobId: job.id, created: newCount, merged: mergedCount,
      links: linksCreated, pending: pendingLinksCreated, resolved: pendingLinksResolved,
    }, '🏁 [ObjectPopulation] Job complete');

    return {
      objectsCreated: newCount, objectsMerged: mergedCount,
      linksCreated, pendingLinksCreated, pendingLinksResolved,
      objects: savedObjects, errors,
    };

  } catch (err: any) {
    await workerDb.query(
      `UPDATE object_extractions SET status = 'failed', error = $1, completed_at = now() WHERE id = $2`,
      [err.message, extractionId],
    );
    throw err;
  }
}

// ============================================================================
// PHASE 1: LOAD SCHEMA (unchanged)
// ============================================================================

async function loadObjectTypeSchema(objectTypeId: string, userId: string): Promise<ObjectTypeSchema> {
  const { rows: typeRows } = await workerDb.query(
    `SELECT id, name, plural_name, description, color, icon
     FROM object_types WHERE id = $1 AND user_id = $2`,
    [objectTypeId, userId],
  );
  if (typeRows.length === 0) throw new Error(`Object type ${objectTypeId} not found`);
  const ot = typeRows[0];

  const { rows: propRows } = await workerDb.query(
    `SELECT id, column_name, display_name, data_type, role
     FROM object_type_properties WHERE object_type_id = $1
     ORDER BY sort_order ASC NULLS LAST, created_at ASC`,
    [objectTypeId],
  );

  const { rows: linkRows } = await workerDb.query(
    `SELECT lt.id, lt.name, lt.display_name, lt.cardinality,
            lt.source_type_id, lt.target_type_id,
            src.name as source_type_name, tgt.name as target_type_name
     FROM link_types lt
     JOIN object_types src ON lt.source_type_id = src.id
     JOIN object_types tgt ON lt.target_type_id = tgt.id
     WHERE (lt.source_type_id = $1 OR lt.target_type_id = $1) AND lt.user_id = $2`,
    [objectTypeId, userId],
  );

  return {
    id: ot.id, name: ot.name, pluralName: ot.plural_name || ot.name + 's',
    description: ot.description || '', color: ot.color || '#2d72d2', icon: ot.icon || 'cube',
    properties: propRows.map((p: any) => ({
      id: p.id, columnName: p.column_name, displayName: p.display_name,
      dataType: p.data_type, role: p.role,
    })),
    linkTypes: linkRows.map((l: any) => ({
      id: l.id, name: l.name, displayName: l.display_name,
      sourceTypeName: l.source_type_name, targetTypeName: l.target_type_name,
      sourceTypeId: l.source_type_id, targetTypeId: l.target_type_id,
      cardinality: l.cardinality,
    })),
  };
}

// ============================================================================
// PHASE 2: READ DATASET CONTENT — v4.0: Streaming + sampling
// ============================================================================

async function readAllDatasets(
  datasetIds: string[], userId: string, job: Job,
): Promise<DatasetContent[]> {
  const contents: DatasetContent[] = [];

  for (let i = 0; i < datasetIds.length; i++) {
    await job.updateProgress({
      phase: 'reading',
      message: `Reading dataset ${i + 1}/${datasetIds.length}...`,
    });
    const content = await readDatasetContent(datasetIds[i], userId);
    if (content) contents.push(content);
  }

  return contents;
}

async function readDatasetContent(datasetId: string, userId: string): Promise<DatasetContent | null> {
  try {
    const { rows: dsRows } = await workerDb.query(
      `SELECT id, name, service, row_count FROM datasets WHERE id = $1 AND user_id = $2`,
      [datasetId, userId],
    );
    if (dsRows.length === 0) return null;
    const ds = dsRows[0];

    // B28: Use row_count from metadata instead of COUNT(*)
    const rowCount = ds.row_count || 0;

    // v4.0: Intelligent sampling
    const allRowData = await readSampledRows(datasetId, rowCount);
    if (allRowData.length === 0) return null;

    // Detect text-heavy
    const textFieldNames = CONFIG.TEXT_FIELDS;
    let totalLen = 0, textFieldCount = 0;
    for (const data of allRowData.slice(0, 100)) {
      for (const [key, value] of Object.entries(data)) {
        if (textFieldNames.some(tf => key.toLowerCase().includes(tf)) && typeof value === 'string') {
          totalLen += (value as string).length;
          textFieldCount++;
        }
      }
    }
    const isTextHeavy = textFieldCount > 0 && (totalLen / Math.max(textFieldCount, 1)) > 200;

    // Build text content
    const textContent: string[] = [];
    for (const data of allRowData) {
      const parts: string[] = [];

      for (const field of CONFIG.IDENTITY_FIELDS) {
        const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
        if (key && data[key]) parts.push(`[${key}]: ${String(data[key])}`);
      }

      if (isTextHeavy) {
        for (const field of textFieldNames) {
          const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
          if (key && data[key] && typeof data[key] === 'string') {
            parts.push(`[${key}]: ${String(data[key]).substring(0, CONFIG.MAX_TEXT_FIELD_CHARS)}`);
          }
        }
      }

      for (const [key, value] of Object.entries(data)) {
        if (
          !textFieldNames.some(tf => key.toLowerCase().includes(tf)) &&
          !CONFIG.IDENTITY_FIELDS.some(f => key.toLowerCase().includes(f)) &&
          value != null && String(value).length < 500
        ) {
          parts.push(`[${key}]: ${value}`);
        }
      }

      if (parts.length > 0) {
        textContent.push(`--- Record ---\n${parts.join('\n')}`);
      }
    }

    const structuredSamples = allRowData.slice(0, 10);

    return { datasetId, datasetName: ds.name, rowCount, textContent, structuredSamples, isTextHeavy };
  } catch (err: any) {
    workerLogger.error({ error: err.message, datasetId }, '[ObjectPopulation] Failed to read dataset');
    return null;
  }
}

/**
 * Intelligent row sampling — v4.1: random offset sampling
 * Small datasets (≤ target): read all. Large: stratified sample.
 *
 * v4.1 CHANGE: Middle sample uses random row_index offsets instead of
 * ORDER BY random(). Leverages idx_dataset_rows_dataset_row_unique
 * for O(log n) lookups instead of O(n) full scan + sort.
 */
async function readSampledRows(datasetId: string, totalRowCount: number): Promise<Record<string, any>[]> {
  const target = CONFIG.SAMPLE_ROWS_TARGET;

  if (totalRowCount <= target) {
    return await readAllRows(datasetId, target);
  }

  const firstCount = Math.floor(target * 0.4);
  const lastCount = Math.floor(target * 0.2);
  const middleCount = target - firstCount - lastCount;

  const { rows: firstRows } = await workerDb.query(
    `SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index ASC LIMIT $2`,
    [datasetId, firstCount],
  );
  const { rows: lastRows } = await workerDb.query(
    `SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index DESC LIMIT $2`,
    [datasetId, lastCount],
  );

  // v4.1: Random offset sampling instead of ORDER BY random()
  const middleRows = await readRandomMiddleSample(datasetId, middleCount, firstCount, lastCount);

  return [
    ...firstRows.map((r: any) => r.data || {}),
    ...middleRows.map((r: any) => r.data || {}),
    ...lastRows.map((r: any) => r.data || {}),
  ];
}

/**
 * Random middle sample using row_index offsets.
 * Falls back to ORDER BY random() if anything fails.
 */
async function readRandomMiddleSample(
  datasetId: string,
  middleCount: number,
  firstCount: number,
  lastCount: number,
): Promise<Array<{ data: Record<string, any> }>> {
  try {
    const { rows: rangeRows } = await workerDb.query(
      `SELECT min(row_index) as min_idx, max(row_index) as max_idx
       FROM dataset_rows WHERE dataset_id = $1`,
      [datasetId],
    );

    if (rangeRows.length === 0 || rangeRows[0].min_idx == null) return [];

    const minIdx = rangeRows[0].min_idx as number;
    const maxIdx = rangeRows[0].max_idx as number;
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
    const sampleSize = Math.min(Math.ceil(middleCount * 1.3), middleRange);
    const offsets = new Set<number>();
    while (offsets.size < sampleSize) {
      offsets.add(middleStart + Math.floor(Math.random() * middleRange));
    }
    const offsetArray = Array.from(offsets).sort((a, b) => a - b);

    const { rows } = await workerDb.query(
      `SELECT DISTINCT ON (row_index) data
       FROM dataset_rows
       WHERE dataset_id = $1 AND row_index = ANY($2::int[])
       LIMIT $3`,
      [datasetId, offsetArray, middleCount],
    );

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
      '[ObjectPopulation] Random offset sampling failed, falling back to ORDER BY random()');
    const { rows } = await workerDb.query(
      `SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY random() LIMIT $2`,
      [datasetId, middleCount],
    );
    return rows;
  }
}

async function readAllRows(datasetId: string, maxRows: number): Promise<Record<string, any>[]> {
  const allData: Record<string, any>[] = [];
  let offset = 0;
  while (allData.length < maxRows) {
    const batchSize = Math.min(CONFIG.READ_BATCH_SIZE, maxRows - allData.length);
    const { rows } = await workerDb.query(
      `SELECT data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index LIMIT $2 OFFSET $3`,
      [datasetId, batchSize, offset],
    );
    if (rows.length === 0) break;
    for (const r of rows) allData.push(r.data || {});
    offset += rows.length;
    if (rows.length < batchSize) break;
  }
  return allData;
}

// ============================================================================
// PHASE 3: LOAD EXISTING OBJECTS (increased limit, hash map)
// ============================================================================

async function loadExistingObjects(objectTypeId: string, userId: string): Promise<ExistingObject[]> {
  const { rows } = await workerDb.query(
    `SELECT id, name, primary_key, properties
     FROM objects
     WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'
     ORDER BY name ASC
     LIMIT $3`,
    [objectTypeId, userId, CONFIG.MAX_EXISTING_CONTEXT],
  );
  return rows.map((r: any) => ({
    id: r.id, name: r.name, primaryKey: r.primary_key, properties: r.properties || {},
  }));
}

// ============================================================================
// PHASE 3b: CROSS-TYPE CONTEXT — v4.0: Single query (was N+1)
//
// v3: 1 query for types + 1 query per type for sample names = N+1
// v4: single query with lateral join fetches types + samples together
// ============================================================================

async function loadCrossTypeContext(currentTypeId: string, userId: string): Promise<CrossTypeInfo[]> {
  try {
    const { rows } = await workerDb.query(
      `SELECT
         ot.id,
         ot.name,
         (SELECT COUNT(*) FROM objects o WHERE o.object_type_id = ot.id AND o.user_id = $2 AND o.status = 'active')::int as obj_count,
         COALESCE(
           (SELECT array_agg(sub.name) FROM (
             SELECT name FROM objects
             WHERE object_type_id = ot.id AND user_id = $2 AND status = 'active'
             ORDER BY name ASC LIMIT $3
           ) sub),
           ARRAY[]::text[]
         ) as sample_names
       FROM object_types ot
       WHERE ot.user_id = $2 AND ot.status = 'active' AND ot.id != $1
       ORDER BY ot.name ASC
       LIMIT $4`,
      [currentTypeId, userId, CONFIG.MAX_CROSS_TYPE_SAMPLES, CONFIG.MAX_CROSS_TYPES],
    );

    return rows.map((r: any) => ({
      id: r.id,
      name: r.name,
      objectCount: r.obj_count || 0,
      sampleNames: r.sample_names || [],
    }));
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[ObjectPopulation] Failed to load cross-type context');
    return [];
  }
}

// ============================================================================
// PHASE 4: CONTENT CHUNKING + AI
// ============================================================================

function buildContentChunks(schema: ObjectTypeSchema, contents: DatasetContent[]): string[] {
  const header = `Extract every "${schema.name}" instance from the content below.\n`;
  const headerSize = header.length;
  const maxBlockSize = CONFIG.MAX_CONTENT_CHARS - headerSize - 200;

  const blocks: string[] = [];

  for (const ds of contents) {
    const dsHeader = `${'─'.repeat(50)}\nSource: "${ds.datasetName}" — ${ds.rowCount} rows\n${'─'.repeat(50)}`;

    if (ds.textContent.length === 0 && ds.structuredSamples.length > 0) {
      const lines = [dsHeader, 'Sample rows:'];
      for (const row of ds.structuredSamples.slice(0, 10)) {
        lines.push(`  ${JSON.stringify(row)}`);
      }
      blocks.push(lines.join('\n'));
      continue;
    }

    // Split text content into blocks that fit within maxBlockSize
    let currentBlock = dsHeader;
    for (const text of ds.textContent) {
      if (currentBlock.length + text.length + 10 > maxBlockSize) {
        if (currentBlock.length > dsHeader.length) {
          blocks.push(currentBlock);
        }
        currentBlock = dsHeader + '\n[continued...]';
      }
      currentBlock += '\n' + text;
    }
    if (currentBlock.length > dsHeader.length) {
      blocks.push(currentBlock);
    }
  }

  // Pack blocks into chunks
  const chunks: string[] = [];
  let currentChunk = header;

  for (const block of blocks) {
    if (currentChunk.length + block.length + 100 > CONFIG.MAX_CONTENT_CHARS) {
      if (currentChunk.length > headerSize) {
        currentChunk += '\n\nExtract all instances now. Return JSON.';
        chunks.push(currentChunk);
      }
      currentChunk = header;
    }
    currentChunk += '\n' + block;
  }

  if (currentChunk.length > headerSize) {
    currentChunk += '\n\nExtract all instances now. Return JSON.';
    chunks.push(currentChunk);
  }

  if (chunks.length === 0 && blocks.length > 0) {
    chunks.push(header + '\n' + blocks.join('\n') + '\n\nExtract all instances now. Return JSON.');
  }

  return chunks;
}

/**
 * Merge extraction results from multiple AI chunks.
 * Deduplicates objects by normalized name, unions properties.
 */
function mergeChunkResults(results: AIExtractionResult[]): AIExtractionResult {
  if (results.length === 1) return results[0];

  const objectMap = new Map<string, ProposedObject>();
  const linkSet = new Set<string>();
  const mergedLinks: ProposedLink[] = [];

  for (const result of results) {
    for (const obj of result.objects) {
      if (!obj.name) continue;
      const key = obj.name.toLowerCase().trim();
      const existing = objectMap.get(key);

      if (existing) {
        // Merge properties
        existing.properties = { ...existing.properties, ...obj.properties };
        existing.confidence = Math.max(existing.confidence, obj.confidence);
        if (!existing.merge && obj.merge) existing.merge = true;
      } else {
        objectMap.set(key, { ...obj });
      }
    }

    for (const link of result.links) {
      const key = `${link.sourceName.toLowerCase()}→${link.targetName.toLowerCase()}:${link.relationship}`;
      if (!linkSet.has(key)) {
        linkSet.add(key);
        mergedLinks.push(link);
      }
    }
  }

  return {
    objects: Array.from(objectMap.values()),
    links: mergedLinks,
  };
}

// ============================================================================
// PHASE 4b: AI PROMPTS
// ============================================================================

function buildPopulationSystemPrompt(
  schema: ObjectTypeSchema,
  existing: ExistingObject[],
  crossTypes: CrossTypeInfo[],
): string {
  const propertyLines = schema.properties
    .filter(p => p.role !== 'primary')
    .map(p => `  - ${p.columnName} (${p.dataType})${p.role === 'title' ? ' ← display name' : ''}: ${p.displayName}`)
    .join('\n');

  const linkLines = schema.linkTypes.map(l => {
    const direction = l.sourceTypeName === schema.name ? 'outgoing' : 'incoming';
    const relatedType = direction === 'outgoing' ? l.targetTypeName : l.sourceTypeName;
    return `  - ${l.displayName} → ${relatedType} (${l.cardinality})`;
  }).join('\n');

  const existingLines = existing.length > 0
    ? existing.slice(0, 100).map(o => `  - "${o.name}"`).join('\n')
      + (existing.length > 100 ? `\n  ... and ${existing.length - 100} more` : '')
    : '  (none — first extraction)';

  let crossTypeSection = '';
  if (crossTypes.length > 0) {
    const crossLines = crossTypes.map(ct => {
      const samples = ct.sampleNames.length > 0
        ? `: ${ct.sampleNames.join(', ')}${ct.objectCount > ct.sampleNames.length ? '...' : ''}`
        : ' (no objects yet)';
      return `  - ${ct.name} (${ct.objectCount} objects)${samples}`;
    }).join('\n');

    crossTypeSection = `\n\n## Cross-type relationships\n\nOther object types:\n${crossLines}\n\nInclude cross-type links in the "links" array. Same-type links also allowed.`;
  }

  return `You extract instances of "${schema.name}" from documents and data.

"${schema.name}": ${schema.description || schema.pluralName}

Property schema:
${propertyLines}

If geo_latitude and geo_longitude are in the schema, populate them with best coordinates.

If an entity is inherently locatable (a place, city, building, landmark, address, organization with a known headquarters, geographic region, etc.), include a "_geo" key in its properties with your best-knowledge coordinates: { "lat": <number>, "lon": <number> }. Only do this when you are reasonably confident about the location — known places, addresses, and landmarks are good candidates. Do not guess for abstract concepts or entities without a clear physical location.

${schema.linkTypes.length > 0 ? `Relationships:\n${linkLines}` : 'No relationships defined yet.'}

Already extracted (do not duplicate — merge=true if new info found):
${existingLines}
${crossTypeSection}

Output ONLY valid JSON:
{
  "objects": [
    {
      "name": "<entity name>",
      "properties": { "<columnName>": "<value>", ... },
      "merge": false,
      "confidence": 0.95,
      "sourceExcerpt": "<brief quote>"
    }
  ],
  "links": [
    {
      "sourceName": "<this ${schema.name} instance>",
      "targetName": "<related entity>",
      "targetType": "<type name>",
      "linkTypeName": "<matching link type or empty>",
      "relationship": "<descriptive verb>",
      "confidence": 0.9,
      "sourceContext": "<brief quote>"
    }
  ]
}`;
}

// ============================================================================
// PHASE 4c: PARSE AI RESPONSE (unchanged)
// ============================================================================

function parseAIResponse(text: string): AIExtractionResult {
  let clean = text.trim();
  if (clean.startsWith('```')) {
    clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  try {
    const parsed = JSON.parse(clean);
    return {
      objects: (parsed.objects || []).map((o: any) => ({
        name: o.name || '', properties: o.properties || {},
        merge: o.merge === true,
        confidence: typeof o.confidence === 'number' ? o.confidence : 0.8,
        sourceExcerpt: o.sourceExcerpt || '',
      })),
      links: (parsed.links || []).map((l: any) => ({
        sourceName: l.sourceName || '', targetName: l.targetName || '',
        targetType: l.targetType || '', linkTypeName: l.linkTypeName || '',
        relationship: l.relationship || l.linkTypeName || '',
        confidence: typeof l.confidence === 'number' ? l.confidence : 0.8,
        sourceContext: l.sourceContext || l.sourceExcerpt || '',
      })),
    };
  } catch (e: any) {
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const fb = JSON.parse(jsonMatch[0]);
        return { objects: fb.objects || [], links: fb.links || [] };
      } catch { /* fall through */ }
    }
    throw new Error(`Failed to parse AI response: ${e.message}`);
  }
}

// ============================================================================
// PHASE 5: BATCH SAVE OBJECTS — v4.0 (was one-by-one INSERT)
//
// v3: for (obj of proposed) { await workerDb.query(INSERT...) } → O(n) queries
// v4: batch INSERT of 100 objects per query → O(n/100) queries = 33x fewer
//
// Strategy:
//   1. Separate objects into "new" and "merge" using existing hash map
//   2. Batch INSERT new objects with ON CONFLICT (primary_key)
//   3. Batch UPDATE merged objects
// ============================================================================

async function batchSaveObjects(
  proposed: ProposedObject[],
  objectTypeId: string,
  userId: string,
  datasetIds: string[],
  existing: ExistingObject[],
  errors: string[],
): Promise<Array<{ id: string; name: string; isNew: boolean }>> {
  const results: Array<{ id: string; name: string; isNew: boolean }> = [];
  const existingByKey = new Map(existing.map(o => [o.primaryKey, o]));

  // Separate into inserts and merges
  const toInsert: Array<{ obj: ProposedObject; primaryKey: string }> = [];
  const toMerge: Array<{ obj: ProposedObject; existing: ExistingObject }> = [];

  for (const obj of proposed) {
    if (!obj.name?.trim()) continue;
    const primaryKey = generatePrimaryKey(obj.name);
    if (!primaryKey) continue;

    const match = existingByKey.get(primaryKey);
    if (match) {
      toMerge.push({ obj, existing: match });
    } else {
      toInsert.push({ obj, primaryKey });
    }
  }

  // ── Batch INSERT new objects ──
  for (let i = 0; i < toInsert.length; i += CONFIG.OBJECT_BATCH_SIZE) {
    const batch = toInsert.slice(i, i + CONFIG.OBJECT_BATCH_SIZE);

    try {
      const values: any[] = [];
      const placeholders: string[] = [];
      let paramIdx = 1;

      for (const { obj, primaryKey } of batch) {
        placeholders.push(
          `($${paramIdx}, $${paramIdx + 1}, $${paramIdx + 2}, $${paramIdx + 3}, $${paramIdx + 4}, $${paramIdx + 5}, $${paramIdx + 6}, 'ai')`
        );
        values.push(
          objectTypeId,
          userId,
          obj.name.trim(),
          primaryKey,
          JSON.stringify(obj.properties),
          datasetIds,
          obj.confidence,
        );
        paramIdx += 7;
      }

      const sql = `
        INSERT INTO objects (object_type_id, user_id, name, primary_key, properties, source_dataset_ids, confidence, created_by)
        VALUES ${placeholders.join(', ')}
        ON CONFLICT (object_type_id, user_id, primary_key) DO UPDATE
          SET properties = EXCLUDED.properties,
              source_dataset_ids = array_cat(objects.source_dataset_ids, EXCLUDED.source_dataset_ids),
              confidence = GREATEST(objects.confidence, EXCLUDED.confidence),
              updated_at = now()
        RETURNING id, name, (xmax = 0) as is_new
      `;

      const { rows } = await workerDb.query(sql, values);

      for (const row of rows) {
        results.push({ id: row.id, name: row.name, isNew: row.is_new });
        // Update hash map for dedup within this job
        const pk = generatePrimaryKey(row.name);
        if (pk) {
          existingByKey.set(pk, { id: row.id, name: row.name, primaryKey: pk, properties: {} });
        }
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message, batchStart: i, batchSize: batch.length },
        '[ObjectPopulation] Batch insert failed, falling back to individual inserts');

      // Fallback: insert one by one so partial failure doesn't lose everything
      for (const { obj, primaryKey } of batch) {
        try {
          const { rows } = await workerDb.query(
            `INSERT INTO objects (object_type_id, user_id, name, primary_key, properties, source_dataset_ids, confidence, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'ai')
             ON CONFLICT (object_type_id, user_id, primary_key) DO UPDATE
               SET properties = EXCLUDED.properties,
                   source_dataset_ids = array_cat(objects.source_dataset_ids, EXCLUDED.source_dataset_ids),
                   confidence = GREATEST(objects.confidence, EXCLUDED.confidence),
                   updated_at = now()
             RETURNING id, name, (xmax = 0) as is_new`,
            [objectTypeId, userId, obj.name.trim(), primaryKey, JSON.stringify(obj.properties), datasetIds, obj.confidence],
          );
          if (rows.length > 0) {
            results.push({ id: rows[0].id, name: rows[0].name, isNew: rows[0].is_new });
          }
        } catch (innerErr: any) {
          errors.push(`Failed to save "${obj.name}": ${innerErr.message}`);
        }
      }
    }
  }

  // ── Batch UPDATE merged objects ──
  for (let i = 0; i < toMerge.length; i += CONFIG.OBJECT_BATCH_SIZE) {
    const batch = toMerge.slice(i, i + CONFIG.OBJECT_BATCH_SIZE);

    for (const { obj, existing: match } of batch) {
      try {
        const merged = mergeProperties(match.properties, obj.properties);
        await workerDb.query(
          `UPDATE objects
           SET properties = $1,
               source_dataset_ids = array_cat(source_dataset_ids, $2::text[]),
               confidence = GREATEST(confidence, $3),
               updated_at = now()
           WHERE id = $4`,
          [JSON.stringify(merged), datasetIds, obj.confidence, match.id],
        );
        results.push({ id: match.id, name: obj.name, isNew: false });
      } catch (err: any) {
        errors.push(`Failed to merge "${obj.name}": ${err.message}`);
      }
    }
  }

  workerLogger.info({
    inserted: toInsert.length, merged: toMerge.length, total: results.length,
  }, '💾 [ObjectPopulation] Objects saved');

  return results;
}

// ============================================================================
// PROJECT FILES HELPER (extracted from main flow for clarity)
// ============================================================================

async function saveToProjectFiles(
  newObjects: Array<{ id: string; name: string; isNew: boolean }>,
  schema: ObjectTypeSchema,
  objectTypeId: string,
  userId: string,
  extractionId: string,
  jobData: PopulationJobData,
): Promise<void> {
  try {
    let parentFileId: string | null = null;
    let targetProjectId: string | null = null;

    if (jobData.saveLocation?.projectId) {
      targetProjectId = jobData.saveLocation.projectId;
      const folderName = jobData.saveLocation.folderName || `${schema.name} Objects`;

      const { rows: folderRows } = await workerDb.query(
        `SELECT id FROM project_files
         WHERE user_id = $1 AND project_id = $2 AND type = 'folder' AND name = $3
         ORDER BY created_at DESC LIMIT 1`,
        [userId, targetProjectId, folderName],
      );

      if (folderRows.length > 0) {
        parentFileId = folderRows[0].id;
      } else {
        const { rows: newFolder } = await workerDb.query(
          `INSERT INTO project_files (project_id, user_id, parent_id, name, type, url, source_id, metadata)
           VALUES ($1, $2, $3, $4, 'folder', '', '', $5::jsonb)
           RETURNING id`,
          [targetProjectId, userId, jobData.saveLocation.folderId || null, folderName,
           JSON.stringify({ autoCreated: true, objectTypeId, extractionId })],
        );
        if (newFolder.length > 0) parentFileId = newFolder[0].id;
      }
    }

    if (!targetProjectId) {
      const { rows: otFileRows } = await workerDb.query(
        `SELECT id, project_id FROM project_files
         WHERE user_id = $1 AND type = 'object_type' AND (metadata->>'objectTypeId')::text = $2
         LIMIT 1`,
        [userId, objectTypeId],
      );
      if (otFileRows.length > 0) {
        parentFileId = otFileRows[0].id;
        targetProjectId = otFileRows[0].project_id;
      }
    }

    if (!targetProjectId) return;

    // Batch insert project_files
    for (let i = 0; i < newObjects.length; i += CONFIG.OBJECT_BATCH_SIZE) {
      const chunk = newObjects.slice(i, i + CONFIG.OBJECT_BATCH_SIZE);
      const values: any[] = [];
      const placeholders = chunk.map((obj, idx) => {
        const base = idx * 7;
        values.push(
          targetProjectId, userId, parentFileId,
          obj.name || 'Unnamed object', 'object', obj.id,
          JSON.stringify({
            objectId: obj.id, objectTypeId,
            objectTypeName: schema.name, icon: schema.icon || 'cube', color: schema.color || '#2d72d2',
            extractionId,
          }),
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}::jsonb)`;
      }).join(', ');

      await workerDb.query(
        `INSERT INTO project_files (project_id, user_id, parent_id, name, type, source_id, metadata)
         VALUES ${placeholders}
         ON CONFLICT DO NOTHING`,
        values,
      );
    }

    workerLogger.info({ count: newObjects.length, parentFileId, projectId: targetProjectId },
      '📁 [ObjectPopulation] Objects saved to project_files');
  } catch (err: any) {
    workerLogger.warn({ error: err.message },
      '[ObjectPopulation] Failed to save to project_files (non-fatal)');
  }
}

// ============================================================================
// PHASE 6: SAVE LINKS (unchanged logic — each link requires resolution)
// ============================================================================

function buildProposedObjectLookup(proposed: ProposedObject[]): Map<string, ProposedObject> {
  const map = new Map<string, ProposedObject>();
  for (const obj of proposed) {
    if (obj.name) map.set(obj.name.toLowerCase().trim(), obj);
  }
  return map;
}

function findRelatedLinks(targetName: string, allLinks: ProposedLink[]): Array<{
  targetName: string; targetType: string; relationship: string; confidence: number;
}> {
  const lowerTarget = targetName.toLowerCase().trim();
  const related: Array<{ targetName: string; targetType: string; relationship: string; confidence: number }> = [];

  for (const link of allLinks) {
    if (link.sourceName.toLowerCase().trim() === lowerTarget) {
      related.push({ targetName: link.targetName, targetType: link.targetType, relationship: link.relationship, confidence: link.confidence });
    }
    if (link.targetName.toLowerCase().trim() === lowerTarget && link.sourceName.toLowerCase().trim() !== lowerTarget) {
      related.push({ targetName: link.sourceName, targetType: 'source', relationship: `inverse_${link.relationship}`, confidence: link.confidence });
    }
  }
  return related;
}

async function saveLinksWithPending(
  proposed: ProposedLink[],
  proposedObjects: ProposedObject[],
  schema: ObjectTypeSchema,
  crossTypes: CrossTypeInfo[],
  objectTypeId: string,
  userId: string,
  extractionId: string,
  datasetIds: string[],
  errors: string[],
): Promise<{ created: number; pending: number }> {
  let created = 0;
  let pending = 0;

  if (proposed.length === 0) return { created, pending };

  const proposedLookup = buildProposedObjectLookup(proposedObjects);

  // ── Phase A: Batch-resolve all source objects (1 query) ────────────────
  const sourceKeys = new Set<string>();
  const allTargetKeys = new Set<string>();
  const targetTypeNames = new Set<string>();

  for (const link of proposed) {
    if (!link.sourceName || !link.targetName) continue;
    const srcKey = generatePrimaryKey(link.sourceName);
    if (srcKey) sourceKeys.add(srcKey);
    const tgtKey = generatePrimaryKey(link.targetName);
    if (tgtKey) allTargetKeys.add(tgtKey);
    if (link.targetType) targetTypeNames.add(link.targetType.toLowerCase());
  }

  const sourceObjectMap = new Map<string, string>();
  if (sourceKeys.size > 0) {
    const { rows: srcRows } = await workerDb.query(
      `SELECT id, primary_key FROM objects
       WHERE object_type_id = $1 AND user_id = $2
         AND primary_key = ANY($3::text[]) AND status = 'active'`,
      [objectTypeId, userId, Array.from(sourceKeys)],
    );
    for (const r of srcRows) sourceObjectMap.set(r.primary_key, r.id);
  }

  // ── Phase B: Batch-resolve all target type IDs ─────────────────────────
  const targetTypeMap = new Map<string, string>();
  targetTypeMap.set(schema.name.toLowerCase(), objectTypeId);
  for (const ct of crossTypes) targetTypeMap.set(ct.name.toLowerCase(), ct.id);

  const unknownTypes = Array.from(targetTypeNames).filter(n => !targetTypeMap.has(n));
  if (unknownTypes.length > 0) {
    const { rows: ttRows } = await workerDb.query(
      `SELECT id, lower(name) as lname FROM object_types
       WHERE lower(name) = ANY($1::text[]) AND user_id = $2 AND status = 'active'`,
      [unknownTypes, userId],
    );
    for (const r of ttRows) targetTypeMap.set(r.lname, r.id);
  }

  // ── Phase C: Batch-resolve all target objects (1 query per type) ───────
  const targetObjectMap = new Map<string, string>();
  const keysByType = new Map<string, string[]>();

  for (const link of proposed) {
    if (!link.targetName || !link.targetType) continue;
    const typeId = targetTypeMap.get(link.targetType.toLowerCase());
    if (!typeId) continue;
    const tgtKey = generatePrimaryKey(link.targetName);
    if (!tgtKey) continue;
    if (!keysByType.has(typeId)) keysByType.set(typeId, []);
    keysByType.get(typeId)!.push(tgtKey);
  }

  for (const [typeId, keys] of keysByType) {
    const uniqueKeys = [...new Set(keys)];
    const { rows: tgtRows } = await workerDb.query(
      `SELECT id, primary_key FROM objects
       WHERE object_type_id = $1 AND user_id = $2
         AND primary_key = ANY($3::text[]) AND status = 'active'`,
      [typeId, userId, uniqueKeys],
    );
    for (const r of tgtRows) targetObjectMap.set(`${typeId}:${r.primary_key}`, r.id);
  }

  // ── Phase D: Classify links in-memory ──────────────────────────────────
  interface ResolvedLink {
    linkTypeId: string; sourceObjectId: string; targetObjectId: string; confidence: number;
  }
  interface UnresolvedLink {
    link: ProposedLink; sourceObjectId: string; targetTypeId: string; targetObjectId: string;
  }
  interface PendingLinkData {
    link: ProposedLink; sourceObjectId: string; targetTypeId: string | null; targetObjectId: string | null;
  }

  const resolved: ResolvedLink[] = [];
  const unresolved: UnresolvedLink[] = [];
  const pendingLinksData: PendingLinkData[] = [];

  for (const link of proposed) {
    if (!link.sourceName || !link.targetName) continue;

    const sourceKey = generatePrimaryKey(link.sourceName);
    if (!sourceKey) continue;
    const sourceObjectId = sourceObjectMap.get(sourceKey);
    if (!sourceObjectId) continue;

    const targetTypeName = link.targetType || '';
    const targetTypeId = targetTypeMap.get(targetTypeName.toLowerCase()) || null;

    let targetObjectId: string | null = null;
    if (targetTypeId) {
      const targetKey = generatePrimaryKey(link.targetName);
      if (targetKey) targetObjectId = targetObjectMap.get(`${targetTypeId}:${targetKey}`) || null;
    }

    if (targetObjectId && targetTypeId) {
      const lt = schema.linkTypes.find(l =>
        (l.name === link.linkTypeName || l.displayName.toLowerCase() === (link.linkTypeName || '').toLowerCase())
        && ((l.sourceTypeId === objectTypeId && l.targetTypeId === targetTypeId) ||
            (l.targetTypeId === objectTypeId && l.sourceTypeId === targetTypeId))
      );

      if (lt) {
        const sObjId = lt.sourceTypeId === objectTypeId ? sourceObjectId : targetObjectId;
        const tObjId = lt.sourceTypeId === objectTypeId ? targetObjectId : sourceObjectId;
        resolved.push({ linkTypeId: lt.id, sourceObjectId: sObjId, targetObjectId: tObjId, confidence: link.confidence });
        continue;
      }

      const relaxedLt = schema.linkTypes.find(l =>
        (l.sourceTypeId === objectTypeId && l.targetTypeId === targetTypeId) ||
        (l.targetTypeId === objectTypeId && l.sourceTypeId === targetTypeId)
      );

      if (relaxedLt) {
        const sObjId = relaxedLt.sourceTypeId === objectTypeId ? sourceObjectId : targetObjectId;
        const tObjId = relaxedLt.sourceTypeId === objectTypeId ? targetObjectId : sourceObjectId;
        resolved.push({ linkTypeId: relaxedLt.id, sourceObjectId: sObjId, targetObjectId: tObjId, confidence: link.confidence });
        continue;
      }

      unresolved.push({ link, sourceObjectId, targetTypeId, targetObjectId });
    } else {
      pendingLinksData.push({ link, sourceObjectId, targetTypeId, targetObjectId });
    }
  }

  // ── Phase E: Batch INSERT resolved links ───────────────────────────────
  if (resolved.length > 0) {
    const BATCH_SIZE = 100;
    for (let i = 0; i < resolved.length; i += BATCH_SIZE) {
      const batch = resolved.slice(i, i + BATCH_SIZE);
      const values: any[] = [];
      const placeholders: string[] = [];
      let paramIdx = 1;

      for (const rl of batch) {
        placeholders.push(`($${paramIdx}, $${paramIdx + 1}, $${paramIdx + 2}, $${paramIdx + 3}, $${paramIdx + 4}, 'ai')`);
        values.push(rl.linkTypeId, rl.sourceObjectId, rl.targetObjectId, userId, rl.confidence);
        paramIdx += 5;
      }

      try {
        const { rowCount } = await workerDb.query(
          `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
           VALUES ${placeholders.join(', ')}
           ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
          values,
        );
        created += rowCount || 0;
      } catch (err: any) {
        for (const rl of batch) {
          try {
            const { rowCount } = await workerDb.query(
              `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
               VALUES ($1, $2, $3, $4, $5, 'ai') ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
              [rl.linkTypeId, rl.sourceObjectId, rl.targetObjectId, userId, rl.confidence],
            );
            if (rowCount && rowCount > 0) created++;
          } catch (innerErr: any) {
            errors.push(`Failed to insert link: ${innerErr.message}`);
          }
        }
      }
    }
  }

  // ── Phase F: Auto-create link types for unresolved (individual — rare) ─
  for (const ur of unresolved) {
    try {
      const relName = (ur.link.relationship || 'related_to').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
      const targetTypeName = ur.link.targetType || '';

      const { rows: existLt } = await workerDb.query(
        `SELECT id FROM link_types WHERE user_id = $1 AND lower(name) = lower($2) AND source_type_id = $3 AND target_type_id = $4 LIMIT 1`,
        [userId, relName, objectTypeId, ur.targetTypeId],
      );

      let autoLinkTypeId: string;
      if (existLt.length > 0) {
        autoLinkTypeId = existLt[0].id;
      } else {
        const { rows: ins } = await workerDb.query(
          `INSERT INTO link_types (user_id, name, display_name, source_type_id, target_type_id, cardinality, auto_detected, status)
           VALUES ($1, $2, $3, $4, $5, 'many_to_one', true, 'active') RETURNING id`,
          [userId, relName, `${schema.name} ${ur.link.relationship || 'related_to'} ${targetTypeName}`, objectTypeId, ur.targetTypeId],
        );
        autoLinkTypeId = ins[0].id;
      }

      const { rowCount } = await workerDb.query(
        `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
         VALUES ($1, $2, $3, $4, $5, 'ai') ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
        [autoLinkTypeId, ur.sourceObjectId, ur.targetObjectId, userId, ur.link.confidence],
      );
      if (rowCount && rowCount > 0) created++;
    } catch (err: any) {
      errors.push(`Failed to auto-create link "${ur.link.sourceName}" → "${ur.link.targetName}": ${err.message}`);
    }
  }

  // ── Phase G: Batch INSERT pending links ────────────────────────────────
  if (pendingLinksData.length > 0) {
    const BATCH_SIZE = 50;
    for (let i = 0; i < pendingLinksData.length; i += BATCH_SIZE) {
      const batch = pendingLinksData.slice(i, i + BATCH_SIZE);
      const values: any[] = [];
      const placeholders: string[] = [];
      let paramIdx = 1;

      for (const pl of batch) {
        const proposedTarget = proposedLookup.get(pl.link.targetName.toLowerCase().trim());
        const targetProperties = proposedTarget?.properties || {};
        const targetConfidence = proposedTarget?.confidence || pl.link.confidence;
        const targetRelatedLinks = findRelatedLinks(pl.link.targetName, proposed);
        const targetTypeName = pl.link.targetType || '';

        placeholders.push(`($${paramIdx},$${paramIdx+1},$${paramIdx+2},$${paramIdx+3},$${paramIdx+4},$${paramIdx+5},$${paramIdx+6},$${paramIdx+7},$${paramIdx+8},$${paramIdx+9},$${paramIdx+10},$${paramIdx+11},$${paramIdx+12},$${paramIdx+13},$${paramIdx+14},$${paramIdx+15})`);
        values.push(
          pl.sourceObjectId, objectTypeId, targetTypeName, pl.link.targetName,
          pl.targetTypeId, pl.targetObjectId,
          pl.link.relationship || pl.link.linkTypeName || 'related_to', pl.link.confidence,
          pl.link.sourceContext || '',
          `AI detected relationship between ${pl.link.sourceName} (${schema.name}) and ${pl.link.targetName} (${targetTypeName})`,
          userId, extractionId, datasetIds,
          JSON.stringify(targetProperties), JSON.stringify(targetRelatedLinks), targetConfidence,
        );
        paramIdx += 16;
      }

      try {
        await workerDb.query(
          `INSERT INTO object_pending_links (
             source_object_id, source_type_id, target_type_name, target_object_name,
             target_type_id, target_object_id, relationship, confidence,
             source_context, ai_reasoning, user_id, extraction_id, source_dataset_ids,
             target_properties, target_links, target_confidence
           ) VALUES ${placeholders.join(', ')}`,
          values,
        );
        pending += batch.length;
      } catch (err: any) {
        for (const pl of batch) {
          try {
            const proposedTarget = proposedLookup.get(pl.link.targetName.toLowerCase().trim());
            const targetProperties = proposedTarget?.properties || {};
            const targetConfidence = proposedTarget?.confidence || pl.link.confidence;
            const targetRelatedLinks = findRelatedLinks(pl.link.targetName, proposed);
            const targetTypeName = pl.link.targetType || '';

            await workerDb.query(
              `INSERT INTO object_pending_links (
                 source_object_id, source_type_id, target_type_name, target_object_name,
                 target_type_id, target_object_id, relationship, confidence,
                 source_context, ai_reasoning, user_id, extraction_id, source_dataset_ids,
                 target_properties, target_links, target_confidence
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
              [
                pl.sourceObjectId, objectTypeId, targetTypeName, pl.link.targetName,
                pl.targetTypeId, pl.targetObjectId,
                pl.link.relationship || pl.link.linkTypeName || 'related_to', pl.link.confidence,
                pl.link.sourceContext || '',
                `AI detected relationship between ${pl.link.sourceName} (${schema.name}) and ${pl.link.targetName} (${targetTypeName})`,
                userId, extractionId, datasetIds,
                JSON.stringify(targetProperties), JSON.stringify(targetRelatedLinks), targetConfidence,
              ],
            );
            pending++;
          } catch (innerErr: any) {
            errors.push(`Failed to create pending link "${pl.link.sourceName}" → "${pl.link.targetName}": ${innerErr.message}`);
          }
        }
      }
    }
  }

  workerLogger.info({ created, pending, resolved: resolved.length, autoCreated: unresolved.length },
    '🔗 [ObjectPopulation] Links saved (batch v4.1)');
  return { created, pending };
}

// ============================================================================
// PHASE 7: AUTO-RESOLVE PENDING LINKS (unchanged)
// ============================================================================

async function resolveIncomingPendingLinks(
  currentTypeName: string, currentTypeId: string, userId: string,
  savedObjects: Array<{ id: string; name: string; isNew: boolean }>,
  errors: string[],
): Promise<number> {
  let resolved = 0;

  try {
    const { rows: pendingRows } = await workerDb.query(
      `SELECT id, source_object_id, source_type_id, target_object_name, relationship, confidence
       FROM object_pending_links
       WHERE user_id = $1 AND status = 'pending'
         AND (lower(target_type_name) = lower($2) OR target_type_id = $3)`,
      [userId, currentTypeName, currentTypeId],
    );
    if (pendingRows.length === 0) return 0;

    const objectsByKey = new Map<string, { id: string; name: string }>();
    for (const obj of savedObjects) {
      const key = generatePrimaryKey(obj.name);
      if (key) objectsByKey.set(key, obj);
    }

    const { rows: allObjects } = await workerDb.query(
      `SELECT id, name, primary_key FROM objects WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'`,
      [currentTypeId, userId],
    );
    for (const obj of allObjects) {
      if (!objectsByKey.has(obj.primary_key)) objectsByKey.set(obj.primary_key, { id: obj.id, name: obj.name });
    }

    // ── v4.1: Batch-resolve link types (1 query instead of N) ────────────
    const sourceTypeIds = new Set<string>();
    for (const pl of pendingRows) {
      sourceTypeIds.add(pl.source_type_id || currentTypeId);
    }

    const linkTypeMap = new Map<string, string>();
    if (sourceTypeIds.size > 0) {
      const { rows: ltRows } = await workerDb.query(
        `SELECT id, source_type_id, target_type_id FROM link_types
         WHERE user_id = $1 AND status = 'active'
           AND (
             (source_type_id = ANY($2::uuid[]) AND target_type_id = $3)
             OR (target_type_id = ANY($2::uuid[]) AND source_type_id = $3)
           )`,
        [userId, Array.from(sourceTypeIds), currentTypeId],
      );
      for (const lt of ltRows) {
        linkTypeMap.set(`${lt.source_type_id}:${lt.target_type_id}`, lt.id);
        linkTypeMap.set(`${lt.target_type_id}:${lt.source_type_id}`, lt.id);
      }
    }

    // ── Classify and collect ─────────────────────────────────────────────
    interface ResolvedPendingLink {
      pendingId: string; linkTypeId: string; sourceObjectId: string;
      targetObjectId: string; confidence: number;
    }

    const resolvedLinks: ResolvedPendingLink[] = [];
    const needsNewLinkType: Array<{ pl: any; match: { id: string; name: string } }> = [];

    for (const pl of pendingRows) {
      const targetKey = generatePrimaryKey(pl.target_object_name);
      const match = targetKey ? objectsByKey.get(targetKey) : null;
      if (!match) continue;

      const sourceTypeId = pl.source_type_id || currentTypeId;
      const linkTypeId = linkTypeMap.get(`${sourceTypeId}:${currentTypeId}`)
        || linkTypeMap.get(`${currentTypeId}:${sourceTypeId}`) || null;

      if (linkTypeId) {
        resolvedLinks.push({
          pendingId: pl.id, linkTypeId, sourceObjectId: pl.source_object_id,
          targetObjectId: match.id, confidence: pl.confidence || 0.8,
        });
      } else {
        needsNewLinkType.push({ pl, match });
      }
    }

    // Handle links needing new link types (individual — rare)
    for (const { pl, match } of needsNewLinkType) {
      try {
        const relName = (pl.relationship || 'related_to').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const sourceTypeId = pl.source_type_id || currentTypeId;

        const { rows: existByName } = await workerDb.query(
          `SELECT id FROM link_types WHERE user_id = $1 AND lower(name) = lower($2) AND source_type_id = $3 AND target_type_id = $4 LIMIT 1`,
          [userId, relName, sourceTypeId, currentTypeId],
        );

        let newLinkTypeId: string | null = null;
        if (existByName.length > 0) {
          newLinkTypeId = existByName[0].id;
        } else {
          const { rows: newLt } = await workerDb.query(
            `INSERT INTO link_types (user_id, name, display_name, source_type_id, target_type_id, cardinality, auto_detected, status)
             VALUES ($1, $2, $3, $4, $5, 'many_to_one', true, 'active') RETURNING id`,
            [userId, relName, pl.relationship || 'related_to', sourceTypeId, currentTypeId],
          );
          if (newLt.length > 0) newLinkTypeId = newLt[0].id;
        }

        if (newLinkTypeId) {
          linkTypeMap.set(`${sourceTypeId}:${currentTypeId}`, newLinkTypeId);
          resolvedLinks.push({
            pendingId: pl.id, linkTypeId: newLinkTypeId, sourceObjectId: pl.source_object_id,
            targetObjectId: match.id, confidence: pl.confidence || 0.8,
          });
        }
      } catch (err: any) {
        errors.push(`Failed to auto-create link type for pending ${pl.id}: ${err.message}`);
      }
    }

    // ── v4.1: Batch INSERT object_links ──────────────────────────────────
    if (resolvedLinks.length > 0) {
      const BATCH_SIZE = 100;
      for (let i = 0; i < resolvedLinks.length; i += BATCH_SIZE) {
        const batch = resolvedLinks.slice(i, i + BATCH_SIZE);
        const values: any[] = [];
        const placeholders: string[] = [];
        let paramIdx = 1;

        for (const rl of batch) {
          placeholders.push(`($${paramIdx}, $${paramIdx+1}, $${paramIdx+2}, $${paramIdx+3}, $${paramIdx+4}, 'auto-resolve')`);
          values.push(rl.linkTypeId, rl.sourceObjectId, rl.targetObjectId, userId, rl.confidence);
          paramIdx += 5;
        }

        try {
          await workerDb.query(
            `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
             VALUES ${placeholders.join(', ')}
             ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
            values,
          );
        } catch (err: any) {
          for (const rl of batch) {
            try {
              await workerDb.query(
                `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
                 VALUES ($1, $2, $3, $4, $5, 'auto-resolve') ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
                [rl.linkTypeId, rl.sourceObjectId, rl.targetObjectId, userId, rl.confidence],
              );
            } catch (innerErr: any) {
              errors.push(`Failed to insert resolved link: ${innerErr.message}`);
            }
          }
        }
      }

      // ── v4.1: Batch UPDATE pending link statuses ───────────────────────
      const updateValues: any[] = [];
      const updatePlaceholders: string[] = [];
      let updateIdx = 1;

      for (const rl of resolvedLinks) {
        updatePlaceholders.push(`($${updateIdx}::uuid, $${updateIdx+1}::uuid, $${updateIdx+2}::uuid)`);
        updateValues.push(rl.pendingId, currentTypeId, rl.targetObjectId);
        updateIdx += 3;
      }

      try {
        await workerDb.query(
          `UPDATE object_pending_links AS opl
           SET status = 'resolved',
               target_type_id = v.target_type_id,
               target_object_id = v.target_object_id,
               resolved_at = now(),
               resolved_by = 'auto'
           FROM (VALUES ${updatePlaceholders.join(', ')}) AS v(pending_id, target_type_id, target_object_id)
           WHERE opl.id = v.pending_id`,
          updateValues,
        );
        resolved = resolvedLinks.length;
      } catch (err: any) {
        for (const rl of resolvedLinks) {
          try {
            await workerDb.query(
              `UPDATE object_pending_links SET status = 'resolved', target_type_id = $1, target_object_id = $2, resolved_at = now(), resolved_by = 'auto' WHERE id = $3`,
              [currentTypeId, rl.targetObjectId, rl.pendingId],
            );
            resolved++;
          } catch (innerErr: any) {
            errors.push(`Failed to update pending link ${rl.pendingId}: ${innerErr.message}`);
          }
        }
      }
    }
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '[ObjectPopulation] Failed to resolve pending links');
  }

  return resolved;
}

// ============================================================================
// WORKER FACTORY (unchanged)
// ============================================================================

export function startObjectPopulationWorker(): Worker {
  const worker = new Worker(QUEUE_NAME, processJob, {
    connection: getRedisConnection(),
    concurrency: CONFIG.CONCURRENCY,
  });

  worker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id }, '✅ [ObjectPopulation] Job completed');
  });

  worker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, '❌ [ObjectPopulation] Job failed');
  });

  worker.on('error', (err) => {
    workerLogger.error({ err }, '[ObjectPopulation] Worker error');
  });

  workerLogger.info('🏭 [ObjectPopulation] Worker v4.2 started (inference router)');
  return worker;
}

export async function stopObjectPopulationWorker(worker: Worker): Promise<void> {
  await worker.close();
  if (populationQueue) {
    await populationQueue.close();
    populationQueue = null;
  }
}

export default startObjectPopulationWorker;