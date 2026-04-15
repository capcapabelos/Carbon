// lib/workers/graph-import-worker.ts
/**
 * Graph Import Worker
 *
 * Processes import jobs triggered when a user clicks "Run" on a validated
 * graph instance. Two-table write pattern:
 *
 *   graph_import_runs  — append-only history of every import execution.
 *                        Feeds the "Import jobs" tab in GraphHome.
 *   graph_explorer     — upsert-based master map. Each graph instance
 *                        merges its validated schema (node labels, edge
 *                        labels, properties, mappings) into one unified
 *                        surface that feeds the "Explore" tab.
 *
 * Flow:
 *   1. User clicks Import → schema validated → modal "Run"
 *   2. API enqueues a GRAPH_IMPORT job with graphId + userId + catalogId
 *   3. This worker picks it up:
 *      a. Insert a row into graph_import_runs (status='running')
 *      b. Load the compiled catalog + satellites
 *      c. Load canvas state (positions for visualization)
 *      d. Upsert into graph_explorer (master map)
 *      e. Update the run row → status='completed' + stats
 *      f. On error → update the run row → status='failed' + error
 *
 * Idempotent: re-importing the same graph overwrites the explorer
 * entry (upsert on graph_id) but always creates a new run row so
 * the full history is preserved.
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { publishKuzuInvalidation } from '@/lib/graphs/kuzu-invalidator';

// ============================================================================
// TYPES
// ============================================================================

export interface GraphImportJobData {
  /** Workspace tenant — required for INSERT into workspace-scoped tables. */
  workspaceId: string;
  /** Clerk user_id of who triggered the import — recorded as `created_by` for audit. */
  userId: string;
  graphId: string;
  graphName: string;
  /** Catalog ID to import — ensures we import the exact version the user validated. */
  catalogId: string;
}

export interface GraphImportResult {
  runId: string;
  graphId: string;
  catalogId: string;
  nodeLabels: number;
  edgeLabels: number;
  properties: number;
  durationMs: number;
}

const QUEUE_NAME = 'graph-import';
const LOG_PREFIX = '[GraphImport]';

// ============================================================================
// QUEUE
// ============================================================================

let importQueue: Queue | null = null;

export function getGraphImportQueue(): Queue {
  if (!importQueue) {
    importQueue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
  }
  return importQueue;
}

export async function enqueueGraphImport(
  data: GraphImportJobData,
  jobId?: string,
): Promise<string> {
  const queue = getGraphImportQueue();
  const id = jobId || `graph-import_${data.graphId}_${Date.now()}`;
  await queue.add('import', data, {
    jobId: id,
    removeOnComplete: { age: 3600, count: 200 },
    removeOnFail: { age: 86400, count: 100 },
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
  });
  workerLogger.info(
    { jobId: id, graphId: data.graphId },
    `${LOG_PREFIX} Job enqueued`,
  );
  return id;
}

// ============================================================================
// JOB PROCESSOR
// ============================================================================

