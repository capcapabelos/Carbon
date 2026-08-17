// scripts/start-workers.ts
/**
 * Worker Process Launcher - UNIFIED
 *
 * v10.0: Net Sync Listener — PG LISTEN/NOTIFY → hot-sync + warm-path (database-layer twin sync)
 * v9.0: Studio Training Status Worker — Fine-tuning job monitor (polls providers every 30s)
 * v8.0: Studio Workers — Digest + Training Pair Generation
 *       Removed: Opportunity Evaluator, Orchestrator Batch, Cortex Pipeline (deprecated)
 * v5.0: Replaced Brain/NodeWorker/DataNodeWorker with Neo4j Sync Worker
 * v4.6: Added Excel + Azure polling workers
 * v4.4: Added Networker Worker
 * v4.3: Added Position Resolution Worker
 * v4.1: Added Entity Extraction Worker
 * v4.0: Added Reactive Computation Engine
 * v2.5: Added workerDb pool lifecycle
 */

import { Worker } from 'bullmq';

// ============================================================================
// WEBHOOK WORKERS  (v6.0: Shopify webhook worker removed — no longer in sources stack)
// ============================================================================
import { startOutlookWebhookWorker } from '../lib/workers/outlook-webhook-worker';
import { startRestapiWebhooksWorker } from '../lib/workers/restapi-webhooks-worker';

// ============================================================================
// POLLING WORKERS (Databases)  (v6.0: Supabase removed — use PostgreSQL adapter directly)
// ============================================================================
// ⛔ C·6 · los 9 polling workers del tubo ya NO se importan. Un import vivo deja
// el tubo alcanzable desde el arranque — lo vigila `npm run check:sin-tubo`.

// ============================================================================
// INTELLIGENCE & SYSTEM WORKERS
// ============================================================================
import { createPersistenceWorker, shutdownPersistenceWorker } from '../lib/workers/persistence-worker';
import { startDataIngestionWorker } from '../lib/workers/data-ingestion-worker';
import { startWorkflowExecutionWorker } from '../lib/workers/execution-worker';
import { startCanvasExecutionWorker } from '../lib/workers/canvas-execution-worker';
import { startActionTypeExecutionWorker } from '../lib/workers/action-type-execution-worker';
import { createBusinessProfileWorker } from '../lib/workers/business-profile-worker';

// ============================================================================
// ENTITY EXTRACTION (v4.1)
// ============================================================================

// ============================================================================
// POSITION RESOLUTION (v4.3) — Real-time object tracking
// ============================================================================
// import { // no borrar
//   startPositionResolutionWorker, // no borrar
//   stopPositionResolutionWorker, // no borrar
// } from '../lib/workers/position-resolution-worker'; // no borrar

// ============================================================================
// NETWORKER — DEPRECATED (v4.0: removed, sync goes direct to Neo4j)
// ============================================================================

// ============================================================================
// NEO4J SYNC — REMOVED (v12.0: Twin engine is Supabase-native)
// ============================================================================

// ============================================================================
// DIGITAL TWIN (v5.1) — Neural graph architect (Neo4j native)
// ============================================================================
import {
  startDigitalTwinWorker,
  stopDigitalTwinWorker,
} from '../lib/workers/digital-twin';

// ============================================================================
// NET SYNC LISTENER — REMOVED (v12.0: no Neo4j sync needed)
// ============================================================================

// ============================================================================
// STUDIO WORKERS (v8.0) — Training data digest + pair generation
// ============================================================================
import {
  startDigestWorker,
  stopDigestWorker,
} from '../lib/workers/studio/digest-worker';

import {
  startPairGenerationWorker,
  stopPairGenerationWorker,
} from '../lib/workers/studio/training-pair-worker';

// ============================================================================
// STUDIO TRAINING STATUS (v9.0) — Fine-tuning job monitor
// ============================================================================
import {
  startTrainingStatusWorker,
  stopTrainingStatusWorker,
  startPollingSchedule,
} from '../lib/workers/studio/training-status-worker';



// ============================================================================
// GRAPH IMPORT WORKER
// ============================================================================
import {
  startGraphImportWorker,
  stopGraphImportWorker,
} from '../lib/workers/graph-import-worker';

// ============================================================================
// ML TRAINING WORKER (PR3) — drives ml_training_runs state machine via Runner abstraction
// ============================================================================
import {
  startMLTrainingWorker,
  stopMLTrainingWorker,
} from '../lib/workers/ml/ml-training-worker';

// ============================================================================
// PIPELINE DEPLOY WORKER (Phase A) — drives deployed_pipelines state machine
// ============================================================================
import {
  startDeployWorker,
  stopDeployWorker,
} from '../lib/workers/pipelines/deploy-worker';

// ============================================================================
// TABLE EXPORT WORKER — drives table_export_runs state machine (JDBC writes)
// ============================================================================
import {
  startTableExportWorker,
  stopTableExportWorker,
} from '../lib/workers/table-export-worker';

// D·1 · El ESPEJO PG→Iceberg (poller de ledger + sync worker) y el CANARIO de paridad
// se han retirado: el espejo existía para copiar el plano de datos de Postgres al
// lakehouse, y el canario para comparar los dos lados. Demolido el plano PG no hay ni
// copia que hacer ni lados que comparar. Ver docs/architecture/legacy-plane-removal.md §D·1.
import {
  startRetentionScheduler,
  stopRetentionScheduler,
} from '../lib/workers/lakehouse/retention-scheduler';
import {
  startRatifyScheduler,
  stopRatifyScheduler,
} from '../lib/workers/lakehouse/ratify-scheduler';
import {
  startReconcileScheduler,
  stopReconcileScheduler,
} from '../lib/workers/lakehouse/reconcile-scheduler';
import {
  startUsageRollupScheduler,
  stopUsageRollupScheduler,
} from '../lib/workers/lakehouse/usage-rollup-scheduler';
import {
  startTenantBucketScheduler,
  stopTenantBucketScheduler,
} from '../lib/workers/lakehouse/tenant-bucket-scheduler';
import {
  startTenantProvisioningWorker,
  stopTenantProvisioningWorker,
} from '../lib/workers/lakehouse/tenant-provisioning-worker';

