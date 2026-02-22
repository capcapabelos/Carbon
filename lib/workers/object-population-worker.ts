// lib/workers/object-population-worker.ts
/**
 * Object Population Worker v3
 *
 * PURPOSE:
 * Given an object type and datasets, extracts instances using AI.
 * Also supports 'enrich-properties' job type to clean up raw CSV/dataset
 * properties on manually-created objects.
 *
 * V3 CHANGES (over v2.1):
 *   - New job type: 'enrich-properties'
 *     → Takes objectIds with raw dataset properties
 *     → Calls Claude to normalize: clean names, infer types, format values
 *     → Updates objects with cleaned properties
 *   - enqueueEnrichment() helper for the objects route to call after bulk create
 *   - processJob dispatcher routes to populate or enrich based on jobType
 *   - All v2.1 features preserved (pending links, cross-type, geo inference)
 *
 * V2.1 CHANGES (over v2.0):
 *   - Phase 6: Pending links now carry target_properties, target_links,
 *     and target_confidence from the AI extraction
 *   - Cross-references proposed objects ↔ proposed links to enrich pending data
 *   - Same-type links, auto-resolution, and all v2.0 features preserved
 *
 * V2.0 CHANGES:
 *   - Phase 3b: Loads ALL other object types + sample objects for cross-type context
 *   - Phase 6: Creates pending_links for targets that don't exist yet
 *   - Phase 7: Auto-resolves incoming pending_links targeting the current type
 *   - Same-type links supported (e.g. Researcher → collaborates_with → Researcher)
 *   - AI micro-resolution for fuzzy type/object name matching
 *
 * ARCHITECTURE:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ Frontend (ObjectTypeView → ExtractObjectsWizard)               │
 * │   POST /api/model/objects/extract → enqueue → returns jobId    │
 * │   Poll GET /api/model/objects/extract?jobId=xxx for status     │
 * │                                                                │
 * │ Object Population Worker (this file)                           │
 * │   1. Load object type schema (properties, link types)          │
 * │   2. Read content from datasets                                │
 * │   3. Load existing objects for dedup context                   │
 * │   3b. Load cross-type context (other types + sample objects)   │
 * │   4. Call Claude: "extract instances of {type}"                │
 * │   5. Generate primary keys, dedup, merge properties            │
 * │   6. Save links: real links + pending links (enriched)         │
 * │   7. Auto-resolve incoming pending links for this type         │
 * │   8. Return summary for frontend                               │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * TABLES USED:
 * - object_types, object_type_properties, link_types (read: schema)
 * - datasets, dataset_transactions, dataset_rows (read: content)
 * - objects, object_links (read+write: instances + relationships)
 * - object_pending_links (write: deferred cross-type links with properties)
 * - object_extractions (write: job tracking)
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
  MAX_AI_TOKENS: 32_000,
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
  CONCURRENCY: 2,
  COMPLETED_AGE: 3600 * 2,
  COMPLETED_COUNT: 200,
  FAILED_AGE: 86400,
  FAILED_COUNT: 500,
  MAX_EXISTING_CONTEXT: 200,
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

/**
 * Enqueue a lightweight enrichment job to clean up raw properties
 * on manually-created objects. Call this after bulk creation.
 */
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
// JOB DISPATCHER (v3: routes to populate or enrich)
// ============================================================================

async function processJob(job: Job<AnyJobData>): Promise<PopulationResult | EnrichResult> {
  const data = job.data;
  if (data.jobType === 'enrich-properties') {
    return processEnrichJob(job as Job<EnrichJobData>);
  }
  return processPopulateJob(job as Job<PopulationJobData>);
}

