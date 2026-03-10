// lib/workers/studio/digest-worker.ts
/**
 * Studio Digest Worker v1.0 — Statistical Data Digest Generator
 *
 * BullMQ worker that analyzes selected data sources and produces a compact
 * "digest" (~2-4KB of text) summarizing the data. This digest is what feeds
 * into the Purpose Engine (Capa 2 — LLM call) for generating training
 * purpose suggestions.
 *
 * ARCHITECTURE:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  DataSourceSelector (frontend)                                  │
 * │    → selected sources: datasets[], knowledge[], twin-types[]    │
 * └──────────────────────────┬──────────────────────────────────────┘
 *                            │ POST /api/studio/analyze
 *                            ▼
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  This worker: studio-generate-digest                             │
 * │                                                                 │
 * │  For each source type:                                          │
 * │    DATASETS:   SQL aggregations via workerDb (no row-level read)│
 * │    TWIN TYPES: Already computed stats from Neo4j                │
 * │    KNOWLEDGE:  Folder/snippet metadata from project_files       │
 * │                                                                 │
 * │  Output: DigestResult { digest: string, stats: {...} }          │
 * │  Size: ~2-4KB — fits any LLM context window                    │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * PERFORMANCE:
 *   - Datasets: 1-3 SQL queries per dataset (aggregations, not row scans)
 *     Even with 200K rows, COUNT/AVG/MIN/MAX are index-optimized: ~50-200ms
 *   - Twin types: 1 Neo4j query for all selected types: ~50-100ms
 *   - Knowledge: 1 Supabase query for metadata: ~20-50ms
 *   - Total: 200ms-2s for any realistic selection
 *
 * COST: $0 (no LLM calls — pure SQL/Neo4j aggregations)
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';

// ============================================================================
// TYPES
// ============================================================================

export interface DigestJobData {
  userId: string;
  /** Unique job reference for polling results */
  digestId: string;
  /** Selected data sources from the DataSourceSelector */
  sources: Array<{
    id: string;
    name: string;
    type: string;
    sourceType: 'dataset' | 'knowledge' | 'twin';
    count: number;
    meta?: Record<string, any>;
  }>;
}

export interface DatasetDigest {
  id: string;
  name: string;
  rowCount: number;
  columnCount: number;
  columns: Array<{
    name: string;
    type: string;
    nullPercent: number;
    cardinality: number;
    topValues: Array<{ value: string; count: number }>;
    numericStats?: { min: number; max: number; avg: number; median?: number };
  }>;
  sampleRows: Record<string, any>[];
}

export interface TwinTypeDigest {
  id: string;
  name: string;
  instanceCount: number;
  realLinkCount: number;
  healthScore: number;
  riskCategory: string;
  community: number;
  flowRole: string;
  segments: Array<{ name: string; percentage: number; description?: string }>;
  anomalies: Array<{ type: string; severity: string; field?: string }>;
  linkedTypes: Array<{ name: string; relationship: string; count: number }>;
  properties: Array<{ name: string; type: string; role?: string }>;
}

export interface KnowledgeDigest {
  id: string;
  name: string;
  type: string;
  snippetCount: number;
  /** First ~500 chars of content for context */
  contentPreview?: string;
  topics: string[];
}

export interface DigestResult {
  digestId: string;
  userId: string;
  /** The compact text digest for the LLM (~2-4KB) */
  digest: string;
  /** Structured stats for UI display */
  stats: {
    totalSources: number;
    datasets: DatasetDigest[];
    twinTypes: TwinTypeDigest[];
    knowledge: KnowledgeDigest[];
    totalRows: number;
    totalInstances: number;
    totalSnippets: number;
  };
  generatedAt: string;
  durationMs: number;
}

// ============================================================================
// QUEUE
// ============================================================================

const QUEUE_NAME = 'studio-digest';

let digestQueue: Queue | null = null;

export function getDigestQueue(): Queue {
  if (!digestQueue) {
    digestQueue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
  }
  return digestQueue;
}

/**
 * Enqueue a digest generation job. Returns the digestId for polling.
 */
export async function enqueueDigestJob(data: DigestJobData): Promise<string> {
  const queue = getDigestQueue();
  await queue.add('generate-digest', data, {
    jobId: data.digestId,
    removeOnComplete: { age: 600 }, // Keep results for 10 min
    removeOnFail: { age: 300 },
    attempts: 2,
    backoff: { type: 'fixed', delay: 2000 },
  });
  return data.digestId;
}

