// scripts/start-workers.ts
/**
 * Worker Process Launcher - UNIFIED
 *
 * v6.0: Ciro Intelligence Workers — consciousness loop, action executor, intent evolution
 * v5.0: Replaced Brain/NodeWorker/DataNodeWorker with Neo4j Sync Worker (graph materialization)
 * v4.6: Added Excel + Azure polling workers (Microsoft Graph / CosmosDB)
 * v4.4: Added Networker Worker (per-object-type neural net generation)
 * v4.3: Added Position Resolution Worker (real-time object tracking pipeline)
 * v4.2: Added Object Population Worker (extract object instances from datasets)
 * v4.1: Added Entity Extraction Worker (semantic model auto-detect)
 * v4.0: Added Reactive Computation Engine (Phase 2 — living graph)
 * v3.0: Added Cortex Pipeline Worker (AI-driven reactive intelligence)
 * v2.5: Added workerDb pool lifecycle (healthCheck on start, shutdown on exit)
 * v2.4: Added Notion + Drive OAuth content service workers
 * v2.3: Added Cloudflare, HubSpot, Figma cloud API workers
 */

import { Worker } from 'bullmq';

// ============================================================================
// WEBHOOK WORKERS
// ============================================================================
import { createShopifyWebhookWorker, shutdownShopifyWebhookWorker } from '../lib/workers/shopify-webhook-worker';
import { createSlackWebhookWorker } from '../lib/workers/slack-webhook-worker';
import { startGmailWebhookWorker } from '../lib/workers/gmail-webhook-worker';
import { startOutlookWebhookWorker } from '../lib/workers/outlook-webhook-worker';
import { createMetaWebhookWorker, shutdownMetaWebhookWorker } from '../lib/workers/meta-webhook-worker';

// ============================================================================
// POLLING WORKERS (Databases)
// ============================================================================
import {
  createOraclePollingWorker, createMySQLPollingWorker, createPostgreSQLPollingWorker,
  createSupabasePollingWorker, createSQLServerPollingWorker, createDynamoDBPollingWorker,
} from '../lib/workers/polling';
import { createBoxPollingWorker } from '../lib/workers/polling/box-polling-worker';

// 🆕 v4.6: Microsoft services
import { createExcelPollingWorker } from '../lib/workers/polling/excel-polling-worker';
import { createAzurePollingWorker } from '../lib/workers/polling/azure-polling-worker';

// ============================================================================
// CLOUD API WORKERS
// ============================================================================
import { default as startCloudflareWorker } from '../lib/workers/cloudflare-worker';
import { default as startHubSpotWorker } from '../lib/workers/hubspot-worker';
import { default as startFigmaWorker } from '../lib/workers/figma-worker';

// ============================================================================
// OAUTH CONTENT SERVICE WORKERS
// ============================================================================
import { default as startNotionWorker } from '../lib/workers/notion-worker';
import { default as startDriveWorker } from '../lib/workers/drive-worker';

// ============================================================================
// INTELLIGENCE & SYSTEM WORKERS
// ============================================================================
import { createPersistenceWorker, shutdownPersistenceWorker } from '../lib/workers/persistence-worker';
import { startDataIngestionWorker as createOpportunityWorker } from '../lib/workers/opportunity-worker';
import { createBusinessProfileWorker } from '../lib/workers/business-profile-worker';
import { startOrchestratorWorker } from '../lib/workers/orchestrator-worker';
import { startWorkflowExecutionWorker } from '../lib/workers/execution-worker';
import { startDataIngestionWorker } from '../lib/workers/data-ingestion-worker';

// ============================================================================
// 🧠 CORTEX PIPELINE (v3.0)
// ============================================================================
import { default as startPipelineWorker, stopPipelineWorker } from '../lib/workers/pipeline-worker';

// ============================================================================
// 🔬 ENTITY EXTRACTION (v4.1)
// ============================================================================
import {
  startEntityExtractionWorker,
  stopEntityExtractionWorker,
} from '../lib/workers/entity-extraction-worker';