// ============================================================================
// DATASPACE SYNC (Fase 3) — avanza dataspace_transfers vía la Management API EDC
// ============================================================================
import {
  startEdcSyncWorker,
  stopEdcSyncWorker,
} from '../lib/workers/edc/sync-worker';

// ============================================================================
// SCHEDULE RUN WORKER — drives schedule_runs; orchestrates build dispatch
// ============================================================================
import {
  startScheduleRunWorker,
  stopScheduleRunWorker,
} from '../lib/workers/schedule/schedule-run-worker';
import {
  startScheduleUpdatePoller,
  stopScheduleUpdatePoller,
} from '../lib/workers/schedule/schedule-update-poller';

// ============================================================================
// CDC SYNC ENGINE — Phase A (BullMQ activation worker: slot/publication +
// initial snapshot) + Phase B (leader-elected persistent pgoutput WAL tail)
// ============================================================================
// ⛔ C·6 · el motor CDC tampoco. Medido: `cdc_syncs` y `cdc_sync_runs` a CERO —
// 3.283 líneas (Oracle LogMiner, parser de redo, snapshots) que NUNCA se ejecutaron.

// ============================================================================
// POLLING SCHEDULER
// ============================================================================
// ⛔ C·6 · el scheduler del tubo ya no se importa. Dejarlo importado mantendría
// el tubo ALCANZABLE desde el arranque, que es justo lo que el trinquete
// `check:sin-tubo` vigila.

// ============================================================================
// INFRASTRUCTURE
// ============================================================================
import { closeAllQueues } from '../lib/queues/definitions';
// ⛔ C·6 · no se importan las colas del tubo: no queda ninguna que cerrar.
import { closeRedisConnection, checkRedisHealth } from '../lib/queues/redis';
import { closeNeo4jDriver } from '../lib/db/neo4j';
import { workerDb } from '../lib/db/worker-pool';
import { workerLogger } from '../lib/logger';
import { initSentry } from '../lib/monitoring/sentry';
import { startMetricsCollection } from '../lib/monitoring/queue-metrics-collector';

// ============================================================================
// CONFIGURATION
// ============================================================================

