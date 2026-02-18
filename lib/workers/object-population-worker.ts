// lib/workers/object-population-worker.ts
/**
 * Object Population Worker v1.0
 *
 * PURPOSE:
 * Given an object type (e.g. "Researcher") and a set of datasets,
 * reads the content, asks Claude to extract every instance of that type,
 * then deduplicates against existing objects and saves new/merged instances.
 *
 * ARCHITECTURE:
 * ┌─────────────────────────────────────────────────────────────┐
 * │ Frontend (ObjectTypeView → ExtractObjectsWizard)            │
 * │   POST /api/model/objects/extract → enqueue → returns jobId │
 * │   Poll GET /api/model/objects/extract?jobId=xxx for status  │
 * │                                                             │
 * │ Object Population Worker (this file)                        │
 * │   1. Load object type schema (properties, link types)       │
 * │   2. Read content from datasets (same as entity-extraction) │
 * │   3. Load existing objects for dedup context                │
 * │   4. Call Claude: "extract instances of {type}"             │
 * │   5. Generate primary keys, dedup, merge properties         │
 * │   6. Save new objects + update enriched ones                │
 * │   7. Resolve + save links between objects                   │
 * │   8. Return summary for frontend                            │
 * └─────────────────────────────────────────────────────────────┘
 *
 * TABLES USED:
 * - object_types           (read: type schema)
 * - object_type_properties (read: property definitions)
 * - link_types             (read: relationship definitions)
 * - datasets               (read: source info)
 * - dataset_transactions    (read: latest data)
 * - dataset_rows            (read: actual content)
 * - objects                 (read+write: instances)
 * - object_links            (write: relationships)
 * - object_extractions      (write: job tracking)
 *
 * @module lib/workers/object-population-worker
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { workerLogger } from '@/lib/logger';
import { workerDb } from '@/lib/db/worker-pool';
import Anthropic from '@anthropic-ai/sdk';
import { generatePrimaryKey, mergeProperties } from '@/lib/utils/primary-key';

// ============================================================================
// CONSTANTS
// ============================================================================

const QUEUE_NAME = 'object-population';

const CONFIG = {
  MAX_ROWS_PER_DATASET: 200,
  MAX_CONTENT_CHARS: 120_000,
  MAX_AI_TOKENS: 16_000,
  AI_MODEL: 'claude-sonnet-4-20250514',
  TEXT_FIELDS: [
    'content', 'body', 'text', 'description', 'notes', 'summary',
    'abstract', 'details', 'comment', 'message', 'bio', 'about',
    'html', 'markdown', 'raw_text', 'full_text', 'page_content',
  ],
  IDENTITY_FIELDS: [
    'title', 'name', 'subject', 'heading', 'label', 'display_name',
  ],
  CONCURRENCY: 2,
  COMPLETED_AGE: 3600 * 2,
  COMPLETED_COUNT: 200,
  FAILED_AGE: 86400,
  FAILED_COUNT: 500,
  /** Max existing objects to send as dedup context */
  MAX_EXISTING_CONTEXT: 200,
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
}

interface ObjectTypeSchema {
  id: string;
  name: string;
  pluralName: string;
  description: string;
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
  confidence: number;
}