// ============================================================================
// DATASET DIGEST — SQL aggregations (no row scans)
// ============================================================================

async function generateDatasetDigest(
  userId: string,
  datasetId: string,
  datasetName: string,
): Promise<DatasetDigest> {
  // 1. Get dataset metadata
  const { rows: [dataset] } = await workerDb.query(
    `SELECT id, name, display_name, row_count, column_count, schema
     FROM datasets
     WHERE id = $1 AND user_id = $2`,
    [datasetId, userId],
  );

  if (!dataset) {
    return {
      id: datasetId, name: datasetName, rowCount: 0, columnCount: 0,
      columns: [], sampleRows: [],
    };
  }

  const rowCount = dataset.row_count || 0;
  const schemaColumns: Array<{ name: string; type: string }> = dataset.schema || [];

  // 2. Get column-level stats via SQL aggregations on dataset_rows JSONB
  //    This uses Postgres JSONB operators — index-friendly, no full scan needed
  const columns: DatasetDigest['columns'] = [];

  // Only analyze up to 20 columns to keep it fast
  const columnsToAnalyze = schemaColumns.slice(0, 20);

  if (columnsToAnalyze.length > 0 && rowCount > 0) {
    // Build a single aggregation query for all columns
    // Uses jsonb_each_text on a sample to get stats without scanning all rows
    const sampleSize = Math.min(rowCount, 1000);

    for (const col of columnsToAnalyze) {
      try {
        // Null percentage
        const { rows: [nullStats] } = await workerDb.query(
          `SELECT
             COUNT(*) FILTER (WHERE data->>$2 IS NULL OR data->>$2 = '') AS null_count,
             COUNT(*) AS total
           FROM (
             SELECT data FROM dataset_rows
             WHERE dataset_id = $1
             ORDER BY row_index
             LIMIT $3
           ) sample`,
          [datasetId, col.name, sampleSize],
        );

        const nullPercent = nullStats.total > 0
          ? Math.round((nullStats.null_count / nullStats.total) * 100)
          : 0;

        // Cardinality (distinct values)
        const { rows: [cardStats] } = await workerDb.query(
          `SELECT COUNT(DISTINCT data->>$2) AS cardinality
           FROM (
             SELECT data FROM dataset_rows
             WHERE dataset_id = $1
             ORDER BY row_index
             LIMIT $3
           ) sample`,
          [datasetId, col.name, sampleSize],
        );

        // Top 5 values
        const { rows: topValues } = await workerDb.query(
          `SELECT data->>$2 AS value, COUNT(*) AS count
           FROM (
             SELECT data FROM dataset_rows
             WHERE dataset_id = $1
             ORDER BY row_index
             LIMIT $3
           ) sample
           WHERE data->>$2 IS NOT NULL AND data->>$2 != ''
           GROUP BY data->>$2
           ORDER BY count DESC
           LIMIT 5`,
          [datasetId, col.name, sampleSize],
        );

        // Numeric stats if applicable
        let numericStats: DatasetDigest['columns'][0]['numericStats'];
        if (col.type === 'number' || col.type === 'integer' || col.type === 'float' || col.type === 'decimal') {
          const { rows: [ns] } = await workerDb.query(
            `SELECT
               MIN((data->>$2)::numeric) AS min_val,
               MAX((data->>$2)::numeric) AS max_val,
               AVG((data->>$2)::numeric) AS avg_val
             FROM (
               SELECT data FROM dataset_rows
               WHERE dataset_id = $1
               AND data->>$2 IS NOT NULL
               AND data->>$2 ~ '^-?[0-9]+(\\.[0-9]+)?$'
               ORDER BY row_index
               LIMIT $3
             ) sample`,
            [datasetId, col.name, sampleSize],
          );

          if (ns && ns.min_val !== null) {
            numericStats = {
              min: parseFloat(ns.min_val),
              max: parseFloat(ns.max_val),
              avg: Math.round(parseFloat(ns.avg_val) * 100) / 100,
            };
          }
        }

        columns.push({
          name: col.name,
          type: col.type || 'string',
          nullPercent,
          cardinality: parseInt(cardStats.cardinality) || 0,
          topValues: topValues.map((tv: any) => ({
            value: String(tv.value).substring(0, 80),
            count: parseInt(tv.count),
          })),
          numericStats,
        });
      } catch (err: any) {
        // If a column fails, still include it with minimal info
        columns.push({
          name: col.name,
          type: col.type || 'string',
          nullPercent: 0,
          cardinality: 0,
          topValues: [],
        });
        workerLogger.warn({ column: col.name, error: err.message },
          '[Digest] Column analysis failed, skipping');
      }
    }
  }

  // 3. Sample rows (5 random rows for context)
  const { rows: sampleRowsRaw } = await workerDb.query(
    `SELECT data FROM dataset_rows
     WHERE dataset_id = $1
     ORDER BY row_index
     LIMIT 5`,
    [datasetId],
  );

  const sampleRows = sampleRowsRaw.map((r: any) => {
    // Truncate long values in sample
    const data = r.data || {};
    const truncated: Record<string, any> = {};
    for (const [k, v] of Object.entries(data)) {
      if (typeof v === 'string' && v.length > 100) {
        truncated[k] = v.substring(0, 100) + '…';
      } else {
        truncated[k] = v;
      }
    }
    return truncated;
  });

  return {
    id: datasetId,
    name: dataset.display_name || dataset.name || datasetName,
    rowCount,
    columnCount: schemaColumns.length,
    columns,
    sampleRows,
  };
}