const CONFIG = {
  METRICS_INTERVAL_MS: process.env.NODE_ENV === 'production' ? 120000 : 60000,
  STATUS_CHECK_INTERVAL_MS: 300000,
  DISABLE_STATUS_CHECK: process.env.DISABLE_WORKER_STATUS === 'true',
  DISABLE_METRICS: process.env.DISABLE_QUEUE_METRICS === 'true',

  // Polling workers
  ENABLE_ORACLE_POLLING: process.env.ENABLE_ORACLE_POLLING === 'true',
  ENABLE_MYSQL_POLLING: process.env.ENABLE_MYSQL_POLLING === 'true',
  ENABLE_POSTGRESQL_POLLING: process.env.ENABLE_POSTGRESQL_POLLING === 'true',
  ENABLE_SQLSERVER_POLLING: process.env.ENABLE_SQLSERVER_POLLING === 'true',
  // (removed v6.0: ENABLE_SUPABASE_POLLING — Supabase no longer in sources stack)
  ENABLE_DYNAMODB_POLLING: process.env.ENABLE_DYNAMODB_POLLING === 'true',
  // v4.6: Microsoft polling workers
  ENABLE_EXCEL_POLLING: process.env.ENABLE_EXCEL_POLLING === 'true',
  ENABLE_AZURE_POLLING: process.env.ENABLE_AZURE_POLLING === 'true',
  // Amazon S3 (object storage → dataset)
  ENABLE_S3_POLLING: process.env.ENABLE_S3_POLLING === 'true',

  // Cloud API workers (ON by default)
  ENABLE_HUBSPOT_WORKER: process.env.ENABLE_HUBSPOT_WORKER !== 'false',

  // Entity Extraction (ON by default)
  // ENABLE_ENTITY_EXTRACTION: removed — objects sync from datasets directly

  // Position Resolution (ON by default)
  // ENABLE_POSITION_RESOLUTION: process.env.ENABLE_POSITION_RESOLUTION !== 'false', // no borrar

  // Networker — DEPRECATED
  ENABLE_NETWORKER: false,

  // Neo4j Sync (ON if NEO4J_URI is set)
  ENABLE_NEO4J_SYNC: !!process.env.NEO4J_URI,

  // Net Sync Listener (ON if NEO4J_URI is set — PG LISTEN/NOTIFY for twin sync)
  ENABLE_NET_SYNC_LISTENER: !!process.env.NEO4J_URI,

  // Digital Twin (ON if NEO4J_URI is set)
  ENABLE_DIGITAL_TWIN: !!process.env.NEO4J_URI,

  // Reactive Computation Engine (ON by default)
  ENABLE_REACTIVE: process.env.ENABLE_REACTIVE !== 'false',

  // Studio Workers (v8.0 — ON by default)
  ENABLE_STUDIO_DIGEST: process.env.ENABLE_STUDIO_DIGEST !== 'false',
  ENABLE_STUDIO_PAIRS: process.env.ENABLE_STUDIO_PAIRS !== 'false',

  // Training Status Worker (v9.0 — ON by default)
  ENABLE_TRAINING_STATUS: process.env.ENABLE_TRAINING_STATUS !== 'false',

  // Graph Import Worker (ON by default)
  ENABLE_GRAPH_IMPORT: process.env.ENABLE_GRAPH_IMPORT !== 'false',

  // ML Training Worker (PR3 — ON by default)
  ENABLE_ML_TRAINING: process.env.ENABLE_ML_TRAINING !== 'false',

  // Table Export Worker (execution engine — ON by default)
  ENABLE_TABLE_EXPORT: process.env.ENABLE_TABLE_EXPORT !== 'false',

  // Schedule execution engine (time triggers + manual runs)
  ENABLE_SCHEDULE_WORKER: process.env.ENABLE_SCHEDULE_WORKER !== 'false',

  // Schedule UPDATE-trigger poller (fires schedules on data commits)
  ENABLE_SCHEDULE_UPDATE_POLLER: process.env.ENABLE_SCHEDULE_UPDATE_POLLER !== 'false',

  // CDC sync engine (activation worker + leader-elected WAL-tail manager)
  ENABLE_CDC: process.env.ENABLE_CDC !== 'false',

  // Dataspace sync (Fase 3) — OPT-IN. Avanza dataspace_transfers vía EDC.
  // Requiere EDC_MANAGEMENT_URL/_API_KEY + la migración 20261230.
  ENABLE_DATASPACE_SYNC: process.env.ENABLE_DATASPACE_SYNC === 'true',

  // Retención de snapshots del lakehouse (R·3) — OPT-IN. Le pone techo al coste
  // de conservar el linaje (+2 snapshots por operación). Diario, porque la
  // política se mide en días. Arranca en DRY-RUN: hay que pedir explícitamente
  // que aplique, porque borra historia.
  ENABLE_LAKEHOUSE_RETENTION: process.env.ENABLE_LAKEHOUSE_RETENTION === 'true',
  LAKEHOUSE_RETENTION_CRON: process.env.LAKEHOUSE_RETENTION_CRON || '0 4 * * *',
  LAKEHOUSE_RETENTION_APPLY: process.env.LAKEHOUSE_RETENTION_APPLY === 'true',

  // JOP · `ratify` (reconciliación del control-plane) — OPT-IN. Cierra las txns
  // `open` preguntándole al catálogo. Cada 5 min, que es el margen mínimo antes
  // de considerar que una txn ya no está en vuelo. Arranca en DRY-RUN: es el
  // único job autorizado a escribir `aborted`.
  ENABLE_LAKEHOUSE_RATIFY: process.env.ENABLE_LAKEHOUSE_RATIFY === 'true',
  LAKEHOUSE_RATIFY_CRON: process.env.LAKEHOUSE_RATIFY_CRON || '*/5 * * * *',
  LAKEHOUSE_RATIFY_APPLY: process.env.LAKEHOUSE_RATIFY_APPLY === 'true',

  // N·2c · reconciliar `datasets.row_count` contra el catálogo — OPT-IN. Es lo que
  // convierte la columna de COPIA (que 28 escritores deben acordarse de estampar)
  // en PROYECCIÓN del catálogo. Cada hora, no cada 5 min: `row_count` no es un
  // dato de latencia y nada se rompe porque tarde en converger. DRY-RUN por
  // defecto; línea base medida = CERO deriva en 15/15.
  ENABLE_LAKEHOUSE_RECONCILE: process.env.ENABLE_LAKEHOUSE_RECONCILE === 'true',
  LAKEHOUSE_RECONCILE_CRON: process.env.LAKEHOUSE_RECONCILE_CRON || '0 * * * *',
  LAKEHOUSE_RECONCILE_APPLY: process.env.LAKEHOUSE_RECONCILE_APPLY === 'true',

  // C2·2 · barrido de uso (access_events → usage_daily). Ventana de 2 días e
  // idempotente, así que solapar pasadas no duplica. Al minuto 20 para no caer
  // en la misma punta que el reconciliador.
  ENABLE_USAGE_ROLLUP: process.env.ENABLE_USAGE_ROLLUP === 'true',
  USAGE_ROLLUP_CRON: process.env.USAGE_ROLLUP_CRON || '20 * * * *',

  // Espacio de almacenamiento por organización. El chokepoint lo asegura al
  // nacer un dataset; esto es la red que cubre los nacimientos que no pasan
  // por él (21 sitios crean datasets, 7 pasan por la puerta).
  ENABLE_TENANT_BUCKET_RECONCILE: process.env.ENABLE_TENANT_BUCKET_RECONCILE === 'true',
  TENANT_BUCKET_RECONCILE_CRON: process.env.TENANT_BUCKET_RECONCILE_CRON || '35 */6 * * *',

  // Polling scheduler
  ENABLE_POLLING_SCHEDULER: process.env.ENABLE_POLLING_SCHEDULER === 'true',
  POLLING_SCHEDULER_CRON: process.env.POLLING_SCHEDULER_CRON || '* * * * *',
};

// ============================================================================
// WORKER STORAGE
// ============================================================================

const workers: Worker[] = [];
const pollingWorkers: any[] = [];
const cloudApiWorkers: Worker[] = [];

// networkerWorkerInstance removed — Networker deprecated
// neo4jSyncWorkerInstance removed — v12.0: Neo4j removed
let digitalTwinWorkerInstance: Worker | null = null;
// netSyncListenerRunning removed — v12.0: Neo4j removed
// let positionResolutionRunning = false; // no borrar
let reactiveEngineRunning = false;
let studioDigestWorkerInstance: Worker | null = null;
let studioPairWorkerInstance: Worker | null = null;
let trainingStatusWorkerInstance: Worker | null = null;
let graphImportWorkerInstance: Worker | null = null;
let mlTrainingWorkerInstance: Worker | null = null;
let pipelineDeployWorkerInstance: Worker | null = null;
let tableExportWorkerInstance: Worker | null = null;
let scheduleRunWorkerInstance: Worker | null = null;
let cdcSyncWorkerInstance: Worker | null = null;
let edcSyncWorkerInstance: Worker | null = null;
let tenantProvisioningWorkerInstance: Worker | null = null;
let metricsCollectionCleanup: (() => void) | null = null;
let statusIntervalId: NodeJS.Timeout | null = null;

// ============================================================================
// MAIN
// ============================================================================