async function processGraphImport(
  job: Job<GraphImportJobData>,
): Promise<GraphImportResult> {
  const { userId, workspaceId, graphId, graphName, catalogId } = job.data;
  const t0 = Date.now();

  workerLogger.info(
    { jobId: job.id, graphId, catalogId },
    `${LOG_PREFIX} Processing import`,
  );

  // ── 1. Mark the run as 'running' ──────────────────────────────────
  // The API already created/upserted the row with status='queued'.
  // Now that the worker picked it up, flip to 'running' + set started_at.
  job.updateProgress(5);

  const { rows: runRows } = await workerDb.query(
    `UPDATE graph_import_runs
     SET status     = 'running',
         started_at = NOW(),
         error      = NULL
     WHERE graph_id = $1 AND job_id = $2
     RETURNING id`,
    [graphId, job.id],
  );

  // Fallback: if the API row wasn't found (race condition / old job),
  // insert it so the rest of the pipeline has a run ID to update.
  let runId: string;
  if (runRows.length > 0) {
    runId = runRows[0].id;
  } else {
    const { rows: fallback } = await workerDb.query(
      `INSERT INTO graph_import_runs (
         workspace_id, created_by, graph_id, graph_name, catalog_id,
         job_id, status, started_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 'running', NOW())
       ON CONFLICT (graph_id) DO UPDATE SET
         status = 'running', started_at = NOW(), job_id = EXCLUDED.job_id
       RETURNING id`,
      [workspaceId, userId, graphId, graphName, catalogId, job.id],
    );
    runId = fallback[0].id;
  }

  try {
    // ── 2. Resolve graphs.id from file_id ─────────────────────────
    // The frontend passes `graphId` = project_files.id (the file_id),
    // but graph_catalogs.graph_id references graphs.id (the satellite
    // table). Resolve the real PK first, same as the catalog API does.
    job.updateProgress(10);

    // workspace_id check ensures the worker only resolves graphs belonging
    // to the active workspace; service_role bypasses RLS so we filter
    // explicitly here.
    const { rows: graphIdRows } = await workerDb.query(
      `SELECT id FROM graphs WHERE file_id = $1 AND workspace_id = $2`,
      [graphId, workspaceId],
    );

    if (graphIdRows.length === 0) {
      throw new Error(`Graph row not found for file_id ${graphId}`);
    }

    const realGraphId: string = graphIdRows[0].id;

    // ── 3. Load the compiled catalog ────────────────────────────────
    job.updateProgress(15);

    const { rows: catalogRows } = await workerDb.query(
      `SELECT id, graph_id, version, status, compiled_at, diagnostics
       FROM graph_catalogs
       WHERE id = $1 AND graph_id = $2 AND workspace_id = $3`,
      [catalogId, realGraphId, workspaceId],
    );

    if (catalogRows.length === 0) {
      throw new Error(`Catalog ${catalogId} not found for graph ${realGraphId} (file_id=${graphId})`);
    }

    const catalog = catalogRows[0];

    if (catalog.status !== 'valid') {
      throw new Error(
        `Catalog ${catalogId} has status '${catalog.status}' — only 'valid' catalogs can be imported`,
      );
    }

    // ── 4. Load node labels + properties ────────────────────────────
    job.updateProgress(20);

    const { rows: nodeLabels } = await workerDb.query(
      `SELECT nl.id, nl.canvas_node_id, nl.label, nl.dataset_id,
              nl.id_columns,
              COALESCE(
                json_agg(
                  json_build_object(
                    'name', np.property_name, 'column', np.column_name,
                    'dataType', np.data_type, 'isId', np.is_id,
                    'isNullable', np.is_nullable, 'isIndexed', np.is_indexed
                  )
                  ORDER BY np.sort_order
                ) FILTER (WHERE np.id IS NOT NULL),
                '[]'::json
              ) AS properties
       FROM graph_node_labels nl
       LEFT JOIN graph_node_properties np ON np.node_label_id = nl.id
       WHERE nl.catalog_id = $1
       GROUP BY nl.id`,
      [catalogId],
    );

    // ── 5. Load edge labels + properties ────────────────────────────
    job.updateProgress(35);

    // Build node label map for source/target resolution (same as API)
    const nlMap = new Map<string, string>();
    for (const nl of nodeLabels) nlMap.set(nl.id, nl.label);

    const { rows: edgeLabels } = await workerDb.query(
      `SELECT el.id, el.canvas_edge_id, el.label, el.dataset_id,
              el.source_label_id, el.target_label_id,
              el.from_column, el.to_column,
              COALESCE(el.cardinality, 'N:M') AS cardinality,
              COALESCE(
                json_agg(
                  json_build_object(
                    'name', ep.property_name, 'column', ep.column_name,
                    'dataType', ep.data_type, 'isId', false,
                    'isNullable', true, 'isIndexed', ep.is_indexed
                  )
                  ORDER BY ep.sort_order
                ) FILTER (WHERE ep.id IS NOT NULL),
                '[]'::json
              ) AS properties
       FROM graph_edge_labels el
       LEFT JOIN graph_edge_properties ep ON ep.edge_label_id = el.id
       WHERE el.catalog_id = $1
       GROUP BY el.id`,
      [catalogId],
    );

    // Enrich edge labels with resolved source/target names
    for (const el of edgeLabels) {
      (el as any).source_label = nlMap.get(el.source_label_id) ?? '';
      (el as any).target_label = nlMap.get(el.target_label_id) ?? '';
    }

    // ── 6. Load canvas state + source metadata ──────────────────────
    job.updateProgress(50);

    const { rows: graphRows } = await workerDb.query(
      `SELECT state, service, credential_id FROM graphs WHERE file_id = $1`,
      [graphId],
    );

    const canvasState = graphRows[0]?.state ?? { nodes: [], edges: [] };
    const service = graphRows[0]?.service ?? null;
    const credentialId = graphRows[0]?.credential_id ?? null;

    // ── 7. Stamp provenance on labels ─────────────────────────────
    // Every label carries the instance it came from so the explorer
    // can filter by source and the merge logic can track origins.
    const provenance = { graphId, graphName, service };
    for (const nl of nodeLabels) {
      (nl as any)._source = provenance;
    }
    for (const el of edgeLabels) {
      (el as any)._source = provenance;
    }

    // ── 8. Count total properties ───────────────────────────────────
    const totalProperties =
      nodeLabels.reduce(
        (sum: number, nl: any) =>
          sum + (Array.isArray(nl.properties) ? nl.properties.length : 0),
        0,
      ) +
      edgeLabels.reduce(
        (sum: number, el: any) =>
          sum + (Array.isArray(el.properties) ? el.properties.length : 0),
        0,
      );

    // ── 9. Upsert into graph_explorer (master map) ──────────────────
    // The unified table that aggregates all imported graph instances.
    // ON CONFLICT upserts so re-imports always reflect the latest
    // validated schema without creating duplicates.
    job.updateProgress(65);

    await workerDb.query(
      `INSERT INTO graph_explorer (
         graph_id, workspace_id, created_by, catalog_id, catalog_version,
         graph_name, service, credential_id,
         node_labels, edge_labels, canvas_state,
         node_label_count, edge_label_count, property_count,
         imported_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW())
       ON CONFLICT (graph_id)
       DO UPDATE SET
         catalog_id       = EXCLUDED.catalog_id,
         catalog_version  = EXCLUDED.catalog_version,
         graph_name       = EXCLUDED.graph_name,
         service          = EXCLUDED.service,
         credential_id    = EXCLUDED.credential_id,
         node_labels      = EXCLUDED.node_labels,
         edge_labels      = EXCLUDED.edge_labels,
         canvas_state     = EXCLUDED.canvas_state,
         node_label_count = EXCLUDED.node_label_count,
         edge_label_count = EXCLUDED.edge_label_count,
         property_count   = EXCLUDED.property_count,
         imported_at      = NOW(),
         updated_at       = NOW()`,
      [
        graphId,
        workspaceId,
        userId,
        catalogId,
        catalog.version,
        graphName,
        service,
        credentialId,
        JSON.stringify(nodeLabels),
        JSON.stringify(edgeLabels),
        JSON.stringify(canvasState),
        nodeLabels.length,
        edgeLabels.length,
        totalProperties,
      ],
    );

    // ── 10. Update the run row → success ────────────────────────────
    job.updateProgress(90);

    const durationMs = Date.now() - t0;

    await workerDb.query(
      `UPDATE graph_import_runs
       SET status       = 'success',
           service      = $2,
           completed_at = NOW(),
           duration_ms  = $3,
           node_label_count   = $4,
           edge_label_count   = $5,
           property_count     = $6,
           catalog_version    = $7
       WHERE id = $1`,
      [
        runId,
        service,
        durationMs,
        nodeLabels.length,
        edgeLabels.length,
        totalProperties,
        catalog.version,
      ],
    );

    job.updateProgress(100);

    // Notify the kuzu-service to evict any cached hydration of this
    // graph. Best-effort — if the service isn't running, the publish
    // is a no-op (no subscribers).
    await publishKuzuInvalidation(graphId, {
      reason: 'import_completed',
      catalogVersion: catalog.version,
    });

    workerLogger.info(
      {
        jobId: job.id,
        runId,
        graphId,
        catalogId,
        nodeLabels: nodeLabels.length,
        edgeLabels: edgeLabels.length,
        properties: totalProperties,
        durationMs,
      },
      `${LOG_PREFIX} Import completed`,
    );

    return {
      runId,
      graphId,
      catalogId,
      nodeLabels: nodeLabels.length,
      edgeLabels: edgeLabels.length,
      properties: totalProperties,
      durationMs,
    };
  } catch (err: any) {
    // ── Mark the run as failed ──────────────────────────────────────
    // Best-effort — if this UPDATE also fails the row stays as
    // 'running' which a cleanup sweep can detect via stale started_at.
    const durationMs = Date.now() - t0;
    const errorMsg =
      err instanceof Error ? err.message : String(err ?? 'Unknown error');

    await workerDb
      .query(
        `UPDATE graph_import_runs
         SET status       = 'failed',
             completed_at = NOW(),
             duration_ms  = $2,
             error        = $3
         WHERE id = $1`,
        [runId, durationMs, errorMsg.slice(0, 2000)],
      )
      .catch((updateErr: any) => {
        workerLogger.error(
          { runId, error: updateErr?.message },
          `${LOG_PREFIX} Failed to mark run as failed`,
        );
      });

    // Re-throw so BullMQ records the failure and retries if configured.
    throw err;
  }
}

// ============================================================================
// WORKER LIFECYCLE
// ============================================================================

let graphImportWorker: Worker | null = null;

export function startGraphImportWorker(): Worker {
  graphImportWorker = new Worker(
    QUEUE_NAME,
    async (job) => processGraphImport(job),
    { connection: createRedisConnection(), concurrency: 2 },
  );

  graphImportWorker.on('completed', (job, result) => {
    workerLogger.info(
      { jobId: job.id, ...result },
      `${LOG_PREFIX} Job completed`,
    );
  });

  graphImportWorker.on('failed', (job, err) => {
    workerLogger.error(
      { jobId: job?.id, error: err.message },
      `${LOG_PREFIX} Job failed`,
    );
  });

  workerLogger.info(`${LOG_PREFIX} Worker started (concurrency: 2)`);
  return graphImportWorker;
}

export function stopGraphImportWorker(): void {
  if (graphImportWorker) {
    graphImportWorker.close();
    graphImportWorker = null;
  }
}