// ============================================================================
// ENRICH JOB PROCESSOR (NEW in v3)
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

    // Load objects to enrich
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
      workerLogger.warn('[ObjectPopulation] No objects found to enrich');
      return { enriched: 0, errors: ['No objects found'] };
    }

    await job.updateProgress({ phase: 'analyzing', message: `Cleaning properties for ${allObjects.length} objects...` });

    const propertySchema = schema.properties
      .filter(p => p.role !== 'primary')
      .map(p => `  - "${p.columnName}" (${p.dataType}): ${p.displayName}`)
      .join('\n');

    const objectsForAI = allObjects.map(obj => ({ id: obj.id, name: obj.name, raw_properties: obj.properties }));

    const systemPrompt = `You clean up and normalize properties on objects.

The object type is "${schema.name}".

The defined property schema is:
${propertySchema || '  (no properties defined yet)'}

For each object, you receive raw properties from a CSV/dataset. Your job:

1. Clean property NAMES: snake_case/camelCase → readable display names
   (e.g. "precio_unitario" → "Precio Unitario", "created_at" → "Created At")

2. Clean VALUES: normalize formatting (dates, numbers, currencies, booleans)

3. Infer correct data types and format accordingly

4. Remove empty/null/meaningless properties (empty strings, "N/A", "null", "undefined", "none")

5. If a raw property matches a schema property by column_name, keep column_name as key

6. FLATTEN NESTED JSON: If a value is a JSON array of objects like [{"name":"X","role":"Y"},...],
   convert it into a human-readable string. Examples:
   - [{"rol":"Doctor","nombre":"Dr. García"}] → "Dr. García (Doctor)"
   - [{"name":"Tool A"},{"name":"Tool B"}] → "Tool A, Tool B"
   - A single-item array [{"key":"val"}] → just the readable value
   DO NOT preserve raw JSON brackets/braces in output values. ALL values must be
   human-readable strings, numbers, booleans, or dates — never raw JSON.

7. DETECT COORDINATES: If properties contain lat/lon, latitude/longitude, coordenadas,
   or similar geo fields, merge them into a single "Coordinates" property as "lat, lon"
   and also add "_geo" key: { "lat": number, "lon": number } for map rendering.

8. Add a "_display" map with clean display names for UI rendering

Output JSON array: [{ "id": "<object_id>", "properties": { ... cleaned ... } }]

CRITICAL RULES:
- ALL property values must be plain human-readable text. No JSON arrays, no objects, no brackets.
- Preserve the MEANING of all data, but transform the FORMAT to be display-ready.
- Return ONLY valid JSON, no explanation.`;


    const userPrompt = `Clean these ${allObjects.length} objects:\n\n${JSON.stringify(objectsForAI, null, 2)}`;

    const anthropic = new Anthropic();
    const response = await anthropic.messages.create({
      model: CONFIG.ENRICH_MODEL,
      max_tokens: CONFIG.ENRICH_MAX_TOKENS,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const textBlock = response.content.find(b => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') throw new Error('AI returned no text response');

    let text = textBlock.text.trim();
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
        // Extract _geo if AI detected coordinates
        const geo = cleaned.properties._geo;
        const props = { ...cleaned.properties };
        delete props._geo; // Don't store _geo in properties column

        if (geo && typeof geo.lat === 'number' && typeof geo.lon === 'number') {
          // Save properties + update metadata with coordinates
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
    workerLogger.info({ enriched, total: allObjects.length }, '✨ [ObjectPopulation] Enrichment complete');
    return { enriched, errors };
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '❌ [ObjectPopulation] Enrich job failed');
    throw err;
  }
}

// ============================================================================
// POPULATE JOB PROCESSOR (original flow from v2.1)
// ============================================================================

async function processPopulateJob(job: Job<PopulationJobData>): Promise<PopulationResult> {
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

    // ── Phase 3b: Load cross-type context ──
    const crossTypes = await loadCrossTypeContext(objectTypeId, userId);

    workerLogger.info({ crossTypes: crossTypes.length },
      '🔗 [ObjectPopulation] Cross-type context loaded');

    // ── Phase 4: Call AI ──
    await job.updateProgress({ phase: 'analyzing', message: `AI is extracting ${schema.name} instances...` });

    const systemPrompt = buildSystemPrompt(schema, existing, crossTypes);
    const userPrompt = buildUserPrompt(schema, contents);

    workerLogger.info({ promptLen: userPrompt.length, systemLen: systemPrompt.length },
      '🧠 [ObjectPopulation] Calling Claude');

    const anthropic = new Anthropic();

    // Use streaming to avoid SDK timeout with high max_tokens
    const stream = anthropic.messages.stream({
      model: CONFIG.AI_MODEL,
      max_tokens: CONFIG.MAX_AI_TOKENS,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const response = await stream.finalMessage();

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

    // ── Phase 6: Save links (real + pending, enriched) ──
    let linksCreated = 0;
    let pendingLinksCreated = 0;

    if (aiResult.links.length > 0) {
      await job.updateProgress({
        phase: 'linking',
        message: `Resolving ${aiResult.links.length} relationships...`,
      });

      const linkResult = await saveLinksWithPending(
        aiResult.links,
        aiResult.objects, // ← v2.1: pass proposed objects for enrichment
        schema,
        crossTypes,
        objectTypeId,
        userId,
        extractionId,
        datasetIds,
        errors,
      );

      linksCreated = linkResult.created;
      pendingLinksCreated = linkResult.pending;
    }

    // ── Phase 7: Auto-resolve incoming pending links ──
    let pendingLinksResolved = 0;
    if (savedObjects.length > 0) {
      await job.updateProgress({
        phase: 'linking',
        message: 'Resolving pending relationships from other types...',
      });

      pendingLinksResolved = await resolveIncomingPendingLinks(
        schema.name,
        objectTypeId,
        userId,
        savedObjects,
        errors,
      );

      if (pendingLinksResolved > 0) {
        workerLogger.info({ resolved: pendingLinksResolved },
          '🔗 [ObjectPopulation] Pending links resolved');
      }
    }

    // ── Finalize extraction record ──
    const newCount = savedObjects.filter(o => o.isNew).length;
    const mergedCount = savedObjects.filter(o => !o.isNew).length;

    // ── Phase 5b: Save new objects to project_files ──
    if (newCount > 0) {
      try {
        let parentFileId: string | null = null;
        let targetProjectId: string | null = null;

        // Check if saveLocation was passed via job data
        if (job.data.saveLocation?.projectId) {
          targetProjectId = job.data.saveLocation.projectId;

          // Find the output folder created by the wizard
          const folderName = job.data.saveLocation.folderName || `${schema.name} Objects`;
          const { rows: folderRows } = await workerDb.query(
            `SELECT id FROM project_files
             WHERE user_id = $1
               AND project_id = $2
               AND type = 'folder'
               AND name = $3
             ORDER BY created_at DESC LIMIT 1`,
            [userId, targetProjectId, folderName],
          );

          if (folderRows.length > 0) {
            parentFileId = folderRows[0].id;
          } else {
            // Folder doesn't exist yet — create it
            const { rows: newFolder } = await workerDb.query(
              `INSERT INTO project_files (project_id, user_id, parent_id, name, type, url, source_id, metadata)
               VALUES ($1, $2, $3, $4, 'folder', '', '', $5::jsonb)
               RETURNING id`,
              [
                targetProjectId,
                userId,
                job.data.saveLocation.folderId || null,
                folderName,
                JSON.stringify({ autoCreated: true, objectTypeId, extractionId }),
              ],
            );
            if (newFolder.length > 0) parentFileId = newFolder[0].id;
          }
        }

        // Fallback: use object_type's project_file as parent
        if (!targetProjectId) {
          const { rows: otFileRows } = await workerDb.query(
            `SELECT id, project_id FROM project_files
             WHERE user_id = $1
               AND type = 'object_type'
               AND (metadata->>'objectTypeId')::text = $2
             LIMIT 1`,
            [userId, objectTypeId],
          );
          if (otFileRows.length > 0) {
            parentFileId = otFileRows[0].id;
            targetProjectId = otFileRows[0].project_id;
          }
        }

        if (targetProjectId) {
          const newObjects = savedObjects.filter(o => o.isNew);

          for (let i = 0; i < newObjects.length; i += 50) {
            const chunk = newObjects.slice(i, i + 50);
            const values: any[] = [];
            const placeholders = chunk.map((obj, idx) => {
              const base = idx * 7;
              values.push(
                targetProjectId,
                userId,
                parentFileId,
                obj.name || 'Unnamed object',
                'object',
                obj.id,
                JSON.stringify({
                  objectId: obj.id,
                  objectTypeId,
                  objectTypeName: schema.name,
                  color: schema.color || '#2d72d2',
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

          workerLogger.info(
            { count: newCount, parentFileId, projectId: targetProjectId },
            '📁 [ObjectPopulation] Objects saved to project_files',
          );
        } else {
          workerLogger.warn(
            '[ObjectPopulation] No project context found — objects created in objects table only',
          );
        }
      } catch (pfErr: any) {
        workerLogger.warn(
          { error: pfErr.message },
          '[ObjectPopulation] Failed to save to project_files (non-fatal)',
        );
      }
    }

    await workerDb.query(
      `UPDATE object_extractions
       SET status = 'completed', objects_found = $1, objects_new = $2,
           objects_merged = $3, links_created = $4, completed_at = now()
       WHERE id = $5`,
      [aiResult.objects.length, newCount, mergedCount, linksCreated + pendingLinksResolved, extractionId],
    );

    const result: PopulationResult = {
      objectsCreated: newCount,
      objectsMerged: mergedCount,
      linksCreated,
      pendingLinksCreated,
      pendingLinksResolved,
      objects: savedObjects,
      errors,
    };

    await job.updateProgress({
      phase: 'complete',
      message: `Done: ${newCount} new, ${mergedCount} merged, ${linksCreated} links, ${pendingLinksCreated} pending`,
    });

    workerLogger.info({
      jobId: job.id,
      created: newCount,
      merged: mergedCount,
      links: linksCreated,
      pending: pendingLinksCreated,
      resolved: pendingLinksResolved,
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
  const { rows: typeRows } = await workerDb.query(
    `SELECT id, name, plural_name, description, color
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
    color: ot.color || '#2d72d2',
    properties: propRows.map((p: any) => ({
      id: p.id,
      columnName: p.column_name,
      displayName: p.display_name,
      dataType: p.data_type,
      role: p.role,
    })),
    linkTypes: linkRows.map((l: any) => ({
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
// PHASE 2: READ DATASET CONTENT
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

    const { rows: txRows } = await workerDb.query(
      `SELECT id FROM dataset_transactions WHERE dataset_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [datasetId],
    );
    const txId = txRows[0]?.id;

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

    const textContent: string[] = [];
    const structuredSamples: Record<string, any>[] = [];

    // Always build textContent for ALL rows — structured or text-heavy
    {
      let totalChars = 0;
      for (const data of allRowData) {
        if (totalChars >= CONFIG.MAX_CONTENT_CHARS) break;
        const parts: string[] = [];

        for (const field of CONFIG.IDENTITY_FIELDS) {
          const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
          if (key && data[key]) parts.push(`[${key}]: ${String(data[key])}`);
        }

        if (isTextHeavy) {
          for (const field of textFieldNames) {
            const key = Object.keys(data).find(k => k.toLowerCase().includes(field));
            if (key && data[key] && typeof data[key] === 'string') {
              parts.push(`[${key}]: ${String(data[key]).substring(0, 4_000)}`);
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
// PHASE 3b: LOAD CROSS-TYPE CONTEXT (NEW in v2)
// ============================================================================

async function loadCrossTypeContext(currentTypeId: string, userId: string): Promise<CrossTypeInfo[]> {
  try {
    const { rows: typeRows } = await workerDb.query(
      `SELECT ot.id, ot.name,
              (SELECT COUNT(*) FROM objects o WHERE o.object_type_id = ot.id AND o.user_id = $2 AND o.status = 'active') as obj_count
       FROM object_types ot
       WHERE ot.user_id = $2 AND ot.status = 'active' AND ot.id != $1
       ORDER BY ot.name ASC
       LIMIT $3`,
      [currentTypeId, userId, CONFIG.MAX_CROSS_TYPES],
    );

    const crossTypes: CrossTypeInfo[] = [];

    for (const ot of typeRows) {
      const count = parseInt(ot.obj_count || '0', 10);

      let sampleNames: string[] = [];
      if (count > 0) {
        const { rows: sampleRows } = await workerDb.query(
          `SELECT name FROM objects
           WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'
           ORDER BY name ASC
           LIMIT $3`,
          [ot.id, userId, CONFIG.MAX_CROSS_TYPE_SAMPLES],
        );
        sampleNames = sampleRows.map((r: any) => r.name);
      }

      crossTypes.push({
        id: ot.id,
        name: ot.name,
        objectCount: count,
        sampleNames,
      });
    }

    return crossTypes;
  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[ObjectPopulation] Failed to load cross-type context');
    return [];
  }
}

// ============================================================================
// PHASE 4: BUILD AI PROMPTS
// ============================================================================

function buildSystemPrompt(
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
    ? existing.map(o => `  - "${o.name}" (key: ${o.primaryKey})`).join('\n')
    : '  (none — this is the first extraction)';

  // Cross-type context section
  let crossTypeSection = '';
  if (crossTypes.length > 0) {
    const crossLines = crossTypes.map(ct => {
      const samples = ct.sampleNames.length > 0
        ? `: ${ct.sampleNames.join(', ')}${ct.objectCount > ct.sampleNames.length ? '...' : ''}`
        : ' (no objects extracted yet)';
      return `  - ${ct.name} (${ct.objectCount} objects)${samples}`;
    }).join('\n');

    crossTypeSection = `

## Cross-type relationships

Other object types in this workspace (detect relationships to these):
${crossLines}

When you find a relationship between a ${schema.name} you're extracting and an entity
from another type, include it in the "links" array. This works even if:
- The target object exists in the samples above → we'll create a real link
- The target object is NOT in the samples → we'll create a pending link
- The target type doesn't exist yet → we'll still record it for later resolution
Always include the targetType name and targetName. Set "relationship" to a descriptive
snake_case verb (e.g. "works_at", "located_in", "collaborates_with", "member_of").
Same-type links are also allowed (e.g. ${schema.name} → ${schema.name}).`;
  }

  return `You extract instances of the object type "${schema.name}" from documents and data.

"${schema.name}": ${schema.description || schema.pluralName}

Property schema — fill these fields for every instance you find:
${propertyLines}

If geo_latitude and geo_longitude are in the schema above, populate them with the best
coordinates you can infer from context (city-level estimates are fine). Use your knowledge
of real-world geography — for people use their known city/institution, for places use
actual coordinates, for organizations use HQ location, for tracked assets use base location.

${schema.linkTypes.length > 0 ? `Defined relationships this type participates in:\n${linkLines}` : 'No formal relationships defined yet.'}

Already extracted (do not duplicate — if you find new info about these, set merge=true):
${existingLines}
${crossTypeSection}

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
      "linkTypeName": "<link type name if it matches a defined relationship, otherwise empty>",
      "relationship": "<descriptive snake_case verb: works_at, located_in, etc.>",
      "confidence": 0.9,
      "sourceContext": "<brief quote from text showing this relationship>"
    }
  ]
}

Guidelines:
- "name" is the display name of the instance (a real person, place, org, etc.)
- Fill every property you can find evidence for in the text. Leave unknown properties out.
- Set merge=true if this entity matches one in the existing list but you found new info.
- For links: sourceName must be a ${schema.name} you extracted. targetName is the related entity by name.
- targetType is the object type of the target entity (e.g. "Researcher", "Organization", "Location").
- relationship is a descriptive verb for the link (e.g. "works_at", "collaborates_with").
- linkTypeName should match a defined relationship name if one fits, otherwise leave it empty.
- confidence: 0.0-1.0 based on how clearly the text supports this extraction.
- Include ALL relationships you find, even if the target type is not listed above.`;
}

function buildUserPrompt(schema: ObjectTypeSchema, contents: DatasetContent[]): string {
  const parts: string[] = [];

  parts.push(`Extract every "${schema.name}" instance from the content below.\n`);

  let totalChars = 0;

  for (const ds of contents) {
    parts.push(`${'─'.repeat(50)}`);
    parts.push(`Source: "${ds.datasetName}" — ${ds.rowCount} rows`);
    parts.push(`${'─'.repeat(50)}`);

    if (ds.textContent.length > 0) {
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
        relationship: l.relationship || l.linkTypeName || '',
        confidence: typeof l.confidence === 'number' ? l.confidence : 0.8,
        sourceContext: l.sourceContext || l.sourceExcerpt || '',
      })),
    };
  } catch (e: any) {
    workerLogger.error({ error: e.message, raw: clean.slice(0, 500) },
      '[ObjectPopulation] Failed to parse AI response');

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
// PHASE 6: SAVE LINKS — REAL + PENDING (v2.1: enriched pending links)
// ============================================================================

/**
 * Build a lookup map from proposed objects: lowercased name → ProposedObject
 * Used to find properties for pending link targets.
 */
function buildProposedObjectLookup(proposed: ProposedObject[]): Map<string, ProposedObject> {
  const map = new Map<string, ProposedObject>();
  for (const obj of proposed) {
    if (obj.name) {
      map.set(obj.name.toLowerCase().trim(), obj);
    }
  }
  return map;
}

/**
 * For a given target entity, find all OTHER links in the proposed set
 * that reference it (either as source or target). These become target_links.
 */
function findRelatedLinks(targetName: string, allLinks: ProposedLink[]): Array<{
  targetName: string;
  targetType: string;
  relationship: string;
  confidence: number;
}> {
  const lowerTarget = targetName.toLowerCase().trim();
  const related: Array<{ targetName: string; targetType: string; relationship: string; confidence: number }> = [];

  for (const link of allLinks) {
    // Links where this entity is the source → it links TO something else
    if (link.sourceName.toLowerCase().trim() === lowerTarget) {
      related.push({
        targetName: link.targetName,
        targetType: link.targetType,
        relationship: link.relationship,
        confidence: link.confidence,
      });
    }
    // Links where this entity is the target from another source
    if (link.targetName.toLowerCase().trim() === lowerTarget && link.sourceName.toLowerCase().trim() !== lowerTarget) {
      related.push({
        targetName: link.sourceName,
        targetType: 'source', // reverse direction
        relationship: `inverse_${link.relationship}`,
        confidence: link.confidence,
      });
    }
  }

  return related;
}

async function saveLinksWithPending(
  proposed: ProposedLink[],
  proposedObjects: ProposedObject[], // ← v2.1: for enrichment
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

  // v2.1: Build lookup for enriching pending links with target properties
  const proposedLookup = buildProposedObjectLookup(proposedObjects);

  for (const link of proposed) {
    if (!link.sourceName || !link.targetName) continue;

    try {
      // Resolve source object (must be in our object type)
      const sourceKey = generatePrimaryKey(link.sourceName);
      const { rows: srcRows } = await workerDb.query(
        `SELECT id FROM objects
         WHERE object_type_id = $1 AND user_id = $2 AND primary_key = $3 AND status = 'active'`,
        [objectTypeId, userId, sourceKey],
      );
      if (srcRows.length === 0) continue;

      const sourceObjectId = srcRows[0].id;

      // Try to find the target type
      const targetTypeName = link.targetType || '';
      let targetTypeId: string | null = null;
      let targetObjectId: string | null = null;

      // Check if target type is the same type (same-type link)
      const isSameType = targetTypeName.toLowerCase() === schema.name.toLowerCase();

      if (isSameType) {
        targetTypeId = objectTypeId;
      } else {
        // Look up in cross-types
        const ct = crossTypes.find(c => c.name.toLowerCase() === targetTypeName.toLowerCase());
        if (ct) {
          targetTypeId = ct.id;
        } else {
          // Try DB lookup (case-insensitive)
          const { rows: ttRows } = await workerDb.query(
            `SELECT id FROM object_types WHERE lower(name) = lower($1) AND user_id = $2 AND status = 'active'`,
            [targetTypeName, userId],
          );
          if (ttRows.length > 0) targetTypeId = ttRows[0].id;
        }
      }

      // Try to find target object
      if (targetTypeId) {
        const targetKey = generatePrimaryKey(link.targetName);
        const { rows: tgtRows } = await workerDb.query(
          `SELECT id FROM objects
           WHERE object_type_id = $1 AND user_id = $2 AND primary_key = $3 AND status = 'active'`,
          [targetTypeId, userId, targetKey],
        );
        if (tgtRows.length > 0) targetObjectId = tgtRows[0].id;
      }

      // ── Both source and target exist → create real link ──
      if (targetObjectId && targetTypeId) {
        // Find or use link type
        const lt = schema.linkTypes.find(l =>
          (l.name === link.linkTypeName || l.displayName.toLowerCase() === (link.linkTypeName || '').toLowerCase())
          && ((l.sourceTypeId === objectTypeId && l.targetTypeId === targetTypeId) ||
              (l.targetTypeId === objectTypeId && l.sourceTypeId === targetTypeId))
        );

        if (lt) {
          const sObjId = lt.sourceTypeId === objectTypeId ? sourceObjectId : targetObjectId;
          const tObjId = lt.sourceTypeId === objectTypeId ? targetObjectId : sourceObjectId;

          const { rowCount } = await workerDb.query(
            `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
             VALUES ($1, $2, $3, $4, $5, 'ai')
             ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
            [lt.id, sObjId, tObjId, userId, link.confidence],
          );

          if (rowCount && rowCount > 0) created++;
          continue;
        }

        // ── No exact link_type match but both objects exist → try relaxed match or auto-create ──
        const relaxedLt = schema.linkTypes.find(l =>
          (l.sourceTypeId === objectTypeId && l.targetTypeId === targetTypeId) ||
          (l.targetTypeId === objectTypeId && l.sourceTypeId === targetTypeId)
        );

        if (relaxedLt) {
          const sObjId = relaxedLt.sourceTypeId === objectTypeId ? sourceObjectId : targetObjectId;
          const tObjId = relaxedLt.sourceTypeId === objectTypeId ? targetObjectId : sourceObjectId;

          const { rowCount } = await workerDb.query(
            `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
             VALUES ($1, $2, $3, $4, $5, 'ai')
             ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
            [relaxedLt.id, sObjId, tObjId, userId, link.confidence],
          );

          if (rowCount && rowCount > 0) created++;
          continue;
        }

        // No link_type exists between these types at all → auto-create one
        const relationshipName = link.relationship || link.linkTypeName || 'related_to';
        const autoLtName = relationshipName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
        const displayName = `${schema.name} ${relationshipName} ${targetTypeName}`;

        try {
          const { rows: newLtRows } = await workerDb.query(
            `SELECT id FROM link_types
             WHERE user_id = $1 AND lower(name) = lower($2) AND source_type_id = $3 AND target_type_id = $4
             LIMIT 1`,
            [userId, autoLtName, objectTypeId, targetTypeId],
          );

          let autoLinkTypeId: string;
          if (newLtRows.length > 0) {
            autoLinkTypeId = newLtRows[0].id;
          } else {
            const { rows: inserted } = await workerDb.query(
              `INSERT INTO link_types (user_id, name, display_name, source_type_id, target_type_id, cardinality, auto_detected, status)
               VALUES ($1, $2, $3, $4, $5, 'many_to_one', true, 'active')
               RETURNING id`,
              [userId, autoLtName, displayName, objectTypeId, targetTypeId],
            );
            autoLinkTypeId = inserted[0].id;
          }

          const { rowCount } = await workerDb.query(
            `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
             VALUES ($1, $2, $3, $4, $5, 'ai')
             ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
            [autoLinkTypeId, sourceObjectId, targetObjectId, userId, link.confidence],
          );

          if (rowCount && rowCount > 0) created++;
          workerLogger.info({ linkType: autoLtName, from: schema.name, to: targetTypeName },
            '🔗 [ObjectPopulation] Auto-created link type');
          continue;
        } catch (autoLtErr: any) {
          workerLogger.warn({ error: autoLtErr.message },
            '[ObjectPopulation] Failed to auto-create link type, falling to pending');
        }
      }

      // ══════════════════════════════════════════════════════════════
      // ── Target missing → create ENRICHED pending link (v2.1) ──
      // ══════════════════════════════════════════════════════════════

      // v2.1: Look up target entity in proposed objects to get its properties
      const proposedTarget = proposedLookup.get(link.targetName.toLowerCase().trim());
      const targetProperties = proposedTarget?.properties || {};
      const targetConfidence = proposedTarget?.confidence || link.confidence;

      // v2.1: Find other links this target entity participates in
      const targetLinks = findRelatedLinks(link.targetName, proposed);

      await workerDb.query(
        `INSERT INTO object_pending_links (
           source_object_id, source_type_id,
           target_type_name, target_object_name,
           target_type_id, target_object_id,
           relationship, confidence,
           source_context, ai_reasoning,
           user_id, extraction_id, source_dataset_ids,
           target_properties, target_links, target_confidence
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [
          sourceObjectId,
          objectTypeId,
          targetTypeName,
          link.targetName,
          targetTypeId,         // null if type doesn't exist
          targetObjectId,       // null if object doesn't exist
          link.relationship || link.linkTypeName || 'related_to',
          link.confidence,
          link.sourceContext || '',
          `AI detected relationship between ${link.sourceName} (${schema.name}) and ${link.targetName} (${targetTypeName})`,
          userId,
          extractionId,
          datasetIds,
          JSON.stringify(targetProperties),    // ← v2.1: full properties
          JSON.stringify(targetLinks),          // ← v2.1: related links
          targetConfidence,                     // ← v2.1: entity confidence
        ],
      );

      pending++;

      if (Object.keys(targetProperties).length > 0) {
        workerLogger.debug({
          target: link.targetName,
          propsCount: Object.keys(targetProperties).length,
          hasGeo: 'geo_latitude' in targetProperties || 'latitude' in targetProperties,
          linksCount: targetLinks.length,
        }, '📎 [ObjectPopulation] Enriched pending link with target properties');
      }

    } catch (err: any) {
      workerLogger.error({ error: err.message, link: `${link.sourceName}→${link.targetName}` },
        '[ObjectPopulation] Failed to save link');
      errors.push(`Failed to link "${link.sourceName}" → "${link.targetName}": ${err.message}`);
    }
  }

  workerLogger.info({ created, pending },
    '🔗 [ObjectPopulation] Links saved');

  return { created, pending };
}

// ============================================================================
// PHASE 7: AUTO-RESOLVE INCOMING PENDING LINKS (v2)
// ============================================================================

async function resolveIncomingPendingLinks(
  currentTypeName: string,
  currentTypeId: string,
  userId: string,
  savedObjects: Array<{ id: string; name: string; isNew: boolean }>,
  errors: string[],
): Promise<number> {
  let resolved = 0;

  try {
    // Find pending links targeting this type (by name, case-insensitive)
    const { rows: pendingRows } = await workerDb.query(
      `SELECT id, source_object_id, source_type_id, target_object_name, relationship, confidence
       FROM object_pending_links
       WHERE user_id = $1
         AND status = 'pending'
         AND (lower(target_type_name) = lower($2) OR target_type_id = $3)`,
      [userId, currentTypeName, currentTypeId],
    );

    if (pendingRows.length === 0) return 0;

    workerLogger.info({ pending: pendingRows.length, type: currentTypeName },
      '🔍 [ObjectPopulation] Checking pending links for resolution');

    // Build lookup for newly saved objects
    const objectsByKey = new Map<string, { id: string; name: string }>();
    for (const obj of savedObjects) {
      const key = generatePrimaryKey(obj.name);
      if (key) objectsByKey.set(key, obj);
    }

    // Also load ALL active objects of this type for broader matching
    const { rows: allObjects } = await workerDb.query(
      `SELECT id, name, primary_key FROM objects
       WHERE object_type_id = $1 AND user_id = $2 AND status = 'active'`,
      [currentTypeId, userId],
    );
    for (const obj of allObjects) {
      if (!objectsByKey.has(obj.primary_key)) {
        objectsByKey.set(obj.primary_key, { id: obj.id, name: obj.name });
      }
    }

    for (const pl of pendingRows) {
      try {
        // Direct primary key match
        const targetKey = generatePrimaryKey(pl.target_object_name);
        const match = targetKey ? objectsByKey.get(targetKey) : null;

        if (match) {
          // Find or auto-create a link type for this relationship
          let linkTypeId: string | null = null;

          // Check existing link types between source type and current type
          const { rows: existingLts } = await workerDb.query(
            `SELECT id, name FROM link_types
             WHERE user_id = $1
               AND ((source_type_id = $2 AND target_type_id = $3) OR (source_type_id = $3 AND target_type_id = $2))
               AND status = 'active'
             LIMIT 1`,
            [userId, pl.source_type_id || currentTypeId, currentTypeId],
          );

          if (existingLts.length > 0) {
            linkTypeId = existingLts[0].id;
          } else {
            // Auto-create link type
            const relName = (pl.relationship || 'related_to').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
            const sourceTypeId = pl.source_type_id || currentTypeId;

            const { rows: existByName } = await workerDb.query(
              `SELECT id FROM link_types
               WHERE user_id = $1 AND lower(name) = lower($2)
                 AND source_type_id = $3 AND target_type_id = $4
               LIMIT 1`,
              [userId, relName, sourceTypeId, currentTypeId],
            );

            if (existByName.length > 0) {
              linkTypeId = existByName[0].id;
            } else {
              const { rows: newLt } = await workerDb.query(
                `INSERT INTO link_types (user_id, name, display_name, source_type_id, target_type_id, cardinality, auto_detected, status)
                 VALUES ($1, $2, $3, $4, $5, 'many_to_one', true, 'active')
                 RETURNING id`,
                [userId, relName, pl.relationship || 'related_to', sourceTypeId, currentTypeId],
              );
              if (newLt.length > 0) linkTypeId = newLt[0].id;
            }
          }

          // Create the actual object_link if we have a link type
          if (linkTypeId) {
            await workerDb.query(
              `INSERT INTO object_links (link_type_id, source_object_id, target_object_id, user_id, confidence, created_by)
               VALUES ($1, $2, $3, $4, $5, 'auto-resolve')
               ON CONFLICT (link_type_id, source_object_id, target_object_id) DO NOTHING`,
              [linkTypeId, pl.source_object_id, match.id, userId, pl.confidence || 0.8],
            );
          }

          // Mark pending link as resolved
          await workerDb.query(
            `UPDATE object_pending_links
             SET status = 'resolved',
                 target_type_id = $1,
                 target_object_id = $2,
                 resolved_at = now(),
                 resolved_by = 'auto'
             WHERE id = $3`,
            [currentTypeId, match.id, pl.id],
          );

          resolved++;
        }
      } catch (err: any) {
        errors.push(`Failed to resolve pending link ${pl.id}: ${err.message}`);
      }
    }

  } catch (err: any) {
    workerLogger.error({ error: err.message }, '[ObjectPopulation] Failed to resolve pending links');
  }

  return resolved;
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

  workerLogger.info('🏭 [ObjectPopulation] Worker v3 started (populate + enrich)');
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