async function startWorkers(): Promise<void> {
  workerLogger.info('Starting all background workers...');

  try {
    initSentry();

    const redisHealthy = await checkRedisHealth();
    if (!redisHealthy) throw new Error('Redis connection unhealthy');
    // Log the Redis host this worker consumes from. It MUST match the host the
    // API enqueues to (see the "[Tables API] Enqueued" log / the PUT response's
    // redisHost field). A mismatch = jobs enqueued where no worker listens =
    // syncs silently never run despite the worker looking healthy.
    const redisHost = (() => {
      try { const u = new URL(process.env.REDIS_URL || ''); return `${u.hostname}:${u.port || '6379'}`; }
      catch { return process.env.REDIS_URL ? 'set(unparseable)' : 'unset'; }
    })();
    workerLogger.info({ redisHost }, `🔌 Worker Redis target: ${redisHost}`);
    console.log(`\n🔌 Worker consuming queues from Redis: ${redisHost}\n`);

    // ── A quién le va a escribir este proceso ──────────────────────────
    // El writer del warehouse se extrajo a su propio servicio el 2026-07-31
    // (`WAREHOUSE_WRITER_URL`); `ml-runner` pasó a SERVICE_PROFILE=compute y **ya no
    // monta el router de lakehouse**. Un proceso con el entorno rancio cae al
    // fallback y toda escritura nativa muere con un 404 que parece del writer y es
    // de la configuración. Se dice AL ARRANCAR, no cuando falla el primer sync:
    // mismo criterio que el log de routing por dataset del DatasetWriter.
    const writerTarget = process.env.WAREHOUSE_WRITER_URL ?? process.env.ML_RUNNER_URL ?? '(ninguna)';
    const writerVia = process.env.WAREHOUSE_WRITER_URL
      ? 'WAREHOUSE_WRITER_URL'
      : (process.env.ML_RUNNER_URL ? '⚠️ ML_RUNNER_URL (fallback — NO sirve /lakehouse/*)' : '❌ sin configurar');
    workerLogger.info({ writerTarget, writerVia }, `🏭 Warehouse writer: ${writerTarget} (${writerVia})`);
    console.log(`🏭 Warehouse writer: ${writerTarget}\n   via ${writerVia}\n`);

    const dbHealth = await workerDb.healthCheck();
    if (!dbHealth.alive) throw new Error('Worker DB pool unhealthy');
    workerLogger.info({ poolSize: dbHealth.totalCount }, 'Worker DB pool healthy (direct pg)');

    if (!CONFIG.DISABLE_METRICS) {
      metricsCollectionCleanup = startMetricsCollection(CONFIG.METRICS_INTERVAL_MS);
    }

    // ── WEBHOOK WORKERS ── (v6.0: Shopify removed)
    console.log('\n📥 Starting Webhook Workers...');
    workers.push(startOutlookWebhookWorker());
    workers.push(startRestapiWebhooksWorker());

    // ═══════════════════════════════════════════════════════════════════════
    // ⛔⛔⛔ C·6 · EL TUBO DE INGESTA, SUPRIMIDO (2026-08-16)
    // ═══════════════════════════════════════════════════════════════════════
    //
    // Aquí arrancaban los polling workers (oracle, mysql, postgresql, sqlserver,
    // dynamodb, excel, azure, s3, hubspot) y el scheduler que les daba trabajo.
    // **Ya no.** La ingesta entra por la PUERTA, como una escritura más:
    //
    //     CREATE CONNECTION …                       (C·2)
    //     SHOW SCHEMAS/TABLES IN <conexión>         (C·4)
    //     CREATE TABLE t AS SELECT * FROM <conn>.…  (C·5 · copia)
    //     CREATE TABLE t LIKE <conn>.…              (C·5 · sólo estructura)
    //
    // ── POR QUÉ SE SUPRIME Y NO SE APAGA CON UN FLAG ───────────────────────
    //
    // Un flag deja creer que volver a encenderlo funciona. **No funciona**: el camino
    // de escritura del tubo pide a Lakekeeper un warehouse por inquilino que dejó de
    // existir con el modelo *pool* (migración `20261274`). Lleva roto desde el
    // ~2026-08-11. Encenderlo otra vez no ingiere: **produce fantasmas**.
    //
    // ── ⭐⭐⭐ Y NO ESTABA DORMIDO: ESTABA FALLANDO ─────────────────────────
    //
    // Medido en `c6-0-medir-el-tubo.ts`: 55 datasets con datos —el último del 11-ago—
    // y **7 fantasmas** (0 filas, sin namespace), **el último del 16-ago**. El último
    // fallo era MÁS RECIENTE que la última escritura buena. Cada intento ocupaba un
    // nombre, dejaba una fila que nadie reconciliaba, y le enseñaba al usuario un
    // dataset vacío como si la ingesta hubiera funcionado.
    //
    // ── LO QUE SE PIERDE, DICHO SIN ADORNOS ────────────────────────────────
    //
    // · **El incremental**: cursor, estrategia, upsert, checkpoint y programación. Son
    //   UNA cosa, no cinco — y **nunca funcionó**: `cdc_syncs` y `cdc_sync_runs` están
    //   a CERO. No se pierde una capacidad; se hereda una deuda con el alcance medido.
    // · **8 orígenes** (mysql, oracle, sqlserver, s3, azure, dynamo, hubspot, excel).
    //   ⚠️ Ninguno ha escrito nunca: los 55 datasets con datos son TODOS de postgres.
    //
    // Censo completo: `docs/architecture/ingesta-c6-medida-del-tubo.md`.
    // El trinquete que impide que vuelva: `npm run check:sin-tubo`.
    // ═══════════════════════════════════════════════════════════════════════
    workerLogger.info(
      'ingesta: el tubo de polling está SUPRIMIDO (C·6) — entra por la puerta, ver docs/architecture/ingesta-c6-medida-del-tubo.md',
    );

    // ── CLOUD API WORKERS ──
    // v5.0: HubSpot migrated out of this section into the polling pipeline.
    // This block remains for any future cloud-api-only workers (currently empty).
    if (cloudApiWorkers.length === 0) workerLogger.info('No cloud API workers enabled');

    // ⛔⛔ C·6 · EL SCHEDULER DEL TUBO, SUPRIMIDO. Era quien buscaba syncs
    // «vencidos» y los encolaba por servicio. Sin él nadie encola, y sin los
    // workers nadie consumiría — pero dejarlo vivo habría seguido produciendo
    // fantasmas contra un camino de escritura roto.

    // ── INTELLIGENCE WORKERS ──
    console.log('\n🧠 Starting Intelligence Workers...');
    workers.push(createPersistenceWorker());
    workers.push(startDataIngestionWorker());
    workers.push(startWorkflowExecutionWorker());
    workers.push(startCanvasExecutionWorker());
    workers.push(startActionTypeExecutionWorker());

    // ── POSITION RESOLUTION WORKER (v4.3) ── // no borrar
    // if (CONFIG.ENABLE_POSITION_RESOLUTION) { // no borrar
    //   console.log('\n📡 Starting Position Resolution Worker...'); // no borrar
    //   try { // no borrar
    //     await startPositionResolutionWorker(); // no borrar
    //     positionResolutionRunning = true; // no borrar
    //     workerLogger.info('Position Resolution Worker started'); // no borrar
    //   } catch (err: any) { // no borrar
    //     workerLogger.error({ error: err.message }, 'Failed to start Position Resolution Worker'); // no borrar
    //   } // no borrar
    // } // no borrar

    // ── NEO4J SYNC WORKER — REMOVED (v12.0: Supabase-native) ──

    // ── DIGITAL TWIN WORKER (v8.0 — Supabase-native) ──
    if (CONFIG.ENABLE_DIGITAL_TWIN) {
      console.log('\n🧬 Starting Digital Twin Worker...');
      try {
        digitalTwinWorkerInstance = startDigitalTwinWorker();
        workerLogger.info('Digital Twin Worker started (neural graph architect)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Digital Twin Worker');
      }
    }

    // ── NET SYNC LISTENER — REMOVED (v12.0: no Neo4j sync needed) ──

    // ── 🏋️ STUDIO WORKERS (v8.0 + v9.0) ──
    console.log('\n🏋️  Starting Studio Workers...');
    if (CONFIG.ENABLE_STUDIO_DIGEST) {
      try {
        studioDigestWorkerInstance = startDigestWorker();
        workerLogger.info('Studio Digest Worker started (data analysis for purpose engine)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Studio Digest Worker');
      }
    }
    if (CONFIG.ENABLE_STUDIO_PAIRS) {
      try {
        studioPairWorkerInstance = startPairGenerationWorker();
        workerLogger.info('Studio Training Pair Worker started (fine-tuning data generation)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Studio Training Pair Worker');
      }
    }
    if (CONFIG.ENABLE_TRAINING_STATUS) {
      try {
        trainingStatusWorkerInstance = startTrainingStatusWorker();
        await startPollingSchedule();
        workerLogger.info('Studio Training Status Worker started (fine-tuning job monitor, polls every 30s)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Studio Training Status Worker');
      }
    }



    // ── GRAPH IMPORT WORKER ──
    if (CONFIG.ENABLE_GRAPH_IMPORT) {
      console.log('\n📦 Starting Graph Import Worker...');
      try {
        graphImportWorkerInstance = startGraphImportWorker();
        workerLogger.info('Graph Import Worker started (schema → explorer pipeline)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Graph Import Worker');
      }
    }

    // ── ML TRAINING WORKER (PR3) ──
    if (CONFIG.ENABLE_ML_TRAINING) {
      console.log('\n🧪 Starting ML Training Worker...');
      try {
        mlTrainingWorkerInstance = startMLTrainingWorker();
        workerLogger.info('ML Training Worker started (mock runner — PR3)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start ML Training Worker');
      }
    }

    // ── PIPELINE DEPLOY WORKER (Phase A) ──
    console.log('\n🚀 Starting Pipeline Deploy Worker...');
    try {
      pipelineDeployWorkerInstance = startDeployWorker();
      workerLogger.info('Pipeline Deploy Worker started (Phase A — stub materialiser)');
    } catch (err: any) {
      workerLogger.error({ error: err.message }, 'Failed to start Pipeline Deploy Worker');
    }

    // ── TABLE EXPORT WORKER (execution engine) ──
    if (CONFIG.ENABLE_TABLE_EXPORT) {
      console.log('\n📤 Starting Table Export Worker...');
      try {
        tableExportWorkerInstance = startTableExportWorker();
        workerLogger.info('Table Export Worker started (dataset → external table via JDBC)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Table Export Worker');
      }
    }

    // ── SCHEDULE RUN WORKER (execution engine) ──
    if (CONFIG.ENABLE_SCHEDULE_WORKER) {
      console.log('\n🗓️  Starting Schedule Run Worker...');
      try {
        scheduleRunWorkerInstance = startScheduleRunWorker();
        workerLogger.info('Schedule Run Worker started (schedule build orchestration)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Schedule Run Worker');
      }
    }

    // ── SCHEDULE UPDATE POLLER (fires update-triggered schedules on data commits) ──
    if (CONFIG.ENABLE_SCHEDULE_UPDATE_POLLER) {
      console.log('\n🔔 Starting Schedule Update Poller...');
      try {
        startScheduleUpdatePoller();
        workerLogger.info('Schedule Update Poller started (update triggers, 1-min tick)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Schedule Update Poller');
      }
    }

    // ⛔⛔ C·6 · EL MOTOR CDC, SUPRIMIDO. Nunca se ejecutó: `cdc_syncs` y
    // `cdc_sync_runs` están a CERO. No es código poco usado, es código SIN USAR —
    // y mantenerlo arrancando daba exactamente la impresión contraria.

    // ── DATASPACE SYNC (Fase 3) ──
    if (CONFIG.ENABLE_DATASPACE_SYNC) {
      console.log('\n🛰️ Starting Dataspace Sync Worker...');
      try {
        edcSyncWorkerInstance = startEdcSyncWorker();
        workerLogger.info('Dataspace Sync Worker started (EDC transfer state machine)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Dataspace Sync Worker');
      }
    }

    // ── LAKEHOUSE SNAPSHOT RETENTION (R·3) ──
    if (CONFIG.ENABLE_LAKEHOUSE_RETENTION) {
      console.log('\n🗄️ Starting Lakehouse Snapshot Retention...');
      try {
        startRetentionScheduler(
          CONFIG.LAKEHOUSE_RETENTION_CRON,
          CONFIG.LAKEHOUSE_RETENTION_APPLY,
        );
        workerLogger.info(
          { apply: CONFIG.LAKEHOUSE_RETENTION_APPLY },
          'Lakehouse Snapshot Retention started',
        );
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start Lakehouse Snapshot Retention');
      }
    }

    // ── JOP · RATIFY (reconciliación del control-plane) ──
    if (CONFIG.ENABLE_LAKEHOUSE_RATIFY) {
      console.log('\n⚖️ Starting JOP Ratify Reconciler...');
      try {
        startRatifyScheduler(CONFIG.LAKEHOUSE_RATIFY_CRON, CONFIG.LAKEHOUSE_RATIFY_APPLY);
        workerLogger.info(
          { apply: CONFIG.LAKEHOUSE_RATIFY_APPLY },
          'JOP Ratify Reconciler started',
        );
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start JOP Ratify Reconciler');
      }
    }

    // ── N·2c · RECONCILIAR row_count (copia → proyección) ──
    if (CONFIG.ENABLE_LAKEHOUSE_RECONCILE) {
      console.log('\n📐 Starting row_count Reconciler...');
      try {
        startReconcileScheduler(CONFIG.LAKEHOUSE_RECONCILE_CRON, CONFIG.LAKEHOUSE_RECONCILE_APPLY);
        workerLogger.info({ apply: CONFIG.LAKEHOUSE_RECONCILE_APPLY }, 'row_count Reconciler started');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start row_count Reconciler');
      }
    }

    // ── C2·2 · BARRIDO DE USO (hecho → proyección) ──
    // El hecho lo escribe la puerta en caliente; la proyección se calcula aquí,
    // en frío. Sin dry-run a propósito: no muta dato ni catálogo, sólo recomputa
    // una derivada idempotente.
    if (CONFIG.ENABLE_USAGE_ROLLUP) {
      console.log('\n📊 Starting usage rollup...');
      try {
        startUsageRollupScheduler(CONFIG.USAGE_ROLLUP_CRON);
        workerLogger.info({ cron: CONFIG.USAGE_ROLLUP_CRON }, 'usage rollup started');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start usage rollup');
      }
    }

    // ── ESPACIO POR ORGANIZACIÓN (F1) ──
    // Idempotente y tolerante: un fallo de Cloudflare no detiene el barrido ni
    // rompe nada — una organización sin espacio propio no está rota, sus tablas
    // viven donde han vivido siempre.
    if (CONFIG.ENABLE_TENANT_BUCKET_RECONCILE) {
      console.log('\nStarting tenant bucket reconcile...');
      try {
        startTenantBucketScheduler(CONFIG.TENANT_BUCKET_RECONCILE_CRON);
        workerLogger.info({ cron: CONFIG.TENANT_BUCKET_RECONCILE_CRON }, 'tenant bucket reconcile started');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start tenant bucket reconcile');
      }

      // El disparo INMEDIATO (segundos, no 6h) — el webhook de Clerk encola
      // aquí justo tras crear la fila en `workspaces`. El cron de arriba se
      // queda como reparador para los jobs que agoten sus reintentos. Mismo
      // flag: son las dos mitades de la misma funcionalidad.
      console.log('\nStarting tenant provisioning worker (immediate)...');
      try {
        tenantProvisioningWorkerInstance = startTenantProvisioningWorker();
        workerLogger.info('tenant provisioning worker started');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, 'Failed to start tenant provisioning worker');
      }
    }

    // ── SYSTEM WORKERS ──
    console.log('\n⚙️  Starting System Workers...');
    workers.push(createBusinessProfileWorker());

    // ── SUMMARY ──
    const totalWorkers = workers.length + pollingWorkers.length + cloudApiWorkers.length
      // + (positionResolutionRunning ? 1 : 0) // no borrar
      + (digitalTwinWorkerInstance ? 1 : 0)
      + (reactiveEngineRunning ? 1 : 0)
      + (studioDigestWorkerInstance ? 1 : 0) + (studioPairWorkerInstance ? 1 : 0) + (trainingStatusWorkerInstance ? 1 : 0)
      + (graphImportWorkerInstance ? 1 : 0)
      + (mlTrainingWorkerInstance ? 1 : 0);
    console.log('\n' + '='.repeat(60));
    workerLogger.info({
      webhookWorkers: workers.length, pollingWorkers: pollingWorkers.length,
      cloudApiWorkers: cloudApiWorkers.length,
      // positionResolution: positionResolutionRunning ? 1 : 0, // no borrar
      digitalTwin: digitalTwinWorkerInstance ? 1 : 0,
      reactiveEngine: reactiveEngineRunning ? 1 : 0,
      studioDigest: studioDigestWorkerInstance ? 1 : 0,
      studioPairs: studioPairWorkerInstance ? 1 : 0,
      trainingStatus: trainingStatusWorkerInstance ? 1 : 0,
      graphImport: graphImportWorkerInstance ? 1 : 0,
      mlTraining: mlTrainingWorkerInstance ? 1 : 0,
      total: totalWorkers,
    }, 'All workers started successfully');

    if (!CONFIG.DISABLE_STATUS_CHECK) {
      statusIntervalId = setInterval(() => {
        workerLogger.info({
          webhook: workers.length, polling: pollingWorkers.length,
          cloudApi: cloudApiWorkers.length,
          // positionResolution: positionResolutionRunning ? 'active' : 'disabled', // no borrar
          digitalTwin: digitalTwinWorkerInstance ? 'active' : 'disabled',
          reactive: reactiveEngineRunning ? 'active' : 'disabled',
          studioDigest: studioDigestWorkerInstance ? 'active' : 'disabled',
          studioPairs: studioPairWorkerInstance ? 'active' : 'disabled',
          trainingStatus: trainingStatusWorkerInstance ? 'active' : 'disabled',
          graphImport: graphImportWorkerInstance ? 'active' : 'disabled',
          mlTraining: mlTrainingWorkerInstance ? 'active' : 'disabled',
          timestamp: new Date().toISOString(),
        }, 'Workers heartbeat');
      }, CONFIG.STATUS_CHECK_INTERVAL_MS);
    }

  } catch (error) {
    workerLogger.error({ error: error instanceof Error ? error.message : String(error) }, 'Failed to start workers');
    await shutdown();
    process.exit(1);
  }
}

