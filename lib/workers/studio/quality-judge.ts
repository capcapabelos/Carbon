// lib/workers/studio/quality-judge.ts
/**
 * Quality Judge — LLM-as-Reward-Model scoring
 *
 * Follows NVIDIA's Nemotron-4 340B Reward pattern:
 *   "The reward model grades responses on five attributes:
 *    helpfulness, correctness, coherence, complexity, and verbosity."
 *
 * Our 5 axes (adapted for training pair evaluation):
 *   1. coherence    — Does the response logically follow the input?
 *   2. fidelity     — Does it accurately reflect the source data?
 *   3. complexity   — How analytically deep is the response?
 *   4. utility      — Would this teach a model something valuable?
 *   5. naturalness  — Does it read like a real conversation?
 *
 * Architecture:
 *   - Batch processing: sends N pairs per LLM call (not 1 call per pair)
 *   - Zod validation: judge scores are validated, not trusted blindly
 *   - Weighted composite: utility + fidelity weighted higher (they matter most)
 *   - Threshold filtering: pairs below qualityThreshold are rejected
 *   - Graceful degradation: if judge call fails, pairs pass through with original scores
 *
 * Cost: 1-3 LLM calls × ~4K tokens each ≈ $0.03-0.08
 */

import { z } from 'zod';
import { workerLogger } from '@/lib/logger';
import { buildJudgePrompt, type PurposeConfig } from './prompt-builder';
import type { GeneratedPair } from './pair-expander';

// ============================================================================
// TYPES (exported — used by worker)
// ============================================================================

export interface JudgeScores {
  coherence: number;
  fidelity: number;
  complexity: number;
  utility: number;
  naturalness: number;
  overall: number;
}

export interface JudgeOptions {
  model?: string;
  batchSize?: number;
  apiKey?: string;
}

// ============================================================================
// ZOD SCHEMAS
// ============================================================================

const ScoreSchema = z.object({
  index: z.number(),
  coherence: z.number().min(0).max(1),
  fidelity: z.number().min(0).max(1),
  complexity: z.number().min(0).max(1),
  utility: z.number().min(0).max(1),
  naturalness: z.number().min(0).max(1),
});

const ScoreArraySchema = z.array(ScoreSchema);

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULT_MODEL = 'claude-sonnet-4-20250514';
const DEFAULT_BATCH_SIZE = 20;
const DEFAULT_MAX_TOKENS = 4096;

/**
 * Weight distribution for composite score.
 * Utility + fidelity are weighted highest because:
 *   - A pair that teaches nothing useful is worthless (utility)
 *   - A pair that hallucinates data is harmful (fidelity)
 * Coherence + naturalness are secondary quality signals.
 * Complexity ensures we don't just get trivial pairs.
 */
const SCORE_WEIGHTS = {
  coherence: 0.15,
  fidelity: 0.25,
  complexity: 0.20,
  utility: 0.25,
  naturalness: 0.15,
};

// ============================================================================
// MAIN: judgePairs
// ============================================================================

export async function judgePairs(
  pairs: GeneratedPair[],
  purpose: PurposeConfig,
  qualityThreshold: number,
  options: JudgeOptions = {},
): Promise<GeneratedPair[]> {
  const apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    workerLogger.warn('[Judge] No API key — passing all pairs through unjudged');
    return pairs;
  }

  const model = options.model || DEFAULT_MODEL;
  const batchSize = options.batchSize || DEFAULT_BATCH_SIZE;

  const judged: GeneratedPair[] = [];
  let totalRejected = 0;

  // ── Process in batches ──
  for (let i = 0; i < pairs.length; i += batchSize) {
    const batch = pairs.slice(i, i + batchSize);
    const scores = await judgeBatch(batch, purpose, apiKey, model);

    for (let j = 0; j < batch.length; j++) {
      const pair = batch[j];
      const score = scores.get(j);

      if (score) {
        pair.judgeScores = score;
        pair.qualityScore = score.overall;

        if (score.overall >= qualityThreshold) {
          judged.push(pair);
        } else {
          totalRejected++;
        }
      } else {
        // No score for this pair (judge didn't return it) — keep with original score
        judged.push(pair);
      }
    }
  }

  if (totalRejected > 0) {
    workerLogger.info({ rejected: totalRejected, kept: judged.length, threshold: qualityThreshold },
      `[Judge] Filtered: ${totalRejected} pairs below ${qualityThreshold} threshold`);
  }

  return judged;
}

