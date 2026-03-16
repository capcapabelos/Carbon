// lib/canvas/helper/sync-triggers.ts
// ═══════════════════════════════════════════════════════════════════
// Net Sync Triggers v2.0 — Database-Layer Aware Orchestrator
// ═══════════════════════════════════════════════════════════════════
//
// v2.0 CHANGES (from v1.0):
// ─────────────────────────────────────────────────────────────────
//
// REMOVED from objectsChanged / objectsDeleted / linksChanged / linkDeleted:
//   - recordMutation() calls          → PG trigger writes to net_mutations
//   - recordMutationForTypes() calls  → PG trigger writes to net_mutations
//   - maybeFireWarmPath() calls       → net-sync-listener evaluates warm path
//
// KEPT in objectsChanged / objectsDeleted / linksChanged / linkDeleted:
//   - Hot-sync calls (hotObject*, hotLink*) → instant Neo4j micro-mutation
//     in the SAME request cycle, before the listener processes the notify.
//     This gives the user the fastest possible feedback.
//
// UNCHANGED (no PG trigger covers these — they don't touch objects/object_links):
//   - schemaChanged()       → full pipeline: hot + ledger + warm
//   - objectTypeDeleted()   → full pipeline: hot + net row delete + ledger + neo4j prune
//   - linkTypeDeleted()     → full pipeline: hot + ledger + warm
//   - userViewingTwin()     → reads ledger + warm (no writes)
//   - manualRefresh()       → enqueue Networker (no writes)
//
// WHY KEEP netSync.objectsChanged() / linksChanged()?
//   API routes that already call these get FASTER hot-sync (same request).
//   The PG trigger + listener is the GUARANTEE (backup).
//   The direct netSync call is the FAST PATH (optional, idempotent).
//   Callers CAN remove these calls — PG triggers guarantee correctness.
//   But keeping them is harmless and gives better latency.
//
// ARCHITECTURE (v2.0):
//
//   ┌─────────────────────────────────────────────────────────────┐
//   │ API Route / Worker                                         │
//   │   ↓                                                        │
//   │   INSERT INTO objects  ───────────────────────────────────┐ │
//   │   ↓                                                      │ │
//   │   netSync.objectsChanged()  ← OPTIONAL fast path         │ │
//   │   └→ hotObjectCreated()  (instant Neo4j, same request)   │ │
//   │                                                          │ │
//   │   Meanwhile in PostgreSQL:                               │ │
//   │   ├→ PG trigger writes to net_mutations  ← GUARANTEE     │ │
//   │   └→ pg_notify('net_mutation', payload)                  │ │
//   │                                                          │ │
//   │   net-sync-listener.ts (async, ~1ms later):              │ │
//   │   ├→ hotObjectCreated()  (idempotent, no-op if already)  │ │
//   │   └→ debounced warm-path evaluate()                      │ │
//   └──────────────────────────────────────────────────────────┘ │
//   
// USAGE (unchanged — drop-in replacement):
//   import { netSync } from '@/lib/canvas/helper/sync-triggers';
//
//   await netSync.objectsChanged(userId, objectTypeId, count);
//   await netSync.linksChanged(userId, sourceTypeId, targetTypeId, linkTypeName);
//   await netSync.schemaChanged(userId, objectTypeId, updates);
//   await netSync.objectTypeDeleted(userId, objectTypeId);
//   await netSync.linkTypeDeleted(userId, sourceTypeId, targetTypeId, linkTypeName);
//   await netSync.objectsDeleted(userId, objectTypeId, count);
//
// ═══════════════════════════════════════════════════════════════════

import { createClient } from '@supabase/supabase-js';
import {
  hotObjectCreated,
  hotObjectDeleted,
  hotLinkCreated,
  hotLinkDeleted,
  hotSchemaUpdated,
  hotObjectTypeDeleted,
  hotLinkTypeDeleted,
} from './hot-sync';
import {
  recordMutation,
  recordMutationForTypes,
  getPendingSummary,
  MutationType,
} from './mutation-ledger';
import { evaluate, toNetworkerTrigger } from './warm-triggers';

// Lazy imports to avoid circular dependencies
let _enqueueNetworkerJob: typeof import('@/lib/workers/networker').enqueueNetworkerJob | null = null;
let _enqueueNeo4jSyncJob: typeof import('@/lib/workers/neo4j-sync').enqueueNeo4jSyncJob | null = null;

