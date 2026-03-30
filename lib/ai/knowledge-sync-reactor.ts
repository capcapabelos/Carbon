// lib/ai/knowledge-sync-reactor.ts
// ═══════════════════════════════════════════════════════════════════
// Knowledge Sync Reactor v2.0 — Two-tier Reactive Reconciliation
// ═══════════════════════════════════════════════════════════════════
//
// THE PROBLEM (why a naive scaffold-after-incremental fails):
//
//   The scaffolder reads the ENRICHED graph — healthScore, hubScore,
//   communityLabel, Segment nodes, Anomaly nodes, synthesis narrative.
//   All of that only exists after the full Digital Twin pipeline:
//     Extract → Embeddings → Connect → Compute → Analytics → Synthesis
//
//   Incremental sync (net-sync-listener) only writes raw :Object nodes
//   and :LINKED_TO edges into Neo4j. No enrichment runs. So if we
//   called the full scaffolder after every incremental change, it would
//   read stale enrichments and produce the SAME output — except with
//   wrong object counts.
//
//   Same for property edits: the PG trigger fires, incremental sync
//   updates the :Object node, but Compute/Analytics never re-run.
//
// TWO-TIER SOLUTION:
//
//   TIER 1 — STRUCTURAL REFRESH (after incremental changes)
//     Updates the things we CAN compute from raw data:
//       a) ObjectType.totalObjects (count of :Object nodes per type)
//       b) User.vitalTotalObjects, vitalTotalLinks
//       c) Folder/snippet structure (new types → new folders)
//       d) Geo map data (locatable :Object nodes)
//     Then runs scaffoldTwinKnowledge() which reads the existing
//     enrichment (from last pipeline run) + the fresh counts.
//     Result: Knowledge shows correct record counts immediately.
//
//   TIER 2 — FULL SCAFFOLD (after Digital Twin pipeline)
//     Already exists: digital-twin.ts Step 6 calls scaffold after
//     all engines finish. Reads fully enriched graph. This is the
//     ONLY path to fresh health scores, segments, anomalies, etc.
//
//   MANUAL REFRESH (DeepWiki button)
//     Quick → Tier 1 (structural, instant, ~2s)
//     Full  → enqueues DigitalTwin pipeline → Tier 2 when done
//
// ═══════════════════════════════════════════════════════════════════

import { createClient } from '@supabase/supabase-js';

// ============================================================================
// CONFIG
// ============================================================================

const LOG_PREFIX = '[KnowledgeReactor]';

const DEBOUNCE_MS = 30_000;
const MAX_WAIT_MS = 5 * 60_000;
const MIN_INTERVAL_MS = 60_000;
const MIN_CHANGES_THRESHOLD = 1;

// ============================================================================
// LAZY IMPORTS
// ============================================================================

let _scaffoldTwinKnowledge: typeof import('@/lib/ai/twin-scaffolder').scaffoldTwinKnowledge | null = null;

async function getScaffolder() {
  if (!_scaffoldTwinKnowledge) {
    const mod = await import('@/lib/ai/twin-scaffolder');
    _scaffoldTwinKnowledge = mod.scaffoldTwinKnowledge;
  }
  return _scaffoldTwinKnowledge;
}

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ============================================================================
// TYPES
// ============================================================================

export type ChangeType =
  | 'objects_upserted'
  | 'objects_deleted'
  | 'links_upserted'
  | 'links_deleted'
  | 'schema_changed';

interface UserAccumulator {
  objectsAdded: number;
  objectsDeleted: number;
  linksAdded: number;
  linksDeleted: number;
  schemaChanged: boolean;
  firstMutationAt: number;
  debounceTimer: NodeJS.Timeout | null;
  maxWaitTimer: NodeJS.Timeout | null;
}

interface ScaffoldHistory {
  lastRunAt: number;
  lastGeneration: number;
}

// ============================================================================
// STATE
// ============================================================================