// ============================================================================
// TWIN TYPE DIGEST — Neo4j queries (already computed stats)
// ============================================================================

async function generateTwinTypeDigests(
  userId: string,
  typeIds: string[],
): Promise<TwinTypeDigest[]> {
  if (typeIds.length === 0) return [];

  const { neo4jQuery } = await import('@/lib/db/neo4j');

  // Get type details + segments + anomalies + links in one go
  const types = await neo4jQuery<any>(
    `MATCH (ot:ObjectType {userId: $userId})
     WHERE ot.id IN $typeIds
     OPTIONAL MATCH (s:Segment {userId: $userId, parentTypeId: ot.id})
     OPTIONAL MATCH (a:Anomaly {userId: $userId, parentTypeId: ot.id})
     OPTIONAL MATCH (p:Property {userId: $userId, parentTypeId: ot.id})
     OPTIONAL MATCH (ot)-[lp:RELATES_TO|LINKS]->(other:ObjectType {userId: $userId})
     WITH ot,
       collect(DISTINCT {name: s.name, percentage: s.percentage, description: s.description}) AS segments,
       collect(DISTINCT {type: a.anomalyType, severity: a.severity, field: a.field}) AS anomalies,
       collect(DISTINCT {name: p.name, type: p.dataType, role: p.role}) AS properties,
       collect(DISTINCT {name: other.name, relationship: type(lp), count: lp.linkCount}) AS linkedTypes
     RETURN ot.id AS id, ot.name AS name,
       COALESCE(ot.instanceCount, ot.totalObjects, 0) AS instanceCount,
       COALESCE(ot.realLinkCount, ot.totalLinks, 0) AS realLinkCount,
       COALESCE(ot.healthScore, 0) AS healthScore,
       ot.riskCategory AS riskCategory,
       COALESCE(ot.communityLabel, 0) AS community,
       ot.flowRole AS flowRole,
       segments, anomalies, properties, linkedTypes`,
    { userId, typeIds }, 'READ',
  );

  return types.map((t: any) => ({
    id: t.id,
    name: t.name,
    instanceCount: typeof t.instanceCount?.toNumber === 'function' ? t.instanceCount.toNumber() : Number(t.instanceCount) || 0,
    realLinkCount: typeof t.realLinkCount?.toNumber === 'function' ? t.realLinkCount.toNumber() : Number(t.realLinkCount) || 0,
    healthScore: typeof t.healthScore?.toNumber === 'function' ? t.healthScore.toNumber() : Number(t.healthScore) || 0,
    riskCategory: t.riskCategory || 'healthy',
    community: typeof t.community?.toNumber === 'function' ? t.community.toNumber() : Number(t.community) || 0,
    flowRole: t.flowRole || 'isolated',
    segments: (t.segments || []).filter((s: any) => s.name).slice(0, 10),
    anomalies: (t.anomalies || []).filter((a: any) => a.type).slice(0, 10),
    properties: (t.properties || []).filter((p: any) => p.name).slice(0, 20),
    linkedTypes: (t.linkedTypes || []).filter((l: any) => l.name).slice(0, 10),
  }));
}