// ============================================================================
// SHUTDOWN
// ============================================================================

async function shutdown(): Promise<void> {
  workerLogger.info('Shutting down workers...');
  try {
    if (statusIntervalId) { clearInterval(statusIntervalId); statusIntervalId = null; }
    if (metricsCollectionCleanup) metricsCollectionCleanup();
    // ⛔ C·6 · no hay scheduler que parar: el tubo está suprimido.

 

    // Studio Workers (v8.0)
    if (studioDigestWorkerInstance) {
      workerLogger.info('Shutting down Studio Digest Worker...');
      await stopDigestWorker();
      studioDigestWorkerInstance = null;
      workerLogger.info('Studio Digest Worker stopped');
    }
    if (studioPairWorkerInstance) {
      workerLogger.info('Shutting down Studio Training Pair Worker...');
      await stopPairGenerationWorker();
      studioPairWorkerInstance = null;
      workerLogger.info('Studio Training Pair Worker stopped');
    }

    // Training Status Worker (v9.0)
    if (trainingStatusWorkerInstance) {
      workerLogger.info('Shutting down Studio Training Status Worker...');
      await stopTrainingStatusWorker();
      trainingStatusWorkerInstance = null;
      workerLogger.info('Studio Training Status Worker stopped');
    }

    // Graph Import Worker
    if (graphImportWorkerInstance) {
      workerLogger.info('Shutting down Graph Import Worker...');
      stopGraphImportWorker();
      graphImportWorkerInstance = null;
      workerLogger.info('Graph Import Worker stopped');
    }

    // ML Training Worker (PR3)
    if (mlTrainingWorkerInstance) {
      workerLogger.info('Shutting down ML Training Worker...');
      await stopMLTrainingWorker();
      mlTrainingWorkerInstance = null;
      workerLogger.info('ML Training Worker stopped');
    }

    // Pipeline Deploy Worker (Phase A)
    if (pipelineDeployWorkerInstance) {
      workerLogger.info('Shutting down Pipeline Deploy Worker...');
      await stopDeployWorker();
      pipelineDeployWorkerInstance = null;
      workerLogger.info('Pipeline Deploy Worker stopped');
    }

    // Tenant Provisioning Worker (immediate onboarding)
    if (tenantProvisioningWorkerInstance) {
      workerLogger.info('Shutting down Tenant Provisioning Worker...');
      await stopTenantProvisioningWorker(tenantProvisioningWorkerInstance);
      tenantProvisioningWorkerInstance = null;
      workerLogger.info('Tenant Provisioning Worker stopped');
    }

    // Table Export Worker (execution engine)
    if (tableExportWorkerInstance) {
      workerLogger.info('Shutting down Table Export Worker...');
      await stopTableExportWorker(tableExportWorkerInstance);
      tableExportWorkerInstance = null;
      workerLogger.info('Table Export Worker stopped');
    }

    // Schedule Run Worker (execution engine)
    if (scheduleRunWorkerInstance) {
      workerLogger.info('Shutting down Schedule Run Worker...');
      await stopScheduleRunWorker();
      scheduleRunWorkerInstance = null;
      workerLogger.info('Schedule Run Worker stopped');
    }

    // Schedule Update Poller
    if (CONFIG.ENABLE_SCHEDULE_UPDATE_POLLER) {
      stopScheduleUpdatePoller();
      workerLogger.info('Schedule Update Poller stopped');
    }

    // ⛔ C·6 · no hay motor CDC que apagar: está suprimido.

    // Dataspace Sync (Fase 3)
    if (edcSyncWorkerInstance) {
      workerLogger.info('Shutting down Dataspace Sync Worker...');
      await stopEdcSyncWorker(edcSyncWorkerInstance);
      edcSyncWorkerInstance = null;
      workerLogger.info('Dataspace Sync Worker stopped');
    }

    // Lakehouse Snapshot Retention (R·3)
    if (CONFIG.ENABLE_LAKEHOUSE_RETENTION) {
      workerLogger.info('Shutting down Lakehouse Snapshot Retention...');
      stopRetentionScheduler();
      workerLogger.info('Lakehouse Snapshot Retention stopped');
    }

    // JOP · Ratify (reconciliación del control-plane)
    if (CONFIG.ENABLE_LAKEHOUSE_RATIFY) {
      workerLogger.info('Shutting down JOP Ratify Reconciler...');
      stopRatifyScheduler();
      workerLogger.info('JOP Ratify Reconciler stopped');
    }

    // N·2c · Reconciliador de row_count
    if (CONFIG.ENABLE_LAKEHOUSE_RECONCILE) {
      workerLogger.info('Shutting down row_count Reconciler...');
      stopReconcileScheduler();
      workerLogger.info('row_count Reconciler stopped');
    }

    // C2·2 · Barrido de uso
    if (CONFIG.ENABLE_USAGE_ROLLUP) {
      workerLogger.info('Shutting down usage rollup...');
      stopUsageRollupScheduler();
      workerLogger.info('usage rollup stopped');
    }

    if (CONFIG.ENABLE_TENANT_BUCKET_RECONCILE) {
      workerLogger.info('Shutting down tenant bucket reconcile...');
      stopTenantBucketScheduler();
      workerLogger.info('tenant bucket reconcile stopped');
    }

    // Digital Twin Worker (v8.0)
    if (digitalTwinWorkerInstance) {
      workerLogger.info('Shutting down Digital Twin Worker...');
      await stopDigitalTwinWorker(digitalTwinWorkerInstance);
      digitalTwinWorkerInstance = null;
      workerLogger.info('Digital Twin Worker stopped');
    }

    // Networker Worker — deprecated

    // Position Resolution Worker (v4.3) // no borrar
    // if (positionResolutionRunning) { // no borrar
    //   workerLogger.info('Shutting down Position Resolution Worker...'); // no borrar
    //   await stopPositionResolutionWorker(); // no borrar
    //   positionResolutionRunning = false; // no borrar
    //   workerLogger.info('Position Resolution Worker stopped'); // no borrar
    // } // no borrar

    // Cloud API workers
    for (const w of cloudApiWorkers) {
      workerLogger.info({ queue: w.name }, 'Closing cloud API worker...');
      await w.close();
    }

    // Polling workers
    for (const w of pollingWorkers) {
      if (typeof w.stop === 'function') await w.stop();
      else if (typeof w.close === 'function') await w.close();
    }

    // Core workers (v6.0: shopify webhook worker removed)
    await Promise.all(workers.map(async (worker) => {
      if (worker.name.includes('persistence')) await shutdownPersistenceWorker(worker);
      else await worker.close();
      workerLogger.info({ queue: worker.name }, 'Worker closed');
    }));

    await closeAllQueues();
    // ⛔ C·6 · sin polling workers no hay colas del tubo abiertas que cerrar.

    await workerDb.shutdown();
    workerLogger.info('Worker DB pool drained');

    await closeNeo4jDriver();

    await closeRedisConnection();
    workerLogger.info('All workers shut down successfully');
  } catch (error) {
    workerLogger.error({ error: error instanceof Error ? error.message : String(error) }, 'Error during shutdown');
  }
}

