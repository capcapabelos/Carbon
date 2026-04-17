// lib/canvas/helper/mutation-ledger.ts
// ═══════════════════════════════════════════════════════════════════
// Mutation Ledger — Delta Accumulator for the Warm Path
// ═══════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Records every CRUD mutation that affects the twin. The warm path
//   evaluates accumulated mutations to decide when to trigger AI
//   enrichment. After enrichment, mutations are flushed.
//
// TABLE: net_mutations (see SQL schema)
//
// DESIGN:
//   - Write-optimized: single INSERT per mutation (no upsert)
//   - Read-optimized: indexed by (user_id, object_type_id, processed_at)
//   - Flush is a soft mark (SET processed_at) not a DELETE — audit trail
//   - Supports batch counts (bulk create of 500 objects = 1 row with count=500)
//
// ═══════════════════════════════════════════════════════════════════

import { createClient } from '@supabase/supabase-js';

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

const LOG_PREFIX = '[Ledger]';

// ============================================================================
// TYPES
// ============================================================================

export type MutationType =
  | 'object_created'
  | 'object_deleted'
  | 'link_created'
  | 'link_deleted'
  | 'link_type_deleted'
  | 'schema_changed'
  | 'object_type_deleted';

export interface MutationEntry {
  userId: string;
  objectTypeId: string;
  mutationType: MutationType;
  mutationCount?: number;
  metadata?: Record<string, any>;
}

export interface PendingSummary {
  objectTypeId: string;
  totalMutations: number;
  mutationTypes: Set<MutationType>;
  oldestMutationAt: string | null;
  newestMutationAt: string | null;
}

// ============================================================================
// RECORD: Insert a mutation into the ledger
// ============================================================================

export async function recordMutation(entry: MutationEntry): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from('net_mutations')
      .insert({
        user_id: entry.userId,
        object_type_id: entry.objectTypeId,
        mutation_type: entry.mutationType,
        mutation_count: entry.mutationCount || 1,
        metadata: entry.metadata || null,
      });

    if (error) {
      console.error(`${LOG_PREFIX} Failed to record ${entry.mutationType}:`, error.message);
    }
  } catch (err: any) {
    // Non-fatal: the CRUD already succeeded, the hot path already ran
    console.error(`${LOG_PREFIX} recordMutation error:`, err.message);
  }
}

/**
 * Convenience: record mutations for multiple object types at once.
 * Used by link operations that affect both source and target types.
 */
export async function recordMutationForTypes(
  userId: string,
  objectTypeIds: string[],
  mutationType: MutationType,
  metadata?: Record<string, any>,
): Promise<void> {
  const unique = [...new Set(objectTypeIds.filter(Boolean))];
  await Promise.all(
    unique.map(otId =>
      recordMutation({
        userId,
        objectTypeId: otId,
        mutationType,
        metadata,
      }),
    ),
  );
}

// ============================================================================
// QUERY: Get pending (unprocessed) mutations for an object type
// ============================================================================

export async function getPendingSummary(
  userId: string,
  objectTypeId: string,
): Promise<PendingSummary> {
  const empty: PendingSummary = {
    objectTypeId,
    totalMutations: 0,
    mutationTypes: new Set(),
    oldestMutationAt: null,
    newestMutationAt: null,
  };

  try {
    const { data, error } = await supabaseAdmin
      .from('net_mutations')
      .select('mutation_type, mutation_count, created_at')
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId)
      .is('processed_at', null)
      .order('created_at', { ascending: true });

    if (error || !data || data.length === 0) return empty;

    const mutationTypes = new Set<MutationType>();
    let totalMutations = 0;

    for (const row of data) {
      mutationTypes.add(row.mutation_type as MutationType);
      totalMutations += row.mutation_count || 1;
    }

    return {
      objectTypeId,
      totalMutations,
      mutationTypes,
      oldestMutationAt: data[0]?.created_at || null,
      newestMutationAt: data[data.length - 1]?.created_at || null,
    };
  } catch (err: any) {
    console.error(`${LOG_PREFIX} getPendingSummary error:`, err.message);
    return empty;
  }
}