// ============================================================================
// 🏭 OBJECT POPULATION (v4.2)
// ============================================================================
import {
  startObjectPopulationWorker,
  stopObjectPopulationWorker,
} from '../lib/workers/object-population-worker';

// ============================================================================
// 📡 POSITION RESOLUTION (v4.3) — Real-time object tracking
// ============================================================================
// import { // no borrar
//   startPositionResolutionWorker, // no borrar
//   stopPositionResolutionWorker, // no borrar
// } from '../lib/workers/position-resolution-worker'; // no borrar

// ============================================================================
// 🕸️ NETWORKER (v4.4) — Per-object-type neural net
// ============================================================================
import {
  startNetworkerWorker,
  stopNetworkerWorker,
} from '../lib/workers/networker';

// ============================================================================
// 🔵 NEO4J SYNC (v5.0) — Net → Neo4j Aura graph materialization
// ============================================================================
import {
  startNeo4jSyncWorker,
  stopNeo4jSyncWorker,
} from '../lib/workers/neo4j-sync';

// ============================================================================
// 🧬 DIGITAL TWIN (v5.1) — Neural graph architect (Neo4j native)
// ============================================================================
import {
  startDigitalTwinWorker,
  stopDigitalTwinWorker,
} from '../lib/workers/digital-twin';

// ============================================================================
// 🤖 CIRO INTELLIGENCE (v6.0) — Consciousness, Actions, Intent Evolution
// ============================================================================
import {
  startConsciousnessWorker,
  stopConsciousnessWorker,
} from '../lib/workers/consciousness-loop';

import {
  startActionExecutorWorker,
  stopActionExecutorWorker,
} from '../lib/workers/action-executor';

import {
  startIntentEvolutionWorker,
  stopIntentEvolutionWorker,
} from '../lib/workers/intent-evolution';

// ============================================================================
// 🔄 REACTIVE COMPUTATION ENGINE (v4.0)
// ============================================================================
import { startReactiveEngine, stopReactiveEngine } from '../lib/reactive/engine';

// ============================================================================
// POLLING SCHEDULER
// ============================================================================
import { startPollingScheduler, stopPollingScheduler } from '../lib/workers/polling/polling-scheduler';

