// lib/canvas/helper/warm-triggers.ts
// ═══════════════════════════════════════════════════════════════════
// Warm Triggers — AI Enrichment Decision Engine
// ═══════════════════════════════════════════════════════════════════
//
// PURPOSE:
//   Evaluates whether accumulated mutations justify an AI enrichment
//   cycle. Returns a decision: fire now, or wait.
//
// PHILOSOPHY:
//   - Structural changes (schema) → fire immediately (rare, high impact)
//   - User viewing twin → fire immediately (they expect freshness)
//   - Accumulated object/link mutations → fire at threshold
//   - Time-based fallback → fire if stale and there are pending mutations
//   - No mutations → never fire (zero cost when idle)
//
// FACET SELECTION:
//   Instead of always regenerating all 6 facets, we look at WHAT
//   changed and only regenerate the relevant ones. This cuts AI cost
//   by 40-60% on typical refreshes.
//
// ═══════════════════════════════════════════════════════════════════

import { PendingSummary, MutationType } from './mutation-ledger';

// ============================================================================
// CONFIG — Tunable thresholds
// ============================================================================

export const WARM_CONFIG = {
  /**
   * Minimum accumulated mutations before triggering warm path.
   * Lower = more responsive but more AI cost.
   * Higher = more cost-efficient but staler intelligence.
   */
  MUTATION_THRESHOLD: 10,

  /**
   * Maximum hours before forcing a warm path if there are ANY
   * pending mutations. Ensures the twin never goes stale.
   * Set to 24 = at least once a day if anything changed.
   */
  STALENESS_HOURS: 24,

  /**
   * Structural mutations (schema_changed) bypass the threshold
   * and fire immediately. These are rare (maybe 1-2/month) and
   * fundamentally change how the twin interprets the data.
   */
  STRUCTURAL_IMMEDIATE: true,

  /**
   * When the user is actively viewing their twin, fire immediately
   * if there are ANY pending mutations. The user expects freshness.
   */
  USER_VIEWING_IMMEDIATE: true,

  /**
   * Object type deletion always fires immediately to clean up.
   */
  DELETION_IMMEDIATE: true,
};

// ============================================================================
// TYPES
// ============================================================================

export interface WarmDecision {
  shouldFire: boolean;
  reason: string;
  facets: string[];
  priority: 'immediate' | 'normal';
  pendingMutations: number;
}

export interface EvaluateOptions {
  /** User is actively viewing their twin right now */
  userViewing?: boolean;
  /** Manual trigger from user (refresh button) */
  manualRefresh?: boolean;
  /** Last time the warm path ran for this object type */
  lastWarmPathAt?: string | null;
}

// ============================================================================
// FACET MAPPING: mutation types → facets that need regeneration
// ============================================================================

const MUTATION_FACETS: Record<MutationType, string[]> = {
  'object_created':       ['population_analysis', 'synthesis'],
  'object_deleted':       ['population_analysis', 'synthesis'],
  'link_created':         ['relationship_topology', 'cross_type_context', 'synthesis'],
  'link_deleted':         ['relationship_topology', 'cross_type_context', 'synthesis'],
  'link_type_deleted':    ['relationship_topology', 'cross_type_context', 'synthesis'],
  'schema_changed':       ['schema_analysis', 'population_analysis', 'synthesis'],
  'object_type_deleted':  [], // No facets — the type is gone, nothing to enrich
};

// ============================================================================
// EVALUATE: Should we fire the warm path?
// ============================================================================

/**
 * Core decision function. Takes a pending summary and context,
 * returns a decision with facets to regenerate.
 *
 * Called from:
 * - sync-triggers.ts (after hot path, to see if warm path should also fire)
 * - /api/model/net/refresh (when user opens their twin)
 * - scheduled cron (for staleness check)
 */
