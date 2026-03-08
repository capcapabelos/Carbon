// lib/canvas/helper/sync-triggers.ts
// ═══════════════════════════════════════════════════════════════════
// Net Sync Triggers — Two-Path Pipeline Orchestrator
// ═══════════════════════════════════════════════════════════════════
//
// ARCHITECTURE:
//
//   CRUD Endpoint
//       ↓
//   netSync.objectsChanged() / linksChanged() / etc.
//       ↓
//   ┌───────────────────────┬───────────────────────────┐
//   │  HOT PATH (instant)   │  WARM PATH (intelligent)  │
//   │                       │                           │
//   │  Direct Neo4j Cypher  │  1. Record in ledger      │
//   │  micro-mutation:      │  2. Evaluate thresholds   │
//   │  +1 object, +1 link,  │  3. If threshold met →    │
//   │  update counter, etc. │     enqueue Networker     │
//   │                       │     (AI enrichment)       │
//   │  Twin is structurally │                           │
//   │  correct IMMEDIATELY  │  Twin gains intelligence  │
//   │                       │  when delta justifies it  │
//   └───────────────────────┴───────────────────────────┘
//
// DESIGN PRINCIPLES:
//   1. Non-destructive: never blocks the CRUD response
//   2. Hot path: 0 tokens, instant, structural truth
//   3. Warm path: smart, accumulates, enriches when it matters
//   4. Fire-and-forget: errors are logged, never thrown
//   5. Unchanged public API: routes call the same methods
//
// USAGE:
//   import { netSync } from '@/lib/net/sync-triggers';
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
  // ──────────────────────────────────────────────────────────────
  async objectsChanged(
    userId: string,
    objectTypeId: string,
    count: number = 1,
  ): Promise<void> {
    if (!(await hasNetRow(userId, objectTypeId))) return;

    // HOT: Increment totalObjects in Neo4j immediately
    await hotObjectCreated(userId, objectTypeId, count);

    // LEDGER: Record mutation
    await recordMutation({
      userId,
      objectTypeId,
      mutationType: 'object_created',
      mutationCount: count,
    });

    // WARM: Evaluate if AI enrichment should fire
    await maybeFireWarmPath(userId, objectTypeId);
  },

  // ──────────────────────────────────────────────────────────────
  // OBJECTS DELETED (archived)
  // Called after: DELETE /api/model/objects
  // ──────────────────────────────────────────────────────────────
  async objectsDeleted(
    userId: string,
    objectTypeId: string,
    count: number = 1,
  ): Promise<void> {
    if (!(await hasNetRow(userId, objectTypeId))) return;

    // HOT: Decrement totalObjects in Neo4j immediately
    await hotObjectDeleted(userId, objectTypeId, count);

    // LEDGER: Record mutation
    await recordMutation({
      userId,
      objectTypeId,
      mutationType: 'object_deleted',
      mutationCount: count,
    });

    // WARM: Evaluate
    await maybeFireWarmPath(userId, objectTypeId);
  },

  // ──────────────────────────────────────────────────────────────
  // LINK CREATED
  // Called after: POST /api/model/objects/links
  //              PUT  /api/model/objects/links (resolve)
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

    // LEDGER: Record for both types
    await recordMutationForTypes(userId, typeIds, 'link_created', {
      linkTypeName,
      sourceTypeId,
      targetTypeId,
    });

    // WARM: Evaluate for each type
    for (const otId of typeIds) {
      await maybeFireWarmPath(userId, otId);
    }
  },

  // ──────────────────────────────────────────────────────────────
  // LINK DELETED
  // Called after: DELETE /api/model/objects/links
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

    // LEDGER
    await recordMutationForTypes(userId, typeIds, 'link_deleted', {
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
  // SCHEMA CHANGED
  // Called after: PUT /api/model (object type metadata update)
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

    // LEDGER
    await recordMutation({
      userId,
      objectTypeId,
      mutationType: 'schema_changed',
      metadata: updates || {},
    });

    // WARM: Schema changes fire immediately (STRUCTURAL_IMMEDIATE = true)
    await maybeFireWarmPath(userId, objectTypeId);
  },

  // ──────────────────────────────────────────────────────────────
  // OBJECT TYPE DELETED
  // Called after: DELETE /api/model (object type)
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
  // Forces warm path if any pending mutations exist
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
  // Always fires warm path regardless of thresholds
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