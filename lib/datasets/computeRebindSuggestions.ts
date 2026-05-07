// lib/datasets/computeRebindSuggestions.ts
//
// Ranking engine for the property-rebind picker. Given the
// deprecated property's previous (column_name, data_type) and the
// pool of candidate columns from every backing dataset, returns
// the columns most likely to be the user's intent — ordered by a
// composite score over name proximity, type compatibility, and
// "already in use" penalties.
//
// The frontend uses the top N (default 3) for the smart-suggestions
// tier; the rest is browse-all territory.
//
// Pure utility — no fetches, no DB. Keeps testability trivial.

import { levenshtein } from '@/lib/utils/levenshtein';
import { getCompatGroup } from '@/lib/types/base-types';

export interface CandidateColumn {
  name: string;
  /** Canonical type label (matches BASE_TYPES.value). */
  type: string;
  /** Dataset this column lives in. Used to disambiguate cross-
   *  dataset candidates in the picker. */
  datasetId: string;
  datasetName?: string | null;
  /** Optional sample values surfaced from the dataset's profile. */
  sampleValues?: unknown[];
}

export interface SuggestionInput {
  /** The deprecated property's previous binding. */
  oldColumnName: string;
  oldDataType: string;
  /** Every candidate column across all backing datasets. */
  candidates: CandidateColumn[];
  /** column_names already bound by OTHER properties of the same OT.
   *  These get penalized — users rarely want to steal a binding. */
  mappedColumnNames: Set<string>;
  /** The current property's own column_name — included so the
   *  picker can render it neutrally (re-bind to itself = no-op). */
  selfColumnName?: string;
  /** Top-N cutoff; consumers render `topN` as quick suggestions and
   *  the remainder as "browse all". Default 3. */
  topN?: number;
}

export type MatchReason =
  | 'exact-name'
  | 'near-name'
  | 'similar-name'
  | 'name-overlap'
  | 'same-type-group'
  | 'cross-type-group'
  | 'already-mapped'
  | 'self';

export interface ScoredCandidate extends CandidateColumn {
  score: number;
  reasons: MatchReason[];
  /** The candidate's compatGroup vs the deprecated property's
   *  compatGroup. Frontend uses this to flag cross-group rebinds in
   *  the confirmation step. */
  sameCompatGroup: boolean;
  /** Already used by another property of the same object_type. */
  conflicts: boolean;
  /** Same as the property's current binding (pre-rebind). Frontend
   *  hides these from the suggestion list to avoid no-op picks. */
  isSelf: boolean;
}

export interface SuggestionResult {
  /** Ranked top-N (excluding `isSelf` and obvious conflicts). */
  top: ScoredCandidate[];
  /** Everything else, still scored, for the browse panel. Includes
   *  `isSelf` and `conflicts` so the picker can render them with
   *  disabled affordances. */
  all: ScoredCandidate[];
}

const SCORE = {
  EXACT_NAME: 100,
  NEAR_NAME: 60,        // edit distance <= 1
  SIMILAR_NAME: 30,     // edit distance <= 3
  NAME_OVERLAP: 25,     // substring match either direction
  SAME_TYPE_GROUP: 30,
  CROSS_TYPE_GROUP: -30,
  ALREADY_MAPPED: -50,
};

function nameProximityScore(a: string, b: string): { score: number; reason: MatchReason | null } {
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  if (al === bl) return { score: SCORE.EXACT_NAME, reason: 'exact-name' };
  const dist = levenshtein(al, bl);
  if (dist <= 1) return { score: SCORE.NEAR_NAME, reason: 'near-name' };
  if (dist <= 3) return { score: SCORE.SIMILAR_NAME, reason: 'similar-name' };
  if (al.includes(bl) || bl.includes(al)) {
    return { score: SCORE.NAME_OVERLAP, reason: 'name-overlap' };
  }
  return { score: 0, reason: null };
}

export function computeRebindSuggestions(input: SuggestionInput): SuggestionResult {
  const {
    oldColumnName,
    oldDataType,
    candidates,
    mappedColumnNames,
    selfColumnName,
    topN = 3,
  } = input;

  const oldGroup = getCompatGroup(oldDataType);
  const scored: ScoredCandidate[] = candidates.map((c) => {
    const reasons: MatchReason[] = [];
    let score = 0;

    const isSelf =
      typeof selfColumnName === 'string' &&
      c.name.toLowerCase() === selfColumnName.toLowerCase();
    if (isSelf) reasons.push('self');

    // Name proximity (skipped when comparing against self — a self-
    // rebind is never a "suggestion", only a browseable no-op).
    if (!isSelf) {
      const np = nameProximityScore(c.name, oldColumnName);
      if (np.reason) {
        score += np.score;
        reasons.push(np.reason);
      }
    }

    // Type compatibility
    const candGroup = getCompatGroup(c.type);
    const sameCompatGroup = candGroup === oldGroup && oldGroup !== 'unknown';
    if (sameCompatGroup) {
      score += SCORE.SAME_TYPE_GROUP;
      reasons.push('same-type-group');
    } else if (oldGroup !== 'unknown' && candGroup !== 'unknown') {
      score += SCORE.CROSS_TYPE_GROUP;
      reasons.push('cross-type-group');
    }

    // Already-mapped penalty (only when not the property's own column
    // — selfColumnName is by definition mapped to itself and that's
    // not a conflict).
    const conflicts = !isSelf && mappedColumnNames.has(c.name);
    if (conflicts) {
      score += SCORE.ALREADY_MAPPED;
      reasons.push('already-mapped');
    }

    return {
      ...c,
      score,
      reasons,
      sameCompatGroup,
      conflicts,
      isSelf,
    };
  });

  // Sort descending by score; stable tiebreaker on name for
  // deterministic UX.
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name);
  });

  // Top-N excludes self and conflicts (the picker still shows them
  // in the browse list, just disabled). Also requires a positive
  // score — random no-match columns shouldn't pollute suggestions.
  const top = scored
    .filter((c) => !c.isSelf && !c.conflicts && c.score > 0)
    .slice(0, topN);

  return { top, all: scored };
}