async function getEnqueueNetworkerJob() {
  if (!_enqueueNetworkerJob) {
    const mod = await import('@/lib/workers/networker');
    _enqueueNetworkerJob = mod.enqueueNetworkerJob;
  }
  return _enqueueNetworkerJob;
}

async function getEnqueueNeo4jSyncJob() {
  if (!_enqueueNeo4jSyncJob) {
    const mod = await import('@/lib/workers/neo4j-sync');
    _enqueueNeo4jSyncJob = mod.enqueueNeo4jSyncJob;
  }
  return _enqueueNeo4jSyncJob;
}

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const LOG_PREFIX = '[NetSync]';

// ============================================================================
// CORE: Check if an object type has a net row
// ============================================================================

async function hasNetRow(userId: string, objectTypeId: string): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin
      .from('net')
      .select('id')
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId)
      .maybeSingle();

    if (error) {
      console.warn(`${LOG_PREFIX} net lookup failed for ${objectTypeId}:`, error.message);
      return false;
    }
    return !!data;
  } catch {
    return false;
  }
}

// ============================================================================
// CORE: Evaluate warm path and enqueue if threshold met
// ============================================================================
// v2.0: Only used by schemaChanged / objectTypeDeleted / linkTypeDeleted.
// For objects/links mutations, the net-sync-listener handles warm-path
// evaluation via its debounced evaluateWarmPath().
// ============================================================================

async function maybeFireWarmPath(
  userId: string,
  objectTypeId: string,
): Promise<void> {
  try {
    const summary = await getPendingSummary(userId, objectTypeId);
    const decision = evaluate(summary);

    if (!decision.shouldFire) return;

    const enqueue = await getEnqueueNetworkerJob();
    const triggerType = toNetworkerTrigger(decision);

    await enqueue({
      userId,
      objectTypeId,
      triggerType: triggerType as any,
      facets: decision.facets.length > 0 ? decision.facets : null,
    });

    console.log(
      `${LOG_PREFIX} Warm path fired → ${objectTypeId} ` +
      `(reason: ${decision.reason}, facets: ${decision.facets.join(', ')}, ` +
      `pending: ${decision.pendingMutations})`,
    );
  } catch (err: any) {
    console.error(`${LOG_PREFIX} Warm path evaluation failed:`, err.message);
  }
}

// ============================================================================
// PUBLIC API
// ============================================================================

