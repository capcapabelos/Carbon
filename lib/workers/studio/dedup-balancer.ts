// lib/workers/studio/dedup-balancer.ts
/**
 * Dedup & Balancer — MinHash LSH deduplication + curriculum balancing
 *
 * Two jobs in one module:
 *
 *   1. SEMANTIC DEDUPLICATION (MinHash LSH)
 *      - NeMo Curator uses MinHash LSH for O(n) near-duplicate detection
 *      - We use the `minhash` npm package (JS port of Python datasketch)
 *      - Word-level shingling → MinHash signatures → LSH index → candidate pairs
 *      - Much faster than O(n²) pairwise Jaccard comparison
 *      - Keeps the highest-quality version of duplicate clusters
 *
 *   2. CURRICULUM BALANCING
 *      - Training works better when difficulty is distributed intentionally
 *      - Default: 40% easy, 35% medium, 25% hard (curriculum learning pattern)
 *      - Within each tier, pairs are sorted by quality score (best first)
 *      - If a tier is under-populated, remaining budget goes to best-of-rest
 *
 * Uses:
 *   minhash → MinHash signatures + LshIndex for sub-linear similarity search
 *
 * Cost: $0 — pure computation, no API calls.
 */

import { Minhash, LshIndex } from 'minhash';
import { workerLogger } from '@/lib/logger';
import type { GeneratedPair } from './pair-expander';
import type { DifficultyLevel } from './seed-generator';

// ============================================================================
// CONSTANTS
// ============================================================================

const SHINGLE_SIZE = 3;                // Word-level n-gram size for shingling
const MIN_SHINGLE_WORD_LENGTH = 2;     // Skip very short words in shingles
const SIMILARITY_THRESHOLD = 0.65;     // Pairs above this are considered duplicates

// ============================================================================
// MAIN: deduplicateAndBalance
// ============================================================================

export function deduplicateAndBalance(
  pairs: GeneratedPair[],
  maxTotal: number,
  difficultyDist: { easy: number; medium: number; hard: number },
): GeneratedPair[] {
  if (pairs.length === 0) return [];

  // ── Step 1: Semantic deduplication via MinHash LSH ──
  const unique = deduplicateWithMinHash(pairs);

  workerLogger.info({
    before: pairs.length,
    afterDedup: unique.length,
    removed: pairs.length - unique.length,
  }, '[Dedup] MinHash LSH deduplication complete');

  // ── Step 2: Curriculum difficulty balancing ──
  const balanced = balanceByDifficulty(unique, maxTotal, difficultyDist);

  workerLogger.info({
    total: balanced.length,
    easy: balanced.filter(p => p.difficulty === 'easy').length,
    medium: balanced.filter(p => p.difficulty === 'medium').length,
    hard: balanced.filter(p => p.difficulty === 'hard').length,
  }, '[Balance] Curriculum balancing complete');

  return balanced;
}

// ============================================================================
// STEP 1: MinHash LSH Deduplication
// ============================================================================

/**
 * Tokenize text into word-level shingles (n-grams).
 * This is the standard preprocessing for MinHash — same approach as
 * NeMo Curator and datasketch use for text deduplication.
 */
function textToShingles(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= MIN_SHINGLE_WORD_LENGTH);

  if (words.length < SHINGLE_SIZE) return words;

  const shingles: string[] = [];
  for (let i = 0; i <= words.length - SHINGLE_SIZE; i++) {
    shingles.push(words.slice(i, i + SHINGLE_SIZE).join(' '));
  }
  return shingles;
}

/**
 * Build a MinHash signature for a text string.
 */
function buildMinHash(text: string): any {
  const mh = new Minhash();
  const shingles = textToShingles(text);
  for (const shingle of shingles) {
    mh.update(shingle);
  }
  return mh;
}