const accumulators = new Map<string, UserAccumulator>();
const history = new Map<string, ScaffoldHistory>();
const projectIdCache = new Map<string, { id: string; resolvedAt: number }>();
const PROJECT_CACHE_TTL = 5 * 60_000;

// ============================================================================
// PUBLIC API
// ============================================================================

/**
 * Notify that incremental changes were synced to Neo4j.
 * Triggers Tier 1 (structural scaffold) after debounce.
 */
export function notifyIncrementalChange(
  userId: string,
  changes: Partial<Record<ChangeType, number>>,
): void {
  const totalDelta =
    (changes.objects_upserted || 0) +
    (changes.objects_deleted || 0) +
    (changes.links_upserted || 0) +
    (changes.links_deleted || 0) +
    (changes.schema_changed ? 10 : 0);

  if (totalDelta < MIN_CHANGES_THRESHOLD) return;

  let acc = accumulators.get(userId);
  if (!acc) {
    acc = {
      objectsAdded: 0, objectsDeleted: 0,
      linksAdded: 0, linksDeleted: 0,
      schemaChanged: false, firstMutationAt: Date.now(),
      debounceTimer: null, maxWaitTimer: null,
    };
    accumulators.set(userId, acc);
  }

  acc.objectsAdded += changes.objects_upserted || 0;
  acc.objectsDeleted += changes.objects_deleted || 0;
  acc.linksAdded += changes.links_upserted || 0;
  acc.linksDeleted += changes.links_deleted || 0;
  if (changes.schema_changed) acc.schemaChanged = true;

  if (acc.debounceTimer) clearTimeout(acc.debounceTimer);
  acc.debounceTimer = setTimeout(() => {
    executeStructuralScaffold(userId, 'debounce');
  }, DEBOUNCE_MS);

  if (!acc.maxWaitTimer) {
    acc.maxWaitTimer = setTimeout(() => {
      executeStructuralScaffold(userId, 'max_wait');
    }, MAX_WAIT_MS);
  }
}

/**
 * Quick refresh — Tier 1. Updates counts + re-scaffolds immediately.
 * Returns when done. Use for "Refresh Knowledge" button.
 */
export async function quickRefresh(userId: string): Promise<{
  success: boolean;
  generation: number;
  durationMs: number;
  foldersCreated: number;
  snippetsCreated: number;
  totalItems: number;
}> {
  clearAccumulator(userId);
  const t0 = Date.now();
  const projectId = await resolveProjectId(userId);

  if (!projectId) {
    return { success: false, generation: 0, durationMs: Date.now() - t0,
             foldersCreated: 0, snippetsCreated: 0, totalItems: 0 };
  }

  await refreshObjectCounts(userId);

  const scaffold = await getScaffolder();
  const result = await scaffold(userId, projectId, true);
  const gen = await incrementGeneration(userId);
  history.set(userId, { lastRunAt: Date.now(), lastGeneration: gen });

  console.log(
    `${LOG_PREFIX} Quick refresh → gen=${gen}, ` +
    `+${result.foldersCreated}f +${result.snippetsCreated}s, ${result.durationMs}ms`,
  );

  return {
    success: true, generation: gen, durationMs: result.durationMs,
    foldersCreated: result.foldersCreated,
    snippetsCreated: result.snippetsCreated,
    totalItems: result.totalItems,
  };
}

/**
 * Full refresh — runs neo4j-sync + scaffold inline.
 * Previously enqueued via BullMQ but that requires Redis + workers running.
 * Now executes directly: sync graph data → scaffold knowledge.
 */