export const netSync = {

  // ──────────────────────────────────────────────────────────────
  // OBJECTS CREATED
  // Called after: POST /api/model/objects (single, batch, bulk)
  //
  // v2.0: HOT-SYNC ONLY.
  //   Ledger write    → now handled by PG trigger on objects table
  //   Warm-path eval  → now handled by net-sync-listener
  //
  // This method is now an optional fast path. API routes that call
  // it get instant Neo4j feedback. If they don't call it, the PG
  // trigger + listener covers it anyway (just ~2s slower).
  // ──────────────────────────────────────────────────────────────
  async objectsChanged(
    userId: string,
    objectTypeId: string,
    count: number = 1,
  ): Promise<void> {
    if (!(await hasNetRow(userId, objectTypeId))) return;

    // HOT: Increment totalObjects in Neo4j immediately
    await hotObjectCreated(userId, objectTypeId, count);

    // v1.0 (removed): recordMutation + maybeFireWarmPath
    // Now handled by: PG trigger → net_mutations → pg_notify → listener
  },

  // ──────────────────────────────────────────────────────────────
  // OBJECTS DELETED (archived)
  // Called after: DELETE /api/model/objects
  //
  // v2.0: HOT-SYNC ONLY. Same rationale as objectsChanged.
  // ──────────────────────────────────────────────────────────────
  async objectsDeleted(
    userId: string,
    objectTypeId: string,
    count: number = 1,
  ): Promise<void> {
    if (!(await hasNetRow(userId, objectTypeId))) return;

    // HOT: Decrement totalObjects in Neo4j immediately
    await hotObjectDeleted(userId, objectTypeId, count);

    // v1.0 (removed): recordMutation + maybeFireWarmPath
  },

  // ──────────────────────────────────────────────────────────────
  // LINK CREATED
  // Called after: POST /api/model/objects/links
  //              PUT  /api/model/objects/links (resolve)
  //
  // v2.0: HOT-SYNC ONLY. Same rationale as objectsChanged.
  // ──────────────────────────────────────────────────────────────
  async linksChanged(
    userId: string,
    sourceTypeId: string,
    targetTypeId: string,
    linkTypeName: string = 'related_to',
  ): Promise<void> {
    // Deduplicate if source === target
    const typeIds = [...new Set([sourceTypeId, targetTypeId].filter(Boolean))];
    const hasAnyNet = (await Promise.all(
      typeIds.map(id => hasNetRow(userId, id)),
    )).some(Boolean);

    if (!hasAnyNet) return;

    // HOT: MERGE the RELATES_TO edge in Neo4j immediately
    await hotLinkCreated(userId, sourceTypeId, targetTypeId, linkTypeName);

    // v1.0 (removed): recordMutationForTypes + maybeFireWarmPath per type
  },

  // ──────────────────────────────────────────────────────────────
  // LINK DELETED
  // Called after: DELETE /api/model/objects/links
  //
  // v2.0: HOT-SYNC ONLY. Same rationale as objectsChanged.
  // ──────────────────────────────────────────────────────────────
  async linkDeleted(
    userId: string,
    sourceTypeId: string,
    targetTypeId: string,
    linkTypeName: string = 'related_to',
  ): Promise<void> {
    const typeIds = [...new Set([sourceTypeId, targetTypeId].filter(Boolean))];
    const hasAnyNet = (await Promise.all(
      typeIds.map(id => hasNetRow(userId, id)),
    )).some(Boolean);

    if (!hasAnyNet) return;

    // HOT: Decrement linkCount / remove edge in Neo4j
    await hotLinkDeleted(userId, sourceTypeId, targetTypeId, linkTypeName);

    // v1.0 (removed): recordMutationForTypes + maybeFireWarmPath per type
  },

  // ──────────────────────────────────────────────────────────────
  // SCHEMA CHANGED
  // Called after: PUT /api/model (object type metadata update)
  //
  // v2.0: UNCHANGED — full pipeline.
  // No PG trigger covers this because schema changes don't write
  // to `objects` or `object_links`. The API route writes to
  // `object_types`, which is NOT monitored by triggers.
  // ──────────────────────────────────────────────────────────────
  async schemaChanged(
    userId: string,
    objectTypeId: string,
    updates?: {
      name?: string;
      pluralName?: string;
      primaryKeyColumn?: string;
      titleColumn?: string;
    },
  ): Promise<void> {
    if (!(await hasNetRow(userId, objectTypeId))) return;

    // HOT: Update metadata on the ObjectType node
    if (updates && Object.keys(updates).length > 0) {
      await hotSchemaUpdated(userId, objectTypeId, updates);
    }

    // LEDGER: Record mutation (no PG trigger for schema changes)
    await recordMutation({
      userId,
      objectTypeId,
      mutationType: 'schema_changed',
      metadata: updates || {},
    });

    // WARM: Schema changes fire immediately (STRUCTURAL_IMMEDIATE = true)
    // Note: this ledger write also triggers pg_notify → listener,
    // but the listener's debounce + evaluate is harmless here because
    // we already fire the warm path synchronously. Worst case the
    // Networker gets a duplicate job which BullMQ deduplicates.
    await maybeFireWarmPath(userId, objectTypeId);
  },

  // ──────────────────────────────────────────────────────────────
  // OBJECT TYPE DELETED
  // Called after: DELETE /api/model (object type)
  //
  // v2.0: UNCHANGED — full pipeline.
  // No PG trigger covers this. The API route deletes from
  // `object_types` and `net`, not from `objects`/`object_links`.
  // (If objects ARE cascade-deleted, those deletes DO fire the
  // PG trigger, but the net row may already be gone by then,
  // so the trigger correctly skips them.)
  // ──────────────────────────────────────────────────────────────
  async objectTypeDeleted(
    userId: string,
    objectTypeId: string,
  ): Promise<void> {
    try {
      // HOT: DETACH DELETE from Neo4j immediately
      await hotObjectTypeDeleted(userId, objectTypeId);

      // Delete the net row from Supabase
      const { error } = await supabaseAdmin
        .from('net')
        .delete()
        .eq('user_id', userId)
        .eq('object_type_id', objectTypeId);

      if (error) {
        console.error(`${LOG_PREFIX} Failed to delete net row for ${objectTypeId}:`, error.message);
      } else {
        console.log(`${LOG_PREFIX} Deleted net row for ${objectTypeId}`);
      }

      // LEDGER: Record for audit (even though type is gone)
      await recordMutation({
        userId,
        objectTypeId,
        mutationType: 'object_type_deleted',
      });

      // Trigger Neo4j full sync to prune any orphaned nodes
      // the hot path might have missed (e.g. Net nodes, stale edges)
      if (process.env.NEO4J_URI) {
        const enqueue = await getEnqueueNeo4jSyncJob();
        await enqueue({ userId, triggerType: 'manual' });
        console.log(`${LOG_PREFIX} Neo4j prune triggered for deleted type ${objectTypeId}`);
      }
    } catch (err: any) {
      console.error(`${LOG_PREFIX} objectTypeDeleted cleanup failed:`, err.message);
    }
  },

  // ──────────────────────────────────────────────────────────────
  // LINK TYPE DELETED
  // Called after: DELETE /api/model?resource=link_type
  //
  // v2.0: UNCHANGED — full pipeline.
  // No PG trigger covers this. The API route deletes from
  // `link_types`, not from `object_links`.
  // ──────────────────────────────────────────────────────────────
  async linkTypeDeleted(
    userId: string,
    sourceTypeId: string,
    targetTypeId: string,
    linkTypeName: string = 'related_to',
  ): Promise<void> {
    const typeIds = [...new Set([sourceTypeId, targetTypeId].filter(Boolean))];
    const hasAnyNet = (await Promise.all(
      typeIds.map(id => hasNetRow(userId, id)),
    )).some(Boolean);

    if (!hasAnyNet) return;

    // HOT: Remove all RELATES_TO edges of this link type
    await hotLinkTypeDeleted(userId, sourceTypeId, targetTypeId, linkTypeName);

    // LEDGER
    await recordMutationForTypes(userId, typeIds, 'link_type_deleted', {
      linkTypeName,
      sourceTypeId,
      targetTypeId,
    });

    // WARM
    for (const otId of typeIds) {
      await maybeFireWarmPath(userId, otId);
    }
  },

  // ──────────────────────────────────────────────────────────────
  // USER VIEWING TWIN (called from /api/model/net/refresh)
  // Forces warm path if any pending mutations exist.
  //
  // v2.0: UNCHANGED.
  // This method only READS the ledger and evaluates the warm path.
  // It doesn't write to net_mutations, so PG triggers are irrelevant.
  // ──────────────────────────────────────────────────────────────
  async userViewingTwin(
    userId: string,
    objectTypeId: string,
  ): Promise<{ fired: boolean; reason: string; pendingMutations: number }> {
    try {
      const summary = await getPendingSummary(userId, objectTypeId);
      const decision = evaluate(summary, { userViewing: true });

      if (!decision.shouldFire) {
        return {
          fired: false,
          reason: decision.reason,
          pendingMutations: decision.pendingMutations,
        };
      }

      const enqueue = await getEnqueueNetworkerJob();
      const triggerType = toNetworkerTrigger(decision);

      await enqueue({
        userId,
        objectTypeId,
        triggerType: triggerType as any,
        facets: decision.facets.length > 0 ? decision.facets : null,
      });

      console.log(
        `${LOG_PREFIX} User viewing → warm path fired for ${objectTypeId} ` +
        `(${decision.pendingMutations} pending mutations)`,
      );

      return {
        fired: true,
        reason: decision.reason,
        pendingMutations: decision.pendingMutations,
      };
    } catch (err: any) {
      console.error(`${LOG_PREFIX} userViewingTwin failed:`, err.message);
      return { fired: false, reason: 'error', pendingMutations: 0 };
    }
  },

  // ──────────────────────────────────────────────────────────────
  // MANUAL REFRESH (user clicks refresh button)
  // Always fires warm path regardless of thresholds.
  //
  // v2.0: UNCHANGED.
  // ──────────────────────────────────────────────────────────────
  async manualRefresh(
    userId: string,
    objectTypeId: string,
  ): Promise<{ fired: boolean }> {
    try {
      if (!(await hasNetRow(userId, objectTypeId))) {
        return { fired: false };
      }

      const enqueue = await getEnqueueNetworkerJob();
      await enqueue({
        userId,
        objectTypeId,
        triggerType: 'manual',
        facets: null, // All facets
      });

      console.log(`${LOG_PREFIX} Manual refresh → ${objectTypeId}`);
      return { fired: true };
    } catch (err: any) {
      console.error(`${LOG_PREFIX} manualRefresh failed:`, err.message);
      return { fired: false };
    }
  },
};

export default netSync;