function deduplicateWithMinHash(pairs: GeneratedPair[]): GeneratedPair[] {
  if (pairs.length <= 1) return pairs;

  // ── Sort by quality DESC so we keep the best version of each cluster ──
  const sorted = [...pairs].sort((a, b) => b.qualityScore - a.qualityScore);

  // ── Build MinHash signatures for each pair's user content ──
  const signatures: Array<{ pair: GeneratedPair; mh: any; userText: string }> = [];
  for (const pair of sorted) {
    const userText = pair.messages.find(m => m.role === 'user')?.content || '';
    signatures.push({ pair, mh: buildMinHash(userText), userText });
  }

  // ── Build LSH index for fast candidate retrieval ──
  const lshIndex = new LshIndex();
  for (let i = 0; i < signatures.length; i++) {
    lshIndex.insert(`pair_${i}`, signatures[i].mh);
  }

  // ── Find duplicates and mark for removal ──
  const removed = new Set<number>();
  const unique: GeneratedPair[] = [];

  for (let i = 0; i < signatures.length; i++) {
    if (removed.has(i)) continue;

    // Query LSH for candidates similar to this pair
    const candidates: string[] = lshIndex.query(signatures[i].mh);

    for (const candidateKey of candidates) {
      const j = parseInt(candidateKey.replace('pair_', ''), 10);
      if (j <= i || removed.has(j)) continue;

      // Verify with actual Jaccard similarity
      const similarity: number = signatures[i].mh.jaccard(signatures[j].mh);
      if (similarity >= SIMILARITY_THRESHOLD) {
        // Mark the lower-quality one for removal (sorted by quality, so j is always lower)
        removed.add(j);
      }
    }

    unique.push(signatures[i].pair);
  }

  return unique;
}

// ============================================================================
// STEP 2: Curriculum Difficulty Balancing
// ============================================================================

function balanceByDifficulty(
  pairs: GeneratedPair[],
  maxTotal: number,
  dist: { easy: number; medium: number; hard: number },
): GeneratedPair[] {
  // ── Compute target counts for each difficulty tier ──
  const total = Math.min(pairs.length, maxTotal);
  const targets: Record<DifficultyLevel, number> = {
    easy: Math.ceil(total * dist.easy),
    medium: Math.ceil(total * dist.medium),
    hard: Math.ceil(total * dist.hard),
  };

  // ── Bucket pairs by difficulty, sorted by quality within each bucket ──
  const buckets: Record<DifficultyLevel, GeneratedPair[]> = {
    easy: pairs.filter(p => p.difficulty === 'easy').sort((a, b) => b.qualityScore - a.qualityScore),
    medium: pairs.filter(p => p.difficulty === 'medium').sort((a, b) => b.qualityScore - a.qualityScore),
    hard: pairs.filter(p => p.difficulty === 'hard').sort((a, b) => b.qualityScore - a.qualityScore),
  };

  const balanced: GeneratedPair[] = [];

  // ── Take up to target from each bucket ──
  for (const level of ['easy', 'medium', 'hard'] as DifficultyLevel[]) {
    const available = buckets[level];
    const target = targets[level];
    balanced.push(...available.slice(0, target));
  }

  // ── Fill remaining budget with highest-quality pairs from any tier ──
  if (balanced.length < total) {
    const used = new Set(balanced);
    const remaining = pairs
      .filter(p => !used.has(p))
      .sort((a, b) => b.qualityScore - a.qualityScore);
    const needed = total - balanced.length;
    balanced.push(...remaining.slice(0, needed));
  }

  // ── Final sort: interleave difficulties for curriculum effect ──
  // Instead of all easy → all medium → all hard, interleave so the model
  // sees varied difficulty throughout training. This follows curriculum
  // learning best practices.
  return interleaveDifficulties(balanced);
}

/**
 * Interleave pairs by difficulty for curriculum learning.
 * Pattern: easy, medium, easy, hard, easy, medium, medium, hard, ...
 * This ensures the model doesn't get a block of only hard pairs at the end.
 */
function interleaveDifficulties(pairs: GeneratedPair[]): GeneratedPair[] {
  const buckets: Record<DifficultyLevel, GeneratedPair[]> = {
    easy: [],
    medium: [],
    hard: [],
  };
  for (const p of pairs) buckets[p.difficulty].push(p);

  const result: GeneratedPair[] = [];
  const indices = { easy: 0, medium: 0, hard: 0 };

  // Round-robin with weighted sampling (more easy, fewer hard)
  const pattern: DifficultyLevel[] = ['easy', 'medium', 'easy', 'hard', 'medium', 'easy'];
  let patternIdx = 0;

  while (result.length < pairs.length) {
    const level = pattern[patternIdx % pattern.length];
    patternIdx++;

    if (indices[level] < buckets[level].length) {
      result.push(buckets[level][indices[level]]);
      indices[level]++;
    } else {
      // This tier is exhausted — pick from any available tier
      let added = false;
      for (const fallback of ['easy', 'medium', 'hard'] as DifficultyLevel[]) {
        if (indices[fallback] < buckets[fallback].length) {
          result.push(buckets[fallback][indices[fallback]]);
          indices[fallback]++;
          added = true;
          break;
        }
      }
      if (!added) break; // All tiers exhausted
    }
  }

  return result;
}