export async function fullRefresh(userId: string): Promise<{
  success: boolean;
  jobId: string;
  generation?: number;
}> {
  const t0 = Date.now();
  try {
    // Step 1: Run neo4j-sync to push latest data (properties, link types, instances) to Neo4j
    const { enqueueNeo4jSyncJob } = await import('@/lib/workers/neo4j-sync');
    try {
      await enqueueNeo4jSyncJob({ userId, triggerType: 'manual' });
      console.log(`${LOG_PREFIX} Full refresh — neo4j-sync enqueued`);
    } catch (syncErr: any) {
      // If BullMQ/Redis unavailable, run sync inline
      console.log(`${LOG_PREFIX} Full refresh — BullMQ unavailable, running neo4j-sync inline`);
      const { processNeo4jSyncInline } = await import('@/lib/workers/neo4j-sync');
      await processNeo4jSyncInline(userId);
    }

    // Step 2: Run scaffold to generate/update knowledge snippets
    const projectId = await resolveProjectId(userId);
    if (!projectId) {
      return { success: false, jobId: '' };
    }

    const scaffold = await getScaffolder();
    const result = await scaffold(userId, projectId, true);
    const gen = await incrementGeneration(userId);
    history.set(userId, { lastRunAt: Date.now(), lastGeneration: gen });

    console.log(
      `${LOG_PREFIX} Full refresh inline → gen=${gen}, ` +
      `+${result.foldersCreated}f +${result.snippetsCreated}s, ${Date.now() - t0}ms`,
    );

    return { success: true, jobId: `inline-${Date.now()}`, generation: gen };
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Full refresh failed:`, err.message);
    return { success: false, jobId: '' };
  }
}

/**
 * Called by digital-twin.ts AFTER Step 6 (scaffold) completes.
 * Increments the generation counter so the frontend picks up
 * the fully enriched scaffold.
 */
export async function notifyPipelineScaffoldComplete(userId: string): Promise<number> {
  const gen = await incrementGeneration(userId);
  history.set(userId, { lastRunAt: Date.now(), lastGeneration: gen });
  console.log(`${LOG_PREFIX} Pipeline scaffold complete → gen=${gen}`);
  return gen;
}

/**
 * Get current scaffold generation for frontend polling.
 */
export async function getScaffoldGeneration(userId: string): Promise<{
  generation: number;
  updatedAt: string | null;
}> {
  const projectId = await resolveProjectId(userId);
  if (!projectId) return { generation: 0, updatedAt: null };

  const { data } = await supabaseAdmin
    .from('user_projects')
    .select('metadata')
    .eq('id', projectId)
    .single();

  const meta = data?.metadata || {};
  return {
    generation: meta.scaffold_generation || 0,
    updatedAt: meta.scaffold_updated_at || null,
  };
}

export function clearAccumulator(userId: string): void {
  const acc = accumulators.get(userId);
  if (acc) {
    if (acc.debounceTimer) clearTimeout(acc.debounceTimer);
    if (acc.maxWaitTimer) clearTimeout(acc.maxWaitTimer);
    accumulators.delete(userId);
  }
}

export function shutdown(): void {
  for (const [userId] of accumulators) clearAccumulator(userId);
  history.clear();
  projectIdCache.clear();
}

// ============================================================================
// INTERNAL: Refresh object counts (the ONE metric computable from raw data)
// ============================================================================

async function refreshObjectCounts(userId: string): Promise<void> {
  try {
    const { getNeo4jSession } = await import('@/lib/db/neo4j');
    const session = getNeo4jSession('WRITE');
    try {
      // Update ObjectType.totalObjects from actual :Object count
      await session.run(
        `MATCH (ot:ObjectType {userId: $userId})
         OPTIONAL MATCH (o:Object {userId: $userId, objectTypeId: ot.id})
         WITH ot, count(o) AS realCount
         SET ot.totalObjects = realCount`,
        { userId },
      );

      // Update user vitals
      await session.run(
        `MATCH (u:User {id: $userId})
         OPTIONAL MATCH (o:Object {userId: $userId})
         WITH u, count(o) AS totalObj
         OPTIONAL MATCH (:Object {userId: $userId})-[r:LINKED_TO]->(:Object {userId: $userId})
         WITH u, totalObj, count(r) AS totalLinks
         SET u.vitalTotalObjects = totalObj,
             u.vitalTotalLinks = totalLinks`,
        { userId },
      );
    } finally {
      await session.close();
    }
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Count refresh failed (non-fatal):`, err.message);
  }
}