// ============================================================================
// INFRASTRUCTURE
// ============================================================================
import { closeAllQueues } from '../lib/queues/definitions';
import { closeAllPollingQueues } from '../lib/queues/polling-definitions';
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
  ENABLE_SUPABASE_POLLING: process.env.ENABLE_SUPABASE_POLLING === 'true',
  ENABLE_DYNAMODB_POLLING: process.env.ENABLE_DYNAMODB_POLLING === 'true',
  ENABLE_BOX_POLLING: process.env.ENABLE_BOX_POLLING === 'true',

  // 🆕 v4.6: Microsoft polling workers
  ENABLE_EXCEL_POLLING: process.env.ENABLE_EXCEL_POLLING === 'true',
  ENABLE_AZURE_POLLING: process.env.ENABLE_AZURE_POLLING === 'true',

  // Cloud API workers (ON by default)
  ENABLE_CLOUDFLARE_WORKER: process.env.ENABLE_CLOUDFLARE_WORKER !== 'false',
  ENABLE_HUBSPOT_WORKER: process.env.ENABLE_HUBSPOT_WORKER !== 'false',
  ENABLE_FIGMA_WORKER: process.env.ENABLE_FIGMA_WORKER !== 'false',

  // OAuth content service workers (ON by default)
  ENABLE_NOTION_WORKER: process.env.ENABLE_NOTION_WORKER !== 'false',
  ENABLE_DRIVE_WORKER: process.env.ENABLE_DRIVE_WORKER !== 'false',

  // 🧠 Cortex Pipeline (ON by default)
  ENABLE_PIPELINE: process.env.ENABLE_PIPELINE !== 'false',

  // 🔬 Entity Extraction (ON by default)
  ENABLE_ENTITY_EXTRACTION: process.env.ENABLE_ENTITY_EXTRACTION !== 'false',

  // 🏭 Object Population (ON by default)
  ENABLE_OBJECT_POPULATION: process.env.ENABLE_OBJECT_POPULATION !== 'false',

  // 📡 Position Resolution (ON by default — real-time tracking pipeline)
  // ENABLE_POSITION_RESOLUTION: process.env.ENABLE_POSITION_RESOLUTION !== 'false', // no borrar

  // 🕸️ Networker (ON by default — neural net per object type)
  ENABLE_NETWORKER: process.env.ENABLE_NETWORKER !== 'false',

  // 🔵 Neo4j Sync (ON if NEO4J_URI is set — graph materialization)
  ENABLE_NEO4J_SYNC: !!process.env.NEO4J_URI,

  // 🧬 Digital Twin (ON if NEO4J_URI is set — neural graph architect)
  ENABLE_DIGITAL_TWIN: !!process.env.NEO4J_URI,

  // 🔄 Reactive Computation Engine (ON by default)
  ENABLE_REACTIVE: process.env.ENABLE_REACTIVE !== 'false',

  // 🤖 Ciro Intelligence Workers (ON by default — consciousness, actions, intent)
  ENABLE_CIRO_CONSCIOUSNESS: process.env.ENABLE_CIRO_CONSCIOUSNESS !== 'false',
  ENABLE_CIRO_ACTIONS: process.env.ENABLE_CIRO_ACTIONS !== 'false',
  ENABLE_CIRO_INTENT: process.env.ENABLE_CIRO_INTENT !== 'false',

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
const oauthContentWorkers: Worker[] = [];
let pipelineWorkerInstance: Worker | null = null;
let entityExtractionWorkerInstance: Worker | null = null;
let objectPopulationWorkerInstance: Worker | null = null;
let networkerWorkerInstance: Worker | null = null;
let neo4jSyncWorkerInstance: Worker | null = null;
let digitalTwinWorkerInstance: Worker | null = null;
let consciousnessWorkerInstance: Worker | null = null;
let actionExecutorWorkerInstance: Worker | null = null;
let intentEvolutionWorkerInstance: Worker | null = null;
// let positionResolutionRunning = false; // no borrar
let reactiveEngineRunning = false;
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
    workerLogger.info('✅ Redis connection healthy');

    const dbHealth = await workerDb.healthCheck();
    if (!dbHealth.alive) throw new Error('Worker DB pool unhealthy — check SUPABASE_DB_URL');
    workerLogger.info({ poolSize: dbHealth.totalCount }, '✅ Worker DB pool healthy (direct pg)');

    if (!CONFIG.DISABLE_METRICS) {
      metricsCollectionCleanup = startMetricsCollection(CONFIG.METRICS_INTERVAL_MS);
    }

    // ── WEBHOOK WORKERS ──
    console.log('\n📥 Starting Webhook Workers...');
    workers.push(createShopifyWebhookWorker());
    workers.push(createSlackWebhookWorker());
    workers.push(startGmailWebhookWorker());
    workers.push(startOutlookWebhookWorker());
    workers.push(createMetaWebhookWorker());

    // ── POLLING WORKERS (Databases) ──
    console.log('\n🔄 Starting Polling Workers...');
    if (CONFIG.ENABLE_ORACLE_POLLING) { const w = createOraclePollingWorker(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_MYSQL_POLLING) { const w = createMySQLPollingWorker(); w.start(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_POSTGRESQL_POLLING) { const w = createPostgreSQLPollingWorker(); w.start(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_SQLSERVER_POLLING) { const w = createSQLServerPollingWorker(); w.start(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_SUPABASE_POLLING) { const w = createSupabasePollingWorker(); w.start(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_DYNAMODB_POLLING) { const w = createDynamoDBPollingWorker(); w.start(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_BOX_POLLING) { const w = createBoxPollingWorker(); w.start(); pollingWorkers.push(w); }

    // 🆕 v4.6: Microsoft polling workers
    if (CONFIG.ENABLE_EXCEL_POLLING) { const w = createExcelPollingWorker(); w.start(); pollingWorkers.push(w); }
    if (CONFIG.ENABLE_AZURE_POLLING) { const w = createAzurePollingWorker(); w.start(); pollingWorkers.push(w); }

    if (pollingWorkers.length === 0) workerLogger.info('⏭️  No polling workers enabled');

    // ── CLOUD API WORKERS ──
    console.log('\n☁️  Starting Cloud API Workers...');
    if (CONFIG.ENABLE_CLOUDFLARE_WORKER) { workerLogger.info('Starting Cloudflare worker...'); cloudApiWorkers.push(startCloudflareWorker()); }
    if (CONFIG.ENABLE_HUBSPOT_WORKER) { workerLogger.info('Starting HubSpot worker...'); cloudApiWorkers.push(startHubSpotWorker()); }
    if (CONFIG.ENABLE_FIGMA_WORKER) { workerLogger.info('Starting Figma worker...'); cloudApiWorkers.push(startFigmaWorker()); }
    if (cloudApiWorkers.length === 0) workerLogger.info('⏭️  No cloud API workers enabled');

    // ── OAUTH CONTENT SERVICE WORKERS ──
    console.log('\n📝 Starting OAuth Content Service Workers...');
    if (CONFIG.ENABLE_NOTION_WORKER) { workerLogger.info('Starting Notion worker...'); oauthContentWorkers.push(startNotionWorker()); }
    if (CONFIG.ENABLE_DRIVE_WORKER) { workerLogger.info('Starting Drive worker...'); oauthContentWorkers.push(startDriveWorker()); }
    if (oauthContentWorkers.length === 0) workerLogger.info('⏭️  No OAuth content workers enabled');

    // ── POLLING SCHEDULER ──
    if (CONFIG.ENABLE_POLLING_SCHEDULER) {
      console.log('\n⏰ Starting Polling Scheduler...');
      startPollingScheduler(CONFIG.POLLING_SCHEDULER_CRON);
    }

    // ── INTELLIGENCE WORKERS ──
    console.log('\n🧠 Starting Intelligence Workers...');
    workers.push(createPersistenceWorker());
    workers.push(startDataIngestionWorker());
    workers.push(createOpportunityWorker());
    workers.push(startOrchestratorWorker());
    workers.push(startWorkflowExecutionWorker());

    // ── 🧠 CORTEX PIPELINE WORKER (v3.0) ──
    if (CONFIG.ENABLE_PIPELINE) {
      console.log('\n⚡ Starting Cortex Pipeline Worker...');
      try {
        pipelineWorkerInstance = startPipelineWorker();
        workerLogger.info('✅ Cortex Pipeline Worker started (AI-driven, event-reactive, Postgres LISTEN)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Cortex Pipeline Worker');
      }
    }

    // ── 🔬 ENTITY EXTRACTION WORKER (v4.1) ──
    if (CONFIG.ENABLE_ENTITY_EXTRACTION) {
      console.log('\n🔬 Starting Entity Extraction Worker...');
      try {
        entityExtractionWorkerInstance = startEntityExtractionWorker();
        workerLogger.info('✅ Entity Extraction Worker started (semantic model auto-detect)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Entity Extraction Worker');
      }
    }

    // ── 🏭 OBJECT POPULATION WORKER (v4.2) ──
    if (CONFIG.ENABLE_OBJECT_POPULATION) {
      console.log('\n🏭 Starting Object Population Worker...');
      try {
        objectPopulationWorkerInstance = startObjectPopulationWorker();
        workerLogger.info('✅ Object Population Worker started (instance extraction from datasets)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Object Population Worker');
      }
    }

    // ── 📡 POSITION RESOLUTION WORKER (v4.3) ── // no borrar
    // if (CONFIG.ENABLE_POSITION_RESOLUTION) { // no borrar
    //   console.log('\n📡 Starting Position Resolution Worker...'); // no borrar
    //   try { // no borrar
    //     await startPositionResolutionWorker(); // no borrar
    //     positionResolutionRunning = true; // no borrar
    //     workerLogger.info('✅ Position Resolution Worker started (Redis polling, external_id matching, alert detection)'); // no borrar
    //   } catch (err: any) { // no borrar
    //     workerLogger.error({ error: err.message }, '❌ Failed to start Position Resolution Worker'); // no borrar
    //   } // no borrar
    // } // no borrar

    // ── 🕸️ NETWORKER WORKER (v4.4) ──
    if (CONFIG.ENABLE_NETWORKER) {
      console.log('\n🕸️  Starting Networker Worker...');
      try {
        networkerWorkerInstance = startNetworkerWorker();
        workerLogger.info('✅ Networker Worker started (per-object-type neural net → Supabase + Neo4j chain)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Networker Worker');
      }
    }

    // ── 🔵 NEO4J SYNC WORKER (v5.0) ──
    if (CONFIG.ENABLE_NEO4J_SYNC) {
      console.log('\n🔵 Starting Neo4j Sync Worker...');
      try {
        neo4jSyncWorkerInstance = startNeo4jSyncWorker();
        workerLogger.info('✅ Neo4j Sync Worker started (net → Neo4j Aura graph materialization)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Neo4j Sync Worker');
      }
    }

    // ── 🧬 DIGITAL TWIN WORKER (v5.1) ──
    if (CONFIG.ENABLE_DIGITAL_TWIN) {
      console.log('\n🧬 Starting Digital Twin Worker...');
      try {
        digitalTwinWorkerInstance = startDigitalTwinWorker();
        workerLogger.info('✅ Digital Twin Worker started (neural graph architect → Neo4j native)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Digital Twin Worker');
      }
    }

    // ── 🤖 CIRO INTELLIGENCE WORKERS (v6.0) ──
    console.log('\n🤖 Starting Ciro Intelligence Workers...');

    if (CONFIG.ENABLE_CIRO_CONSCIOUSNESS) {
      try {
        consciousnessWorkerInstance = startConsciousnessWorker();
        workerLogger.info('✅ Ciro Consciousness Worker started (heartbeat, proactive observations, monitor rules)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Ciro Consciousness Worker');
      }
    }

    if (CONFIG.ENABLE_CIRO_ACTIONS) {
      try {
        actionExecutorWorkerInstance = startActionExecutorWorker();
        workerLogger.info('✅ Ciro Action Executor Worker started (workspace actions, LLM-powered, priority queue)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Ciro Action Executor Worker');
      }
    }

    if (CONFIG.ENABLE_CIRO_INTENT) {
      try {
        intentEvolutionWorkerInstance = startIntentEvolutionWorker();
        workerLogger.info('✅ Ciro Intent Evolution Worker started (signal processing, FIFO per canvas, confidence)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Ciro Intent Evolution Worker');
      }
    }

    // ── 🔄 REACTIVE COMPUTATION ENGINE (v4.0) ──
    if (CONFIG.ENABLE_REACTIVE) {
      console.log('\n🔄 Starting Reactive Computation Engine...');
      try {
        await startReactiveEngine();
        reactiveEngineRunning = true;
        workerLogger.info('✅ Reactive Engine started (graph is LIVE, computed properties cascading)');
      } catch (err: any) {
        workerLogger.error({ error: err.message }, '❌ Failed to start Reactive Engine');
      }
    }

    // ── SYSTEM WORKERS ──
    console.log('\n⚙️  Starting System Workers...');
    workers.push(createBusinessProfileWorker());

    // ── SUMMARY ──
    const totalWorkers = workers.length + pollingWorkers.length + cloudApiWorkers.length
      + oauthContentWorkers.length + (pipelineWorkerInstance ? 1 : 0)
      + (entityExtractionWorkerInstance ? 1 : 0) + (objectPopulationWorkerInstance ? 1 : 0)
      // + (positionResolutionRunning ? 1 : 0) // no borrar
      + (networkerWorkerInstance ? 1 : 0)
      + (neo4jSyncWorkerInstance ? 1 : 0) + (digitalTwinWorkerInstance ? 1 : 0)
      + (consciousnessWorkerInstance ? 1 : 0) + (actionExecutorWorkerInstance ? 1 : 0)
      + (intentEvolutionWorkerInstance ? 1 : 0)
      + (reactiveEngineRunning ? 1 : 0);
    console.log('\n' + '='.repeat(60));
    workerLogger.info({
      webhookWorkers: workers.length, pollingWorkers: pollingWorkers.length,
      cloudApiWorkers: cloudApiWorkers.length, oauthContentWorkers: oauthContentWorkers.length,
      pipelineWorker: pipelineWorkerInstance ? 1 : 0,
      entityExtraction: entityExtractionWorkerInstance ? 1 : 0,
      objectPopulation: objectPopulationWorkerInstance ? 1 : 0,
      // positionResolution: positionResolutionRunning ? 1 : 0, // no borrar
      networker: networkerWorkerInstance ? 1 : 0,
      neo4jSync: neo4jSyncWorkerInstance ? 1 : 0,
      digitalTwin: digitalTwinWorkerInstance ? 1 : 0,
      ciroConsciousness: consciousnessWorkerInstance ? 1 : 0,
      ciroActions: actionExecutorWorkerInstance ? 1 : 0,
      ciroIntent: intentEvolutionWorkerInstance ? 1 : 0,
      reactiveEngine: reactiveEngineRunning ? 1 : 0,
      total: totalWorkers,
    }, '✅ All workers started successfully');

    if (!CONFIG.DISABLE_STATUS_CHECK) {
      statusIntervalId = setInterval(() => {
        workerLogger.info({
          webhook: workers.length, polling: pollingWorkers.length,
          cloudApi: cloudApiWorkers.length, oauthContent: oauthContentWorkers.length,
          pipeline: pipelineWorkerInstance ? 'active' : 'disabled',
          entityExtraction: entityExtractionWorkerInstance ? 'active' : 'disabled',
          objectPopulation: objectPopulationWorkerInstance ? 'active' : 'disabled',
          // positionResolution: positionResolutionRunning ? 'active' : 'disabled', // no borrar
          networker: networkerWorkerInstance ? 'active' : 'disabled',
          neo4jSync: neo4jSyncWorkerInstance ? 'active' : 'disabled',
          digitalTwin: digitalTwinWorkerInstance ? 'active' : 'disabled',
          ciroConsciousness: consciousnessWorkerInstance ? 'active' : 'disabled',
          ciroActions: actionExecutorWorkerInstance ? 'active' : 'disabled',
          ciroIntent: intentEvolutionWorkerInstance ? 'active' : 'disabled',
          reactive: reactiveEngineRunning ? 'active' : 'disabled',
          timestamp: new Date().toISOString(),
        }, '💓 Workers heartbeat');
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
    stopPollingScheduler();

    // 🔄 Reactive Engine
    if (reactiveEngineRunning) {
      workerLogger.info('Shutting down Reactive Engine...');
      await stopReactiveEngine();
      reactiveEngineRunning = false;
      workerLogger.info('✅ Reactive Engine stopped');
    }

    // 🤖 Ciro Intelligence Workers (v6.0)
    if (intentEvolutionWorkerInstance) {
      workerLogger.info('Shutting down Ciro Intent Evolution Worker...');
      await stopIntentEvolutionWorker(intentEvolutionWorkerInstance);
      intentEvolutionWorkerInstance = null;
      workerLogger.info('✅ Ciro Intent Evolution Worker stopped');
    }

    if (actionExecutorWorkerInstance) {
      workerLogger.info('Shutting down Ciro Action Executor Worker...');
      await stopActionExecutorWorker(actionExecutorWorkerInstance);
      actionExecutorWorkerInstance = null;
      workerLogger.info('✅ Ciro Action Executor Worker stopped');
    }

    if (consciousnessWorkerInstance) {
      workerLogger.info('Shutting down Ciro Consciousness Worker...');
      await stopConsciousnessWorker(consciousnessWorkerInstance);
      consciousnessWorkerInstance = null;
      workerLogger.info('✅ Ciro Consciousness Worker stopped');
    }

    // 🧬 Digital Twin Worker (v5.1)
    if (digitalTwinWorkerInstance) {
      workerLogger.info('Shutting down Digital Twin Worker...');
      await stopDigitalTwinWorker(digitalTwinWorkerInstance);
      digitalTwinWorkerInstance = null;
      workerLogger.info('✅ Digital Twin Worker stopped');
    }

    // 🔵 Neo4j Sync Worker (v5.0)
    if (neo4jSyncWorkerInstance) {
      workerLogger.info('Shutting down Neo4j Sync Worker...');
      await stopNeo4jSyncWorker(neo4jSyncWorkerInstance);
      neo4jSyncWorkerInstance = null;
      workerLogger.info('✅ Neo4j Sync Worker stopped');
    }

    // 🕸️ Networker Worker (v4.4)
    if (networkerWorkerInstance) {
      workerLogger.info('Shutting down Networker Worker...');
      await stopNetworkerWorker(networkerWorkerInstance);
      networkerWorkerInstance = null;
      workerLogger.info('✅ Networker Worker stopped');
    }

    // 📡 Position Resolution Worker (v4.3) // no borrar
    // if (positionResolutionRunning) { // no borrar
    //   workerLogger.info('Shutting down Position Resolution Worker...'); // no borrar
    //   await stopPositionResolutionWorker(); // no borrar
    //   positionResolutionRunning = false; // no borrar
    //   workerLogger.info('✅ Position Resolution Worker stopped'); // no borrar
    // } // no borrar

    // Cortex Pipeline Worker (v3.0)
    if (pipelineWorkerInstance) {
      workerLogger.info('Shutting down Cortex Pipeline Worker...');
      await stopPipelineWorker(pipelineWorkerInstance);
      pipelineWorkerInstance = null;
      workerLogger.info('✅ Cortex Pipeline Worker stopped');
    }

    // Entity Extraction Worker (v4.1)
    if (entityExtractionWorkerInstance) {
      workerLogger.info('Shutting down Entity Extraction Worker...');
      await stopEntityExtractionWorker(entityExtractionWorkerInstance);
      entityExtractionWorkerInstance = null;
      workerLogger.info('✅ Entity Extraction Worker stopped');
    }

    // Object Population Worker (v4.2)
    if (objectPopulationWorkerInstance) {
      workerLogger.info('Shutting down Object Population Worker...');
      await stopObjectPopulationWorker(objectPopulationWorkerInstance);
      objectPopulationWorkerInstance = null;
      workerLogger.info('✅ Object Population Worker stopped');
    }

    // OAuth content workers
    for (const w of oauthContentWorkers) {
      workerLogger.info({ queue: w.name }, 'Closing OAuth content worker...');
      await w.close();
    }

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

    // Core workers
    await Promise.all(workers.map(async (worker) => {
      if (worker.name.includes('shopify')) await shutdownShopifyWebhookWorker(worker);
      else if (worker.name.includes('meta')) await shutdownMetaWebhookWorker(worker);
      else if (worker.name.includes('persistence')) await shutdownPersistenceWorker(worker);
      else await worker.close();
      workerLogger.info({ queue: worker.name }, 'Worker closed');
    }));

    await closeAllQueues();
    await closeAllPollingQueues();

    await workerDb.shutdown();
    workerLogger.info('✅ Worker DB pool drained');

    // Close Neo4j driver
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
console.log('🚀 Starting StorelyAI Worker Cluster v6.0');
console.log('='.repeat(60));
console.log('\nWebhook Workers:');
console.log('   - Shopify, Slack, Gmail, Outlook, Meta');
console.log('\nPolling Workers (if enabled):');
console.log(`   - Oracle:     ${CONFIG.ENABLE_ORACLE_POLLING ? '✅' : '❌'}`);
console.log(`   - MySQL:      ${CONFIG.ENABLE_MYSQL_POLLING ? '✅' : '❌'}`);
console.log(`   - PostgreSQL: ${CONFIG.ENABLE_POSTGRESQL_POLLING ? '✅' : '❌'}`);
console.log(`   - SQL Server: ${CONFIG.ENABLE_SQLSERVER_POLLING ? '✅' : '❌'}`);
console.log(`   - Supabase:   ${CONFIG.ENABLE_SUPABASE_POLLING ? '✅' : '❌'}`);
console.log(`   - DynamoDB:   ${CONFIG.ENABLE_DYNAMODB_POLLING ? '✅' : '❌'}`);
console.log(`   - Box:        ${CONFIG.ENABLE_BOX_POLLING ? '✅' : '❌'}`);
console.log(`   - Excel:      ${CONFIG.ENABLE_EXCEL_POLLING ? '✅' : '❌'}`);
console.log(`   - Azure:      ${CONFIG.ENABLE_AZURE_POLLING ? '✅' : '❌'}`);
console.log('\nCloud API Workers:');
console.log(`   - Cloudflare: ${CONFIG.ENABLE_CLOUDFLARE_WORKER ? '✅' : '❌'}`);
console.log(`   - HubSpot:    ${CONFIG.ENABLE_HUBSPOT_WORKER ? '✅' : '❌'}`);
console.log(`   - Figma:      ${CONFIG.ENABLE_FIGMA_WORKER ? '✅' : '❌'}`);
console.log('\nOAuth Content Services:');
console.log(`   - Notion:     ${CONFIG.ENABLE_NOTION_WORKER ? '✅' : '❌'}`);
console.log(`   - Drive:      ${CONFIG.ENABLE_DRIVE_WORKER ? '✅' : '❌'}`);
console.log('\nIntelligence:');
console.log('   - 📥 Data Ingestion (Palantir)');
console.log('   - 🧠 Opportunity Evaluator');
console.log('   - 🎯 Orchestrator Batch');
console.log('   - ⚡ Workflow Execution');
console.log(`\n🧠 Cortex Pipeline:     ${CONFIG.ENABLE_PIPELINE ? '✅ (AI-driven, event-reactive)' : '❌'}`);
console.log(`🔬 Entity Extraction:   ${CONFIG.ENABLE_ENTITY_EXTRACTION ? '✅ (semantic model auto-detect)' : '❌'}`);
console.log(`🏭 Object Population:   ${CONFIG.ENABLE_OBJECT_POPULATION ? '✅ (instance extraction)' : '❌'}`);
// console.log(`📡 Position Resolution: ${CONFIG.ENABLE_POSITION_RESOLUTION ? '✅ (real-time tracking, alert detection)' : '❌'}`); // no borrar
console.log(`🕸️  Networker:           ${CONFIG.ENABLE_NETWORKER ? '✅ (per-type neural net → Supabase + Neo4j)' : '❌'}`);
console.log(`🔵 Neo4j Sync:          ${CONFIG.ENABLE_NEO4J_SYNC ? '✅ (graph materialization → Neo4j Aura)' : '❌ (NEO4J_URI not set)'}`);
console.log(`🧬 Digital Twin:        ${CONFIG.ENABLE_DIGITAL_TWIN ? '✅ (neural graph architect → Neo4j native)' : '❌ (NEO4J_URI not set)'}`);
console.log(`🔄 Reactive Engine:     ${CONFIG.ENABLE_REACTIVE ? '✅ (computed properties, cascading)' : '❌'}`);
console.log('\n🤖 Ciro Intelligence:');
console.log(`   - Consciousness:  ${CONFIG.ENABLE_CIRO_CONSCIOUSNESS ? '✅ (heartbeat, proactive, monitor rules)' : '❌'}`);
console.log(`   - Action Executor: ${CONFIG.ENABLE_CIRO_ACTIONS ? '✅ (workspace actions, priority queue)' : '❌'}`);
console.log(`   - Intent Evolution: ${CONFIG.ENABLE_CIRO_INTENT ? '✅ (signal processing, FIFO per canvas)' : '❌'}`);
console.log('\nSystem:');
console.log('   - Persistence, Profile Sync');
console.log(`\n⏰ Polling Scheduler: ${CONFIG.ENABLE_POLLING_SCHEDULER ? '✅' : '❌'}`);
console.log('\nPress Ctrl+C to stop\n');

startWorkers().catch(async (error) => {
  workerLogger.error({ error }, 'Failed to start workers');
  await shutdown();
  process.exit(1);
});