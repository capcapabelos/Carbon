/**
 * L4: Merge Strategy
 * 
 * When entity resolution determines that two entities are the same,
 * this module decides how to merge their properties.
 * 
 * Strategies:
 * - KEEP_HIGHEST_CONFIDENCE: Property with highest extraction confidence wins
 * - KEEP_MOST_RECENT: Most recently observed value wins
 * - KEEP_ALL: Store all values (for multi-valued properties like phone numbers)
 * - PREFER_STRUCTURED: Prefer values from structured sources (DB > email > chat)
 * 
 * @module lib/pipeline/4-resolution/merge-strategy
 */

// ============================================================================
// TYPES
// ============================================================================

export interface PropertyCandidate {
  property_name: string;
  property_value: string;
  confidence: number;
  source_table: string;
  observed_at: string;
}

export interface MergeDecision {
  property_name: string;
  winning_value: string;
  strategy_used: string;
  all_values: string[];
}

export type MergeStrategyName = 'highest_confidence' | 'most_recent' | 'keep_all' | 'prefer_structured';

// ============================================================================
// CONFIGURATION
// ============================================================================

/** 
 * Per-property merge strategy overrides.
 * Default is 'highest_confidence'.
 */
const PROPERTY_STRATEGIES: Record<string, MergeStrategyName> = {
  email: 'prefer_structured',
  phone: 'keep_all',
  name: 'prefer_structured',
  role: 'most_recent',
  status: 'most_recent',
  domain: 'prefer_structured',
  price: 'most_recent',
  amount: 'most_recent',
  sku: 'prefer_structured',
  industry: 'prefer_structured',
};

/** Source reliability ranking (higher = more reliable) */
const SOURCE_RELIABILITY: Record<string, number> = {
  oracle: 10, mysql: 10, postgresql: 10, supabase: 10, sqlserver: 10, dynamodb: 9,
  hubspot: 8, salesforce: 8,
  shopify: 7, stripe: 7,
  notion: 6, drive: 5, box: 5,
  gmail: 4, outlook: 4,
  slack: 3, teams: 3,
  cloudflare: 2, analytics: 2,
};

// ============================================================================
// MAIN
// ============================================================================

/**
 * Merge properties from multiple sources into a single set of winning values.
 */
export function mergeProperties(candidates: PropertyCandidate[]): MergeDecision[] {
  // Group by property name
  const groups = new Map<string, PropertyCandidate[]>();
  for (const c of candidates) {
    const existing = groups.get(c.property_name) || [];
    existing.push(c);
    groups.set(c.property_name, existing);
  }

  const decisions: MergeDecision[] = [];

  for (const [propName, values] of groups) {
    const strategy = PROPERTY_STRATEGIES[propName] || 'highest_confidence';

    let winner: PropertyCandidate;
    switch (strategy) {
      case 'prefer_structured':
        winner = selectBySourceReliability(values);
        break;
      case 'most_recent':
        winner = selectMostRecent(values);
        break;
      case 'keep_all':
        // For keep_all, return the most confident but preserve all
        winner = selectHighestConfidence(values);
        break;
      case 'highest_confidence':
      default:
        winner = selectHighestConfidence(values);
    }

    decisions.push({
      property_name: propName,
      winning_value: winner.property_value,
      strategy_used: strategy,
      all_values: [...new Set(values.map(v => v.property_value))],
    });
  }

  return decisions;
}

/**
 * When merging two identity clusters, decide which canonical name to keep.
 */
export function selectCanonicalName(
  nameA: string,
  sourceA: string,
  nameB: string,
  sourceB: string,
): string {
  const reliabilityA = getSourceReliability(sourceA);
  const reliabilityB = getSourceReliability(sourceB);

  // Prefer the name from the more reliable source
  if (reliabilityA !== reliabilityB) {
    return reliabilityA > reliabilityB ? nameA : nameB;
  }

  // Same reliability: prefer longer name (more complete)
  if (nameA.length !== nameB.length) {
    return nameA.length > nameB.length ? nameA : nameB;
  }

  // Same length: prefer the one with more capitalization (properly formatted)
  const capsA = (nameA.match(/[A-ZÁÉÍÓÚ]/g) || []).length;
  const capsB = (nameB.match(/[A-ZÁÉÍÓÚ]/g) || []).length;

  return capsA >= capsB ? nameA : nameB;
}

// ============================================================================
// SELECTION STRATEGIES
// ============================================================================

function selectHighestConfidence(candidates: PropertyCandidate[]): PropertyCandidate {
  return candidates.reduce((best, c) => c.confidence > best.confidence ? c : best, candidates[0]);
}

function selectMostRecent(candidates: PropertyCandidate[]): PropertyCandidate {
  return candidates.reduce((best, c) => {
    if (!best.observed_at) return c;
    if (!c.observed_at) return best;
    return new Date(c.observed_at) > new Date(best.observed_at) ? c : best;
  }, candidates[0]);
}

function selectBySourceReliability(candidates: PropertyCandidate[]): PropertyCandidate {
  return candidates.reduce((best, c) => {
    const relC = getSourceReliability(c.source_table);
    const relBest = getSourceReliability(best.source_table);
    if (relC !== relBest) return relC > relBest ? c : best;
    // Same reliability: fallback to confidence
    return c.confidence > best.confidence ? c : best;
  }, candidates[0]);
}

// ============================================================================
// HELPERS
// ============================================================================

function getSourceReliability(sourceTable: string): number {
  const lower = sourceTable.toLowerCase();
  for (const [prefix, score] of Object.entries(SOURCE_RELIABILITY)) {
    if (lower.startsWith(prefix)) return score;
  }
  return 1;
}