/**
 * Get pending summaries for ALL object types of a user that have
 * unprocessed mutations. Used by scheduled warm-path evaluation.
 */
export async function getAllPendingSummaries(
  userId: string,
): Promise<PendingSummary[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from('net_mutations')
      .select('object_type_id, mutation_type, mutation_count, created_at')
      .eq('user_id', userId)
      .is('processed_at', null)
      .order('created_at', { ascending: true });

    if (error || !data || data.length === 0) return [];

    // Group by object_type_id
    const grouped = new Map<string, typeof data>();
    for (const row of data) {
      const existing = grouped.get(row.object_type_id) || [];
      existing.push(row);
      grouped.set(row.object_type_id, existing);
    }

    const summaries: PendingSummary[] = [];
    for (const [otId, rows] of grouped) {
      const mutationTypes = new Set<MutationType>();
      let totalMutations = 0;

      for (const row of rows) {
        mutationTypes.add(row.mutation_type as MutationType);
        totalMutations += row.mutation_count || 1;
      }

      summaries.push({
        objectTypeId: otId,
        totalMutations,
        mutationTypes,
        oldestMutationAt: rows[0]?.created_at || null,
        newestMutationAt: rows[rows.length - 1]?.created_at || null,
      });
    }

    return summaries;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} getAllPendingSummaries error:`, err.message);
    return [];
  }
}

// ============================================================================
// FLUSH: Mark mutations as processed after the warm path completes
// ============================================================================

/**
 * Flush all pending mutations for a specific object type.
 * Called by the Networker after successfully processing.
 */
export async function flushMutations(
  userId: string,
  objectTypeId: string,
): Promise<number> {
  try {
    const { data, error } = await supabaseAdmin
      .from('net_mutations')
      .update({ processed_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('object_type_id', objectTypeId)
      .is('processed_at', null)
      .select('id');

    if (error) {
      console.error(`${LOG_PREFIX} flushMutations error:`, error.message);
      return 0;
    }

    const count = data?.length || 0;
    if (count > 0) {
      console.log(`${LOG_PREFIX} Flushed ${count} mutations for ${objectTypeId}`);
    }
    return count;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} flushMutations error:`, err.message);
    return 0;
  }
}

/**
 * Flush all pending mutations for a user.
 * Used after a full manual refresh.
 */
export async function flushAllMutations(userId: string): Promise<number> {
  try {
    const { data, error } = await supabaseAdmin
      .from('net_mutations')
      .update({ processed_at: new Date().toISOString() })
      .eq('user_id', userId)
      .is('processed_at', null)
      .select('id');

    if (error) {
      console.error(`${LOG_PREFIX} flushAllMutations error:`, error.message);
      return 0;
    }

    return data?.length || 0;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} flushAllMutations error:`, err.message);
    return 0;
  }
}

// ============================================================================
// CLEANUP: Purge old processed mutations (run periodically)
// ============================================================================

/**
 * Delete mutations that were processed more than `daysOld` days ago.
 * Keeps the table lean over years of operation.
 * Recommended: run weekly via cron with daysOld=30.
 */
export async function purgeOldMutations(
  userId: string,
  daysOld: number = 30,
): Promise<number> {
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysOld);

    const { data, error } = await supabaseAdmin
      .from('net_mutations')
      .delete()
      .eq('user_id', userId)
      .not('processed_at', 'is', null)
      .lt('processed_at', cutoff.toISOString())
      .select('id');

    if (error) {
      console.error(`${LOG_PREFIX} purgeOldMutations error:`, error.message);
      return 0;
    }

    const count = data?.length || 0;
    if (count > 0) {
      console.log(`${LOG_PREFIX} Purged ${count} old mutations (>${daysOld}d)`);
    }
    return count;
  } catch (err: any) {
    console.error(`${LOG_PREFIX} purgeOldMutations error:`, err.message);
    return 0;
  }
}

export default {
  recordMutation,
  recordMutationForTypes,
  getPendingSummary,
  getAllPendingSummaries,
  flushMutations,
  flushAllMutations,
  purgeOldMutations,
};