// ============================================================================
// SIGNALS
// ============================================================================

process.on('SIGTERM', async () => { workerLogger.info('SIGTERM received'); await shutdown(); process.exit(0); });
process.on('SIGINT', async () => { workerLogger.info('SIGINT received'); await shutdown(); process.exit(0); });

// ============================================================================
// START
// ============================================================================

console.log('\n' + '='.repeat(60));
console.log('🚀 Starting Node Worker Cluster v10.0');
console.log('='.repeat(60));
console.log('\nWebhook Workers:');
console.log('   - Outlook');
console.log('\nPolling Workers (if enabled):');
console.log(`   - Oracle:     ${CONFIG.ENABLE_ORACLE_POLLING ? '✅' : '❌'}`);
console.log(`   - MySQL:      ${CONFIG.ENABLE_MYSQL_POLLING ? '✅' : '❌'}`);
console.log(`   - PostgreSQL: ${CONFIG.ENABLE_POSTGRESQL_POLLING ? '✅' : '❌'}`);
console.log(`   - SQL Server: ${CONFIG.ENABLE_SQLSERVER_POLLING ? '✅' : '❌'}`);
console.log(`   - DynamoDB:   ${CONFIG.ENABLE_DYNAMODB_POLLING ? '✅' : '❌'}`);
console.log(`   - Excel:      ${CONFIG.ENABLE_EXCEL_POLLING ? '✅' : '❌'}`);
console.log(`   - Azure:      ${CONFIG.ENABLE_AZURE_POLLING ? '✅' : '❌'}`);
console.log(`   - Amazon S3:  ${CONFIG.ENABLE_S3_POLLING ? '✅' : '❌'}`);
console.log('\nCloud API Workers:');
console.log(`   - HubSpot:    ${CONFIG.ENABLE_HUBSPOT_WORKER ? '✅' : '❌'}`);
console.log('\nIntelligence:');
console.log('   - Data Ingestion (Palantir)');
console.log('   - Workflow Execution');
console.log(`\n🔬 Entity Extraction:   ❌ (deprecated — objects sync from datasets)`);
// console.log(`📡 Position Resolution: ${CONFIG.ENABLE_POSITION_RESOLUTION ? '✅' : '❌'}`); // no borrar
console.log(`🕸️  Networker:           ❌ (deprecated — sync goes direct to Neo4j)`);
console.log(`🔵 Neo4j Sync:          ${CONFIG.ENABLE_NEO4J_SYNC ? '✅ (graph materialization)' : '❌ (NEO4J_URI not set)'}`);
console.log(`🧬 Digital Twin:        ${CONFIG.ENABLE_DIGITAL_TWIN ? '✅ (neural graph architect)' : '❌ (NEO4J_URI not set)'}`);
console.log(`📡 Net Sync Listener:   ${CONFIG.ENABLE_NET_SYNC_LISTENER ? '✅ (PG LISTEN/NOTIFY → twin sync)' : '❌ (NEO4J_URI not set)'}`);
console.log(`🔄 Reactive Engine:     ${CONFIG.ENABLE_REACTIVE ? '✅ (computed properties, cascading)' : '❌'}`);
console.log(`\n🏋️  Studio Digest:       ${CONFIG.ENABLE_STUDIO_DIGEST ? '✅ (data analysis for purpose engine)' : '❌'}`);
console.log(`🏋️  Studio Pairs:        ${CONFIG.ENABLE_STUDIO_PAIRS ? '✅ (training pair generation)' : '❌'}`);
console.log(`🏋️  Training Status:     ${CONFIG.ENABLE_TRAINING_STATUS ? '✅ (fine-tuning job monitor, polls every 30s)' : '❌'}`);
console.log(`📦 Graph Import:        ${CONFIG.ENABLE_GRAPH_IMPORT ? '✅ (schema → explorer pipeline)' : '❌'}`);
console.log(`🧪 ML Training:         ${CONFIG.ENABLE_ML_TRAINING ? `✅ (${(process.env.ML_RUNNER ?? 'mock').toLowerCase()} runner)` : '❌'}`);
console.log('\nSystem:');
console.log('   - Persistence, Profile Sync');
console.log(`\n⏰ Polling Scheduler: ${CONFIG.ENABLE_POLLING_SCHEDULER ? '✅' : '❌'}`);
console.log('\nPress Ctrl+C to stop\n');

startWorkers().catch(async (error) => {
  workerLogger.error({ error }, 'Failed to start workers');
  await shutdown();
  process.exit(1);
});