// ============================================================================
// KNOWLEDGE DIGEST — Supabase metadata (no content scan)
// ============================================================================

async function generateKnowledgeDigests(
  userId: string,
  items: Array<{ id: string; name: string; type: string }>,
): Promise<KnowledgeDigest[]> {
  if (items.length === 0) return [];

  const ids = items.map(i => i.id);

  // Get file metadata
  const { rows: files } = await workerDb.query(
    `SELECT id, name, type, metadata
     FROM project_files
     WHERE id = ANY($1) AND user_id = $2 AND trash_status = 'active'`,
    [ids, userId],
  );

  // For folders, get child counts
  const folderIds = files.filter((f: any) => f.type === 'folder').map((f: any) => f.id);
  let folderChildCounts: Record<string, number> = {};

  if (folderIds.length > 0) {
    const { rows: counts } = await workerDb.query(
      `SELECT parent_id, COUNT(*) AS count
       FROM project_files
       WHERE parent_id = ANY($1) AND user_id = $2 AND trash_status = 'active'
       GROUP BY parent_id`,
      [folderIds, userId],
    );
    folderChildCounts = Object.fromEntries(counts.map((c: any) => [c.parent_id, parseInt(c.count)]));
  }

  // For knowledge snippets, get a content preview from metadata
  return files.map((f: any) => {
    const meta = f.metadata || {};
    return {
      id: f.id,
      name: f.name,
      type: f.type,
      snippetCount: f.type === 'folder' ? (folderChildCounts[f.id] || 0) : 1,
      contentPreview: meta.content ? String(meta.content).substring(0, 500) : undefined,
      topics: meta.topics || meta.tags || [],
    };
  });
}

// ============================================================================
// DIGEST TEXT COMPOSER — Converts structured data to compact text
// ============================================================================

