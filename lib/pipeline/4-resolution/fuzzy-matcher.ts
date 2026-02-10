/**
 * L4: Fuzzy Matcher
 * 
 * String similarity algorithms used by the entity resolver.
 * Provides multiple strategies: token overlap, Levenshtein distance,
 * prefix matching, and phonetic similarity.
 * 
 * @module lib/pipeline/4-resolution/fuzzy-matcher
 */

// ============================================================================
// MAIN API
// ============================================================================

/**
 * Compute overall similarity between two strings.
 * Returns 0.0 (completely different) to 1.0 (identical).
 * Uses a weighted combination of multiple algorithms.
 */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;

  const na = normalize(a);
  const nb = normalize(b);

  if (na === nb) return 1.0;
  if (na.length === 0 || nb.length === 0) return 0;

  // Weighted blend of algorithms
  const jac = jaccardTokenSimilarity(na, nb);
  const lev = levenshteinSimilarity(na, nb);
  const prefix = prefixSimilarity(na, nb);
  const contains = containsSimilarity(na, nb);

  return (
    jac * 0.35 +
    lev * 0.30 +
    prefix * 0.15 +
    contains * 0.20
  );
}

/**
 * Check if two names likely refer to the same person.
 * More lenient than generic similarity — handles name abbreviations.
 */
export function personNameSimilarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);

  if (na === nb) return 1.0;

  const tokensA = na.split(' ').filter(t => t.length > 0);
  const tokensB = nb.split(' ').filter(t => t.length > 0);

  // Check for initial matching: "J. Smith" ≈ "John Smith"
  if (tokensA.length >= 2 && tokensB.length >= 2) {
    const lastA = tokensA[tokensA.length - 1];
    const lastB = tokensB[tokensB.length - 1];

    // Same last name
    if (levenshteinSimilarity(lastA, lastB) > 0.85) {
      // Check if first names match or one is an initial
      const firstA = tokensA[0];
      const firstB = tokensB[0];

      if (firstA === firstB) return 0.95;
      if (firstA.length === 1 && firstB.startsWith(firstA)) return 0.80;
      if (firstB.length === 1 && firstA.startsWith(firstB)) return 0.80;
      if (levenshteinSimilarity(firstA, firstB) > 0.7) return 0.85;

      // Different first names but same last → could be siblings, not same person
      return 0.40;
    }
  }

  // Fallback to generic similarity
  return similarity(a, b);
}

/**
 * Batch matching: find the best match for a name from a list of candidates.
 */
export function findBestMatch(
  name: string,
  candidates: string[],
  threshold: number = 0.75,
): { match: string; score: number } | null {
  let bestMatch: string | null = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    const score = similarity(name, candidate);
    if (score > threshold && score > bestScore) {
      bestScore = score;
      bestMatch = candidate;
    }
  }

  return bestMatch ? { match: bestMatch, score: bestScore } : null;
}

// ============================================================================
// ALGORITHMS
// ============================================================================

/**
 * Jaccard similarity on word tokens.
 * Good for comparing names with different word order.
 */
function jaccardTokenSimilarity(a: string, b: string): number {
  const tokensA = new Set(a.split(' ').filter(t => t.length > 0));
  const tokensB = new Set(b.split(' ').filter(t => t.length > 0));

  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  const intersection = new Set([...tokensA].filter(t => tokensB.has(t)));
  const union = new Set([...tokensA, ...tokensB]);

  return intersection.size / union.size;
}

/**
 * Levenshtein distance normalized to 0-1 similarity.
 */
function levenshteinSimilarity(a: string, b: string): number {
  const distance = levenshteinDistance(a, b);
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - distance / maxLen;
}

/**
 * Standard Levenshtein edit distance.
 */
function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;

  // Quick bailout for very different lengths
  if (Math.abs(m - n) > Math.max(m, n) * 0.5) return Math.max(m, n);

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,      // Deletion
        dp[i][j - 1] + 1,      // Insertion
        dp[i - 1][j - 1] + cost // Substitution
      );
    }
  }

  return dp[m][n];
}

/**
 * Prefix similarity: how much of the shorter string matches the start of the longer.
 */
function prefixSimilarity(a: string, b: string): number {
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length > b.length ? a : b;

  let commonPrefix = 0;
  for (let i = 0; i < shorter.length; i++) {
    if (shorter[i] === longer[i]) commonPrefix++;
    else break;
  }

  return commonPrefix / longer.length;
}

/**
 * Contains similarity: does one string contain the other?
 */
function containsSimilarity(a: string, b: string): number {
  if (a.includes(b)) return b.length / a.length;
  if (b.includes(a)) return a.length / b.length;
  return 0;
}

// ============================================================================
// NORMALIZATION
// ============================================================================

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Remove diacritics
    .replace(/[^a-z0-9\s]/g, '')     // Only alphanumeric + spaces
    .replace(/\s+/g, ' ')
    .trim();
}