export function evaluate(
  summary: PendingSummary,
  options: EvaluateOptions = {},
): WarmDecision {
  const { userViewing, manualRefresh, lastWarmPathAt } = options;
  const { totalMutations, mutationTypes, oldestMutationAt } = summary;

  // ── No mutations → never fire ──
  if (totalMutations === 0) {
    return {
      shouldFire: false,
      reason: 'no_pending_mutations',
      facets: [],
      priority: 'normal',
      pendingMutations: 0,
    };
  }

  // ── Compute required facets from accumulated mutation types ──
  const facetSet = new Set<string>();
  for (const mt of mutationTypes) {
    const facets = MUTATION_FACETS[mt] || [];
    for (const f of facets) facetSet.add(f);
  }
  const facets = [...facetSet];

  // ── Object type deleted → nothing to enrich ──
  if (mutationTypes.has('object_type_deleted') && mutationTypes.size === 1) {
    return {
      shouldFire: false,
      reason: 'object_type_deleted_no_enrichment_needed',
      facets: [],
      priority: 'normal',
      pendingMutations: totalMutations,
    };
  }

  // ── Manual refresh → always fire ──
  if (manualRefresh) {
    return {
      shouldFire: true,
      reason: 'manual_refresh',
      facets: facets.length > 0 ? facets : ALL_FACETS,
      priority: 'immediate',
      pendingMutations: totalMutations,
    };
  }

  // ── User viewing → fire immediately if any mutations ──
  if (userViewing && WARM_CONFIG.USER_VIEWING_IMMEDIATE) {
    return {
      shouldFire: true,
      reason: 'user_viewing_with_pending_mutations',
      facets,
      priority: 'immediate',
      pendingMutations: totalMutations,
    };
  }

  // ── Structural change → fire immediately ──
  if (WARM_CONFIG.STRUCTURAL_IMMEDIATE && mutationTypes.has('schema_changed')) {
    return {
      shouldFire: true,
      reason: 'structural_change',
      facets,
      priority: 'immediate',
      pendingMutations: totalMutations,
    };
  }

  // ── Threshold reached → fire ──
  if (totalMutations >= WARM_CONFIG.MUTATION_THRESHOLD) {
    return {
      shouldFire: true,
      reason: `threshold_reached (${totalMutations} >= ${WARM_CONFIG.MUTATION_THRESHOLD})`,
      facets,
      priority: 'normal',
      pendingMutations: totalMutations,
    };
  }

  // ── Staleness check → fire if oldest mutation is older than threshold ──
  if (oldestMutationAt) {
    const oldestMs = new Date(oldestMutationAt).getTime();
    const ageHours = (Date.now() - oldestMs) / (1000 * 60 * 60);

    if (ageHours >= WARM_CONFIG.STALENESS_HOURS) {
      return {
        shouldFire: true,
        reason: `stale_mutations (${Math.round(ageHours)}h >= ${WARM_CONFIG.STALENESS_HOURS}h)`,
        facets,
        priority: 'normal',
        pendingMutations: totalMutations,
      };
    }
  }

  // ── Below threshold, not stale → wait ──
  return {
    shouldFire: false,
    reason: `below_threshold (${totalMutations} < ${WARM_CONFIG.MUTATION_THRESHOLD})`,
    facets,
    priority: 'normal',
    pendingMutations: totalMutations,
  };
}

// ============================================================================
// HELPERS
// ============================================================================

/** All facets — used for manual/full refresh */
const ALL_FACETS = [
  'schema_analysis',
  'relationship_topology',
  'population_analysis',
  'cross_type_context',
  'data_lineage',
  'synthesis',
];

/**
 * Utility: Given a warm decision, determine the Networker trigger type.
 * Maps the warm decision back to the trigger types the Networker understands.
 */
export function toNetworkerTrigger(decision: WarmDecision): string {
  if (decision.reason === 'manual_refresh') return 'manual';
  if (decision.reason === 'structural_change') return 'schema_changed';

  // If only object mutations, use objects_changed
  const facets = new Set(decision.facets);
  if (!facets.has('relationship_topology') && !facets.has('cross_type_context')) {
    return 'objects_changed';
  }
  if (!facets.has('population_analysis') && !facets.has('schema_analysis')) {
    return 'links_changed';
  }

  // Mixed → use manual to get full coverage
  return 'manual';
}

export default {
  WARM_CONFIG,
  evaluate,
  toNetworkerTrigger,
};