interface PopulationResult {
  objectsCreated: number;
  objectsMerged: number;
  linksCreated: number;
  objects: Array<{ id: string; name: string; isNew: boolean }>;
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

// ============================================================================
// QUEUE
// ============================================================================

let populationQueue: Queue | null = null;

function getPopulationQueue(): Queue {
  if (!populationQueue) {
    populationQueue = new Queue(QUEUE_NAME, {
      connection: getRedisConnection(),
      defaultJobOptions: {
        removeOnComplete: { age: CONFIG.COMPLETED_AGE, count: CONFIG.COMPLETED_COUNT },
        removeOnFail: { age: CONFIG.FAILED_AGE, count: CONFIG.FAILED_COUNT },
        attempts: 2,
        backoff: { type: 'exponential', delay: 15_000 },
      },
    });
  }
  return populationQueue;
}

export async function enqueuePopulation(data: PopulationJobData): Promise<string> {
  const queue = getPopulationQueue();
  const jobId = `populate-${data.objectTypeId}-${Date.now()}`;

  const job = await queue.add('populate', data, {
    jobId,
    priority: 2,
  });

  workerLogger.info({ jobId, objectTypeId: data.objectTypeId, datasets: data.datasetIds.length },
    '📋 [ObjectPopulation] Job enqueued');

  return job.id || jobId;
}

export async function getPopulationStatus(jobId: string): Promise<{
  status: 'waiting' | 'active' | 'completed' | 'failed';
  progress?: any;
  result?: PopulationResult;
  error?: string;
}> {
  const queue = getPopulationQueue();
  const job = await queue.getJob(jobId);

  if (!job) return { status: 'waiting' };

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
// JOB PROCESSOR
// ============================================================================

async function processJob(job: Job<PopulationJobData>): Promise<PopulationResult> {
  const { userId, objectTypeId, datasetIds, extractionId } = job.data;

  workerLogger.info({ jobId: job.id, objectTypeId, datasets: datasetIds.length },
    '🏭 [ObjectPopulation] Starting population');

  // ── Update extraction record ──
  await workerDb.query(
    `UPDATE object_extractions SET status = 'running' WHERE id = $1`,
    [extractionId],
  );

  const errors: string[] = [];

  try {
    // ── Phase 1: Load object type schema ──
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
    await job.updateProgress({ phase: 'dedup', message: 'Loading existing objects for deduplication...' });
    const existing = await loadExistingObjects(objectTypeId, userId);

    workerLogger.info({ existing: existing.length },
      '📦 [ObjectPopulation] Existing objects loaded for dedup');

    // ── Phase 4: Call AI ──
    await job.updateProgress({ phase: 'analyzing', message: `AI is extracting ${schema.name} instances...` });

    const systemPrompt = buildSystemPrompt(schema, existing);
    const userPrompt = buildUserPrompt(schema, contents);

    workerLogger.info({ promptLen: userPrompt.length },
      '🧠 [ObjectPopulation] Calling Claude');

    const anthropic = new Anthropic();
    const response = await anthropic.messages.create({
      model: CONFIG.AI_MODEL,
      max_tokens: CONFIG.MAX_AI_TOKENS,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const textBlock = response.content.find(b => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') throw new Error('AI returned no text response');

    const aiResult = parseAIResponse(textBlock.text);

    workerLogger.info({
      proposed: aiResult.objects.length,
      links: aiResult.links.length,
    }, '✅ [ObjectPopulation] AI extraction complete');

    // ── Phase 5: Dedup + Save objects ──
    await job.updateProgress({
      phase: 'saving',
      message: `Saving ${aiResult.objects.length} objects...`,
    });

    const savedObjects = await saveObjects(
      aiResult.objects,
      objectTypeId,
      userId,
      datasetIds,
      existing,
      errors,
    );

    // ── Phase 6: Resolve + Save links ──
    let linksCreated = 0;
    if (aiResult.links.length > 0) {
      await job.updateProgress({
        phase: 'linking',
        message: `Resolving ${aiResult.links.length} relationships...`,
      });

      linksCreated = await saveLinks(
        aiResult.links,
        schema.linkTypes,
        objectTypeId,
        userId,
        errors,
      );
    }

    // ── Finalize extraction record ──
    const newCount = savedObjects.filter(o => o.isNew).length;
    const mergedCount = savedObjects.filter(o => !o.isNew).length;

    await workerDb.query(
      `UPDATE object_extractions
       SET status = 'completed', objects_found = $1, objects_new = $2,
           objects_merged = $3, links_created = $4, completed_at = now()
       WHERE id = $5`,
      [aiResult.objects.length, newCount, mergedCount, linksCreated, extractionId],
    );

    const result: PopulationResult = {
      objectsCreated: newCount,
      objectsMerged: mergedCount,
      linksCreated,
      objects: savedObjects,
      errors,
    };

    await job.updateProgress({
      phase: 'complete',
      message: `Done: ${newCount} new, ${mergedCount} merged, ${linksCreated} links`,
    });

    workerLogger.info({
      jobId: job.id,
      created: newCount,
      merged: mergedCount,
      links: linksCreated,
    }, '🏁 [ObjectPopulation] Job complete');

    return result;

  } catch (err: any) {
    await workerDb.query(
      `UPDATE object_extractions SET status = 'failed', error = $1, completed_at = now() WHERE id = $2`,
      [err.message, extractionId],
    );
    throw err;
  }
}

// ============================================================================
// PHASE 1: LOAD OBJECT TYPE SCHEMA
// ============================================================================

async function loadObjectTypeSchema(objectTypeId: string, userId: string): Promise<ObjectTypeSchema> {
  // Load object type
  const { rows: typeRows } = await workerDb.query(
    `SELECT id, name, plural_name, description
     FROM object_types WHERE id = $1 AND user_id = $2`,
    [objectTypeId, userId],
  );

  if (typeRows.length === 0) throw new Error(`Object type ${objectTypeId} not found`);

  const ot = typeRows[0];

  // Load properties
  const { rows: propRows } = await workerDb.query(
    `SELECT id, column_name, display_name, data_type, role
     FROM object_type_properties WHERE object_type_id = $1
     ORDER BY sort_order ASC NULLS LAST, created_at ASC`,
    [objectTypeId],
  );

  // Load link types (where this type is source OR target)
  const { rows: linkRows } = await workerDb.query(
    `SELECT lt.id, lt.name, lt.display_name, lt.cardinality,
            lt.source_type_id, lt.target_type_id,
            src.name as source_type_name,
            tgt.name as target_type_name
     FROM link_types lt
     JOIN object_types src ON lt.source_type_id = src.id
     JOIN object_types tgt ON lt.target_type_id = tgt.id
     WHERE (lt.source_type_id = $1 OR lt.target_type_id = $1)
       AND lt.user_id = $2`,
    [objectTypeId, userId],
  );

  return {
    id: ot.id,
    name: ot.name,
    pluralName: ot.plural_name || ot.name + 's',
    description: ot.description || '',
    properties: propRows.map(p => ({
      id: p.id,
      columnName: p.column_name,
      displayName: p.display_name,
      dataType: p.data_type,
      role: p.role,
    })),
    linkTypes: linkRows.map(l => ({
      id: l.id,
      name: l.name,
      displayName: l.display_name,
      sourceTypeName: l.source_type_name,
      targetTypeName: l.target_type_name,
      sourceTypeId: l.source_type_id,
      targetTypeId: l.target_type_id,
      cardinality: l.cardinality,
    })),
  };
}

// ============================================================================
// PHASE 2: READ DATASET CONTENT (shared logic with entity-extraction)
// ============================================================================

async function readAllDatasets(
  datasetIds: string[],
  userId: string,
  job: Job,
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
      `SELECT id, name, service FROM datasets WHERE id = $1 AND user_id = $2`,
      [datasetId, userId],
    );

    if (dsRows.length === 0) {
      workerLogger.warn({ datasetId }, '[ObjectPopulation] Dataset not found');
      return null;
    }

    const ds = dsRows[0];

    // Latest transaction
    const { rows: txRows } = await workerDb.query(
      `SELECT id FROM dataset_transactions WHERE dataset_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [datasetId],
    );
    const txId = txRows[0]?.id;

    // Read rows
    const rowQuery = `
      SELECT data FROM dataset_rows
      WHERE dataset_id = $1 ${txId ? 'AND transaction_id = $2' : ''}
      LIMIT $${txId ? 3 : 2}
    `;
    const rowParams = txId
      ? [datasetId, txId, CONFIG.MAX_ROWS_PER_DATASET]
      : [datasetId, CONFIG.MAX_ROWS_PER_DATASET];

    const { rows: dataRows } = await workerDb.query(rowQuery, rowParams);

    const { rows: countRows } = await workerDb.query(
      'SELECT COUNT(*) as cnt FROM dataset_rows WHERE dataset_id = $1', [datasetId],
    );
    const rowCount = parseInt(countRows[0]?.cnt || '0', 10);

    if (dataRows.length === 0) return null;

    const allRowData = dataRows.map((r: any) => r.data || {});

    // Detect text-heavy
    const textFieldNames = CONFIG.TEXT_FIELDS;
    let totalLen = 0, textFieldCount = 0;

    for (const data of allRowData) {
      for (const [key, value] of Object.entries(data)) {
        if (textFieldNames.some(tf => key.toLowerCase().includes(tf)) && typeof value === 'string') {
          totalLen += (value as string).length;
          textFieldCount++;
        }
      }
    }

    const hasTextFields = textFieldCount > 0;
    const avgTextLength = textFieldCount > 0 ? totalLen / textFieldCount : 0;
    const isTextHeavy = hasTextFields && avgTextLength > 200;

    // Extract content
    const textContent: string[] = [];
    const structuredSamples: Record<string, any>[] = [];

    if (isTextHeavy) {
      let totalChars = 0;
      for (const data of allRowData) {
        if (totalChars >= CONFIG.MAX_CONTENT_CHARS) break;
        const parts: string[] = [];

        for (const field of CONFIG.IDENTITY_FIELDS) {
          const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
          if (key && data[key]) parts.push(`[${key}]: ${String(data[key])}`);
        }
        for (const field of textFieldNames) {
          const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
          if (key && data[key] && typeof data[key] === 'string') {
            parts.push(`[${key}]: ${String(data[key]).substring(0, 4_000)}`);
          }
        }
        for (const [key, value] of Object.entries(data)) {
          if (
            !textFieldNames.some(tf => key.toLowerCase().includes(tf)) &&
            !CONFIG.IDENTITY_FIELDS.some(f => key.toLowerCase().includes(f)) &&
            value != null && typeof value === 'string' && (value as string).length < 200
          ) {
            parts.push(`[${key}]: ${value}`);
          }
        }

        if (parts.length > 0) {
          const record = `--- Record ---\n${parts.join('\n')}`;
          textContent.push(record);
          totalChars += record.length;
        }
      }
    }

    structuredSamples.push(...allRowData.slice(0, 10));

    workerLogger.info({
      dataset: ds.name,
      rows: rowCount,
      isTextHeavy,
      textChunks: textContent.length,
    }, `📖 [ObjectPopulation] Read "${ds.name}"`);

    return { datasetId, datasetName: ds.name, rowCount, textContent, structuredSamples, isTextHeavy };

  } catch (err: any) {
    workerLogger.error({ error: err.message, datasetId }, '[ObjectPopulation] Failed to read dataset');
    return null;
  }
}

// ============================================================================
// PHASE 3: LOAD EXISTING OBJECTS FOR DEDUP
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
    id: r.id,
    name: r.name,
    primaryKey: r.primary_key,
    properties: r.properties || {},
  }));
}

// ============================================================================
// PHASE 4: BUILD AI PROMPTS
// ============================================================================

function buildSystemPrompt(schema: ObjectTypeSchema, existing: ExistingObject[]): string {
  const propertyLines = schema.properties
    .filter(p => p.role !== 'primary') // skip the ID property
    .map(p => `  - ${p.columnName} (${p.dataType})${p.role === 'title' ? ' ← display name' : ''}: ${p.displayName}`)
    .join('\n');

  const linkLines = schema.linkTypes.map(l => {
    const direction = l.sourceTypeName === schema.name ? 'outgoing' : 'incoming';
    const relatedType = direction === 'outgoing' ? l.targetTypeName : l.sourceTypeName;
    return `  - ${l.displayName} → ${relatedType} (${l.cardinality})`;
  }).join('\n');

  const existingLines = existing.length > 0
    ? existing.map(o => `  - "${o.name}" (key: ${o.primaryKey})`).join('\n')
    : '  (none — this is the first extraction)';

  return `You extract instances of the object type "${schema.name}" from documents and data.

"${schema.name}": ${schema.description || schema.pluralName}

Property schema — fill these fields for every instance you find:
${propertyLines}

${schema.linkTypes.length > 0 ? `Relationships this type participates in:\n${linkLines}` : 'No relationships defined.'}

Already extracted (do not duplicate — if you find new info about these, set merge=true):
${existingLines}

Output ONLY valid JSON:
{
  "objects": [
    {
      "name": "<entity name as it appears in the text>",
      "properties": { "<columnName>": "<value from text>", ... },
      "merge": false,
      "confidence": 0.95,
      "sourceExcerpt": "<brief quote showing where you found this entity>"
    }
  ],
  "links": [
    {
      "sourceName": "<name of this ${schema.name} instance>",
      "targetName": "<name of the related entity>",
      "targetType": "<related object type name>",
      "linkTypeName": "<link type name>",
      "confidence": 0.9
    }
  ]
}

Guidelines:
- "name" is the display name of the instance (a real person, place, org, etc.)
- Fill every property you can find evidence for in the text. Leave unknown properties out.
- Set merge=true if this entity matches one in the existing list but you found new info.
- For links: sourceName must be a ${schema.name} you extracted. targetName is the related entity by name.
- confidence: 0.0-1.0 based on how clearly the text supports this extraction.`;
}

function buildUserPrompt(schema: ObjectTypeSchema, contents: DatasetContent[]): string {
  const parts: string[] = [];

  parts.push(`Extract every "${schema.name}" instance from the content below.\n`);

  let totalChars = 0;

  for (const ds of contents) {
    parts.push(`${'─'.repeat(50)}`);
    parts.push(`Source: "${ds.datasetName}" — ${ds.rowCount} rows`);
    parts.push(`${'─'.repeat(50)}`);

    if (ds.isTextHeavy && ds.textContent.length > 0) {
      for (const text of ds.textContent) {
        if (totalChars + text.length > CONFIG.MAX_CONTENT_CHARS) {
          parts.push('\n[... truncated ...]');
          break;
        }
        parts.push(text);
        totalChars += text.length;
      }
    } else if (ds.structuredSamples.length > 0) {
      parts.push('Sample rows:');
      for (const row of ds.structuredSamples.slice(0, 10)) {
        parts.push(`  ${JSON.stringify(row)}`);
        totalChars += JSON.stringify(row).length;
      }
    }

    parts.push('');
  }

  parts.push('Extract all instances now. Return JSON.');
  return parts.join('\n');
}

// ============================================================================
// PHASE 4b: PARSE AI RESPONSE
// ============================================================================

function parseAIResponse(text: string): { objects: ProposedObject[]; links: ProposedLink[] } {
  let clean = text.trim();
  if (clean.startsWith('```')) {
    clean = clean.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
  }

  try {
    const parsed = JSON.parse(clean);
    return {
      objects: (parsed.objects || []).map((o: any) => ({
        name: o.name || '',
        properties: o.properties || {},
        merge: o.merge === true,
        confidence: typeof o.confidence === 'number' ? o.confidence : 0.8,
        sourceExcerpt: o.sourceExcerpt || '',
      })),
      links: (parsed.links || []).map((l: any) => ({
        sourceName: l.sourceName || '',
        targetName: l.targetName || '',
        targetType: l.targetType || '',
        linkTypeName: l.linkTypeName || '',
        confidence: typeof l.confidence === 'number' ? l.confidence : 0.8,
      })),
    };
  } catch (e: any) {
    workerLogger.error({ error: e.message, raw: clean.slice(0, 500) },
      '[ObjectPopulation] Failed to parse AI response');

    // Fallback: try to extract JSON
    const jsonMatch = clean.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try {
        const fb = JSON.parse(jsonMatch[0]);
        return { objects: fb.objects || [], links: fb.links || [] };
      } catch {}
    }

    throw new Error(`Failed to parse AI response: ${e.message}`);
  }
}

// ============================================================================
// PHASE 5: DEDUP + SAVE OBJECTS
// ============================================================================

async function saveObjects(
  proposed: ProposedObject[],
  objectTypeId: string,
  userId: string,
  datasetIds: string[],
  existing: ExistingObject[],
  errors: string[],
): Promise<Array<{ id: string; name: string; isNew: boolean }>> {
  const results: Array<{ id: string; name: string; isNew: boolean }> = [];

  // Build lookup by primary key
  const existingByKey = new Map(existing.map(o => [o.primaryKey, o]));

  for (const obj of proposed) {
    if (!obj.name || !obj.name.trim()) continue;

    const primaryKey = generatePrimaryKey(obj.name);
    if (!primaryKey) continue;

    try {
      const match = existingByKey.get(primaryKey);

      if (match) {
        // ── MERGE: existing object found ──
        const merged = mergeProperties(match.properties, obj.properties);

        await workerDb.query(
          `UPDATE objects
           SET properties = $1,
               source_dataset_ids = array_cat(source_dataset_ids, $2::text[]),
               confidence = GREATEST(confidence, $3),
               updated_at = now()
           WHERE id = $4`,
          [
            JSON.stringify(merged),
            datasetIds,
            obj.confidence,
            match.id,
          ],
        );

        results.push({ id: match.id, name: obj.name, isNew: false });

      } else {
        // ── INSERT: new object ──
        const { rows } = await workerDb.query(
          `INSERT INTO objects (object_type_id, user_id, name, primary_key, properties, source_dataset_ids, confidence, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'ai')
           ON CONFLICT (object_type_id, user_id, primary_key) DO UPDATE
             SET properties = EXCLUDED.properties,
                 source_dataset_ids = array_cat(objects.source_dataset_ids, EXCLUDED.source_dataset_ids),
                 confidence = GREATEST(objects.confidence, EXCLUDED.confidence),
                 updated_at = now()
           RETURNING id, (xmax = 0) as is_new`,
          [
            objectTypeId,
            userId,
            obj.name.trim(),
            primaryKey,
            JSON.stringify(obj.properties),
            datasetIds,
            obj.confidence,
          ],
        );

        if (rows.length > 0) {
          const isNew = rows[0].is_new;
          results.push({ id: rows[0].id, name: obj.name, isNew });
          // Update local lookup for subsequent objects
          existingByKey.set(primaryKey, {
            id: rows[0].id,
            name: obj.name,
            primaryKey,
            properties: obj.properties,
          });
        }
      }
    } catch (err: any) {
      workerLogger.error({ error: err.message, name: obj.name }, '[ObjectPopulation] Failed to save object');
      errors.push(`Failed to save "${obj.name}": ${err.message}`);
    }
  }

  return results;
}

// ============================================================================
// PHASE 6: RESOLVE + SAVE LINKS
// ============================================================================

async function saveLinks(
  proposed: ProposedLink[],
  linkTypes: LinkTypeDef[],
  objectTypeId: string,
  userId: string,
  errors: string[],
): Promise<number> {
  let created = 0;

  for (const link of proposed) {
    try {
      // Resolve link type
      const lt = linkTypes.find(l =>
        l.name === link.linkTypeName ||
        l.displayName.toLowerCase() === link.linkTypeName.toLowerCase()
      );
      if (!lt) continue;

      // Resolve source object (must be in our object type)
      const sourceKey = generatePrimaryKey(link.sourceName);
      const { rows: srcRows } = await workerDb.query(
        `SELECT id FROM objects
         WHERE object_type_id = $1 AND user_id = $2 AND primary_key = $3 AND status = 'active'`,
        [objectTypeId, userId, sourceKey],
      );
      if (srcRows.length === 0) continue;

      // Resolve target object (in the related object type)
      const targetTypeId = lt.sourceTypeId === objectTypeId ? lt.targetTypeId : lt.sourceTypeId;
      const targetKey = generatePrimaryKey(link.targetName);
      const { rows: tgtRows } = await workerDb.query(
        `SELECT id FROM objects
         WHERE object_type_id = $1 AND user_id = $2 AND primary_key = $3 AND status = 'active'`,
        [targetTypeId, userId, targetKey],
      );

      if (tgtRows.length === 0) {
        // Target doesn't exist yet — skip link (target type may not be populated yet)
        continue;
      }

      // Determine direction
      const sourceObjId = lt.sourceTypeId === objectTypeId ? srcRows[0].id : tgtRows[0].id;
      const targetObjId = lt.sourceTypeId === objectTypeId ? tgtRows[0].id : srcRows[0].id;

      // Insert link (ignore duplicates)
      const { rowCount } = await workerDb.query(
        `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
         VALUES ($1, $2, $3, $4, $5, 'ai')
         ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
        [lt.id, sourceObjId, targetObjId, userId, link.confidence],
      );

      if (rowCount && rowCount > 0) created++;

    } catch (err: any) {
      workerLogger.error({ error: err.message, link }, '[ObjectPopulation] Failed to save link');
      errors.push(`Failed to link "${link.sourceName}" → "${link.targetName}": ${err.message}`);
    }
  }

  return created;
}

// ============================================================================
// WORKER FACTORY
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

  workerLogger.info('🏭 [ObjectPopulation] Worker v1.0 started');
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