// ============================================================================
// INTERNAL: Execute Tier 1
// ============================================================================

async function executeStructuralScaffold(
  userId: string,
  reason: 'debounce' | 'max_wait',
): Promise<void> {
  const acc = accumulators.get(userId);
  if (!acc) return;

  const prev = history.get(userId);
  if (prev && Date.now() - prev.lastRunAt < MIN_INTERVAL_MS) {
    const remaining = MIN_INTERVAL_MS - (Date.now() - prev.lastRunAt);
    if (acc.debounceTimer) clearTimeout(acc.debounceTimer);
    if (acc.maxWaitTimer) { clearTimeout(acc.maxWaitTimer); acc.maxWaitTimer = null; }
    acc.debounceTimer = setTimeout(() => {
      executeStructuralScaffold(userId, 'debounce');
    }, remaining);
    return;
  }

  const snapshot = { ...acc };
  clearAccumulator(userId);

  console.log(
    `${LOG_PREFIX} Tier 1 for ${userId} (${reason}): ` +
    `+${snapshot.objectsAdded}obj -${snapshot.objectsDeleted}obj ` +
    `+${snapshot.linksAdded}links -${snapshot.linksDeleted}links ` +
    `schema=${snapshot.schemaChanged}`,
  );

  try {
    const projectId = await resolveProjectId(userId);
    if (!projectId) return;

    await refreshObjectCounts(userId);

    const scaffold = await getScaffolder();
    const result = await scaffold(userId, projectId, true);

    const gen = await incrementGeneration(userId);
    history.set(userId, { lastRunAt: Date.now(), lastGeneration: gen });

    console.log(
      `${LOG_PREFIX} Tier 1 done → gen=${gen}, ` +
      `+${result.foldersCreated}f +${result.snippetsCreated}s ` +
      `~${result.foldersUpdated + result.snippetsUpdated}u, ${result.durationMs}ms`,
    );
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Tier 1 failed:`, err.message);
  }
}

// ============================================================================
// INTERNAL: Project ID + Generation
// ============================================================================

async function resolveProjectId(userId: string): Promise<string | null> {
  const cached = projectIdCache.get(userId);
  if (cached && Date.now() - cached.resolvedAt < PROJECT_CACHE_TTL) return cached.id;

  const { data } = await supabaseAdmin
    .from('user_projects')
    .select('id')
    .eq('user_id', userId)
    .ilike('name', '%Digital Twin%')
    .order('created_at', { ascending: true })
    .limit(1)
    .single();

  if (data?.id) {
    projectIdCache.set(userId, { id: data.id, resolvedAt: Date.now() });
    return data.id;
  }
  return null;
}

async function incrementGeneration(userId: string): Promise<number> {
  const projectId = await resolveProjectId(userId);
  if (!projectId) return 0;

  const { data: current } = await supabaseAdmin
    .from('user_projects')
    .select('metadata')
    .eq('id', projectId)
    .single();

  const currentMeta = current?.metadata || {};
  const nextGen = (currentMeta.scaffold_generation || 0) + 1;

  await supabaseAdmin
    .from('user_projects')
    .update({
      metadata: {
        ...currentMeta,
        scaffold_generation: nextGen,
        scaffold_updated_at: new Date().toISOString(),
      },
    })
    .eq('id', projectId);

  return nextGen;
}

export default {
  notifyIncrementalChange,
  quickRefresh,
  fullRefresh,
  notifyPipelineScaffoldComplete,
  getScaffoldGeneration,
  clearAccumulator,
  shutdown,
};