function composeDigestText(
  datasets: DatasetDigest[],
  twinTypes: TwinTypeDigest[],
  knowledge: KnowledgeDigest[],
): string {
  const parts: string[] = [];

  // ── Datasets ──
  if (datasets.length > 0) {
    parts.push('## DATASETS');
    for (const ds of datasets) {
      parts.push(`\n### ${ds.name} (${ds.rowCount.toLocaleString()} rows, ${ds.columnCount} columns)`);

      for (const col of ds.columns) {
        let line = `- ${col.name} [${col.type}]: ${col.cardinality} unique values, ${col.nullPercent}% null`;
        if (col.numericStats) {
          line += ` | range: ${col.numericStats.min}–${col.numericStats.max}, avg: ${col.numericStats.avg}`;
        }
        if (col.topValues.length > 0) {
          const tops = col.topValues.slice(0, 3).map(tv => `"${tv.value}" (${tv.count})`).join(', ');
          line += ` | top: ${tops}`;
        }
        parts.push(line);
      }

      if (ds.sampleRows.length > 0) {
        parts.push(`\nSample rows:`);
        for (const row of ds.sampleRows.slice(0, 3)) {
          const rowStr = Object.entries(row).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(', ');
          parts.push(`  {${rowStr.substring(0, 300)}}`);
        }
      }
    }
  }

  // ── Twin Types ──
  if (twinTypes.length > 0) {
    parts.push('\n## SEMANTIC MODEL (Digital Twin)');
    for (const t of twinTypes) {
      parts.push(`\n### ${t.name}`);
      parts.push(`- Instances: ${t.instanceCount.toLocaleString()}, Links: ${t.realLinkCount.toLocaleString()}`);
      parts.push(`- Health: ${Math.round(t.healthScore * 100)}%, Risk: ${t.riskCategory}, Flow: ${t.flowRole}`);

      if (t.properties.length > 0) {
        const props = t.properties.map(p => `${p.name} (${p.type}${p.role ? ', ' + p.role : ''})`).join(', ');
        parts.push(`- Properties: ${props}`);
      }

      if (t.segments.length > 0) {
        const segs = t.segments.map(s => `${s.name} (${s.percentage}%)`).join(', ');
        parts.push(`- Segments: ${segs}`);
      }

      if (t.linkedTypes.length > 0) {
        const links = t.linkedTypes.map(l => `→ ${l.name} (${l.relationship})`).join(', ');
        parts.push(`- Relationships: ${links}`);
      }

      if (t.anomalies.length > 0) {
        const anoms = t.anomalies.map(a => `${a.type} [${a.severity}]${a.field ? ' on ' + a.field : ''}`).join(', ');
        parts.push(`- Anomalies: ${anoms}`);
      }
    }
  }

  // ── Knowledge ──
  if (knowledge.length > 0) {
    parts.push('\n## KNOWLEDGE BASE');
    for (const k of knowledge) {
      if (k.type === 'folder') {
        parts.push(`- Folder "${k.name}": ${k.snippetCount} items`);
      } else {
        parts.push(`- Snippet "${k.name}"`);
        if (k.contentPreview) {
          parts.push(`  Preview: ${k.contentPreview.substring(0, 200)}…`);
        }
      }
      if (k.topics.length > 0) {
        parts.push(`  Topics: ${k.topics.join(', ')}`);
      }
    }
  }

  return parts.join('\n');
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processDigestJob(job: Job<DigestJobData>): Promise<DigestResult> {
  const { userId, digestId, sources } = job.data;
  const startTime = Date.now();

  workerLogger.info({ userId, digestId, sourceCount: sources.length },
    '🔬 [Digest] Starting digest generation...');

  // Separate sources by type
  const datasetSources = sources.filter(s => s.sourceType === 'dataset');
  const twinSources = sources.filter(s => s.sourceType === 'twin');
  const knowledgeSources = sources.filter(s => s.sourceType === 'knowledge');

  // Generate digests in parallel
  const [datasets, twinTypes, knowledge] = await Promise.all([
    // Datasets: SQL aggregations (parallel per dataset)
    Promise.all(datasetSources.map(ds =>
      generateDatasetDigest(userId, ds.id, ds.name)
    )),

    // Twin types: single Neo4j query for all
    generateTwinTypeDigests(userId, twinSources.map(s => s.id)),

    // Knowledge: single Supabase query
    generateKnowledgeDigests(userId, knowledgeSources.map(s => ({
      id: s.id, name: s.name, type: s.type,
    }))),
  ]);

  // Compose text digest
  const digest = composeDigestText(datasets, twinTypes, knowledge);

  const durationMs = Date.now() - startTime;

  workerLogger.info({
    userId, digestId, durationMs,
    datasets: datasets.length,
    twinTypes: twinTypes.length,
    knowledge: knowledge.length,
    digestLength: digest.length,
  }, `✅ [Digest] Complete in ${durationMs}ms (${digest.length} chars)`);

  const result: DigestResult = {
    digestId,
    userId,
    digest,
    stats: {
      totalSources: sources.length,
      datasets,
      twinTypes,
      knowledge,
      totalRows: datasets.reduce((s, d) => s + d.rowCount, 0),
      totalInstances: twinTypes.reduce((s, t) => s + t.instanceCount, 0),
      totalSnippets: knowledge.reduce((s, k) => s + k.snippetCount, 0),
    },
    generatedAt: new Date().toISOString(),
    durationMs,
  };

  return result;
}

// ============================================================================
// WORKER
// ============================================================================

let digestWorker: Worker | null = null;

export function startDigestWorker(): Worker {
  digestWorker = new Worker(
    QUEUE_NAME,
    async (job) => {
      const result = await processDigestJob(job);
      return result; // Stored in job.returnvalue for polling
    },
    {
      connection: createRedisConnection(),
      concurrency: parseInt(process.env.STUDIO_DIGEST_CONCURRENCY || '5', 10),
    },
  );

  digestWorker.on('completed', (job) => {
    workerLogger.info({ jobId: job.id, digestId: job.data.digestId },
      '✅ [Digest] Job completed');
  });

  digestWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message },
      '❌ [Digest] Job failed');
  });

  workerLogger.info('🔬 [Digest] Worker started');
  return digestWorker;
}

export async function stopDigestWorker(): Promise<void> {
  if (digestWorker) {
    await digestWorker.close();
    digestWorker = null;
    workerLogger.info('🛑 [Digest] Worker stopped');
  }
}