// ============================================================================
// BATCH JUDGING — One LLM call per batch
// ============================================================================

async function judgeBatch(
  batch: GeneratedPair[],
  purpose: PurposeConfig,
  apiKey: string,
  model: string,
): Promise<Map<number, JudgeScores>> {
  const scoreMap = new Map<number, JudgeScores>();

  // Build pairs for the judge prompt
  const pairsForJudging = batch.map((p, idx) => ({
    index: idx,
    user: p.messages.find(m => m.role === 'user')?.content || '',
    assistant: p.messages.find(m => m.role === 'assistant')?.content || '',
  }));

  // Use prompt-builder's judge template (dynamic, not hardcoded)
  const judgePrompt = buildJudgePrompt(pairsForJudging, purpose);

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: DEFAULT_MAX_TOKENS,
        temperature: 0.1,   // Very low — we want consistent, reliable scoring
        messages: [{ role: 'user', content: judgePrompt }],
      }),
    });

    if (!resp.ok) {
      workerLogger.warn({ status: resp.status }, '[Judge] API call failed — passing batch through');
      return scoreMap;
    }

    const data = await resp.json();
    let text = (data.content?.[0]?.text || '').trim();

    // Clean markdown fences
    if (text.startsWith('```')) {
      text = text.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    }

    // Parse and validate with Zod
    let rawScores: any[];
    try {
      rawScores = JSON.parse(text);
    } catch {
      // Try truncation recovery
      rawScores = recoverScoresJSON(text);
    }

    if (!Array.isArray(rawScores)) return scoreMap;

    for (const raw of rawScores) {
      const result = ScoreSchema.safeParse(raw);
      if (!result.success) continue;

      const s = result.data;
      const overall = computeWeightedScore(s);

      scoreMap.set(s.index, {
        coherence: s.coherence,
        fidelity: s.fidelity,
        complexity: s.complexity,
        utility: s.utility,
        naturalness: s.naturalness,
        overall,
      });
    }

    workerLogger.debug({ scored: scoreMap.size, batch: batch.length },
      '[Judge] Batch scored');

  } catch (err: any) {
    workerLogger.warn({ error: err.message }, '[Judge] Batch failed — passing through');
  }

  return scoreMap;
}

// ============================================================================
// SCORING
// ============================================================================

function computeWeightedScore(scores: z.infer<typeof ScoreSchema>): number {
  const weighted =
    scores.coherence * SCORE_WEIGHTS.coherence +
    scores.fidelity * SCORE_WEIGHTS.fidelity +
    scores.complexity * SCORE_WEIGHTS.complexity +
    scores.utility * SCORE_WEIGHTS.utility +
    scores.naturalness * SCORE_WEIGHTS.naturalness;

  return Math.round(weighted * 100) / 100;
}

// ============================================================================
// JSON RECOVERY
// ============================================================================

function recoverScoresJSON(text: string): any[] {
  // Try to find the last valid object end
  const lastBracket = text.lastIndexOf('}');
  if (lastBracket <= 0) return [];

  let attempt = text.substring(0, lastBracket + 1);
  if (!attempt.endsWith(']')) {
    attempt = attempt.replace(/,\s*$/, '') + ']';
  }

  const arrayStart = attempt.indexOf('[');
  if (arrayStart >= 0) {
    attempt = attempt.substring(arrayStart);
  }

  try {
    const parsed = JSON.parse(attempt);
    if (Array.isArray(parsed)) return parsed;
  } catch { /* fall through */ }

  return [];
}
