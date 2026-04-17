// lib/workers/studio/pair-expander.ts
/**
 * Pair Expander — Template fill + 8 augmentation strategies
 *
 * Takes seed pairs from seed-generator and multiplies them:
 *   Phase A: Raw seeds become high-quality pairs (quality: 0.95)
 *   Phase B: Template fill — apply seed patterns to every data row (quality: computed)
 *   Phase C: Diversify — 8 augmentation strategies for variety (quality: 0.65-0.90)
 *
 * Augmentation strategies (inspired by Distilabel EvolInstruct + NeMo patterns):
 *   1. Question reformulation    — Swap instruction prefix
 *   2. Partial information        — Drop some columns (harder task)
 *   3. Entity crossover           — Swap values between rows
 *   4. Instruction format shift   — Imperative ↔ interrogative ↔ conditional
 *   5. Multi-turn wrapping        — Convert single-turn to conversation
 *   6. Specificity gradient       — Make input vague (numbers → "a certain amount")
 *   7. Column focus rotation      — Same data, different analytical angle
 *   8. Negation / edge case       — "What if the opposite?" / "What contradicts?"
 *
 * Cost: $0 — pure string manipulation, no API calls.
 */

import type { SeedPair, DifficultyLevel } from './seed-generator';
import type { SchemaProfile } from './schema-profiler';
import { fillTemplate } from './schema-profiler';

// ============================================================================
// TYPES (exported — used by quality-judge, dedup-balancer, worker)
// ============================================================================

export type { DifficultyLevel } from './seed-generator';

export interface TrainingMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GeneratedPair {
  messages: TrainingMessage[];
  qualityScore: number;
  tokenEstimate: number;
  sourceRowIds?: string[];
  phase: 'seed' | 'expand' | 'diversify';
  difficulty: DifficultyLevel;
  strategy?: string;
  judgeScores?: {
    coherence: number;
    fidelity: number;
    complexity: number;
    utility: number;
    naturalness: number;
    overall: number;
  };
}

// ============================================================================
// CONSTANTS
// ============================================================================

const QUESTION_PREFIXES = [
  'Based on this data, ',
  'Analyze the following: ',
  'Given the information below, ',
  'Please evaluate: ',
  'For the following case, ',
  'Review this and provide your assessment: ',
  'What can you determine from: ',
  'Looking at this record, ',
  'Consider the following data point: ',
  'A colleague asked me to review: ',
];

const FOCUS_ANGLES = [
  { prefix: 'Focus on the financial aspects of: ', filter: 'isNumeric' as const },
  { prefix: 'From a classification standpoint, assess: ', filter: 'isCategorial' as const },
  { prefix: 'What trends or patterns emerge from: ', filter: 'isText' as const },
  { prefix: 'Considering the timeline, analyze: ', filter: 'isTemporal' as const },
];

const NEGATION_FRAMES = [
  'What if the opposite were true? Given this data: ',
  'Identify any contradictions or anomalies in: ',
  'What would change your assessment if one of these values were different? ',
  'Play devil\'s advocate on this analysis: ',
];

const FOLLOW_UP_QUESTIONS = [
  'Can you elaborate on the key risk factors you identified?',
  'What specific actions would you recommend based on this analysis?',
  'How does this compare to industry benchmarks?',
  'What additional data would help refine this assessment?',
  'Can you break down the most critical finding in more detail?',
  'What are the second-order effects you see here?',
];

const IMPERATIVE_TEMPLATES = [
  'Analyze {{ topic }} and identify key patterns.',
  'Evaluate this {{ topic }} record and flag any concerns.',
  'Provide a comprehensive assessment of this {{ topic }}.',
  'Break down the following {{ topic }} data and summarize findings.',
];

const INTERROGATIVE_TEMPLATES = [
  'What are the most notable aspects of this {{ topic }}?',
  'How does this {{ topic }} compare to typical benchmarks?',
  'What risks or opportunities do you see in this {{ topic }}?',
  'What would you recommend based on this {{ topic }} data?',
];

// ============================================================================
// MAIN: expandPairs
// ============================================================================

export function expandPairs(
  seeds: SeedPair[],
  rows: Array<Record<string, any>>,
  systemPrompt: string,
  schema: SchemaProfile,
  maxPairs: number,
): GeneratedPair[] {
  if (seeds.length === 0 || rows.length === 0) return [];

  const allPairs: GeneratedPair[] = [];
  const seenUsers = new Set<string>();

  // ── Phase A: Raw seeds as high-quality pairs ──
  addRawSeeds(seeds, systemPrompt, allPairs, seenUsers, maxPairs);

  // ── Phase B: Template fill — apply patterns to data rows ──
  const fixedSeeds = reverseEngineerPlaceholders(seeds, rows);
  const expandTarget = Math.floor(maxPairs * 0.5);
  templateFill(fixedSeeds, rows, systemPrompt, schema, allPairs, seenUsers, expandTarget);

  // ── Phase C: Diversify — 8 strategies ──
  const diversifyTarget = maxPairs - allPairs.length;
  if (diversifyTarget > 0) {
    diversify(allPairs, rows, systemPrompt, schema, seenUsers, diversifyTarget);
  }

  return allPairs.slice(0, maxPairs);
}

// ============================================================================
// PHASE A: Raw seeds → pairs
// ============================================================================

function addRawSeeds(
  seeds: SeedPair[],
  systemPrompt: string,
  pairs: GeneratedPair[],
  seen: Set<string>,
  max: number,
): void {
  for (const seed of seeds) {
    if (pairs.length >= max) return;
    if (seen.has(seed.raw.user)) continue;
    seen.add(seed.raw.user);

    const messages: TrainingMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: seed.raw.user },
      { role: 'assistant', content: seed.raw.assistant },
    ];

    // Add follow-up turns if present
    if (seed.followUp) {
      messages.push(
        { role: 'user', content: seed.followUp.user },
        { role: 'assistant', content: seed.followUp.assistant },
      );
    }

    pairs.push({
      messages,
      qualityScore: 0.95,
      tokenEstimate: estimateTokens(messages),
      phase: 'seed',
      difficulty: seed.difficulty,
    });
  }
}

// ============================================================================
// PHASE B: Template fill with validation
// ============================================================================

/**
 * Fix seeds that don't have {placeholders} by reverse-engineering
 * which values from Row 1 appear in the seed text.
 * Sort by value length DESC to avoid partial replacements.
 */
function reverseEngineerPlaceholders(
  seeds: SeedPair[],
  rows: Array<Record<string, any>>,
): SeedPair[] {
  if (rows.length === 0) return seeds;
  const firstRow = rows[0];

  return seeds.map(seed => {
    const hasUser = seed.userTemplate.includes('{');
    const hasAssistant = seed.assistantTemplate.includes('{');
    if (hasUser && hasAssistant) return seed;

    let userPattern = seed.raw.user;
    let assistantPattern = seed.raw.assistant;
    const usedCols: string[] = [];

    // Sort entries by value length DESC — longer values replaced first
    const entries = Object.entries(firstRow)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([k, v]) => [k, String(v)] as const)
      .filter(([, v]) => v.length >= 2 && v.length <= 200)
      .sort((a, b) => b[1].length - a[1].length);

    for (const [colName, strVal] of entries) {
      const escaped = strVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'g');

      if (regex.test(userPattern)) {
        userPattern = userPattern.replace(regex, `{${colName}}`);
        usedCols.push(colName);
      }
      const regex2 = new RegExp(escaped, 'g');
      if (regex2.test(assistantPattern)) {
        assistantPattern = assistantPattern.replace(regex2, `{${colName}}`);
        if (!usedCols.includes(colName)) usedCols.push(colName);
      }
    }

    if (usedCols.length === 0) return seed;

    return {
      ...seed,
      userTemplate: userPattern,
      assistantTemplate: assistantPattern,
      usedColumns: [...new Set([...seed.usedColumns, ...usedCols])],
    };
  });
}

function templateFill(
  seeds: SeedPair[],
  rows: Array<Record<string, any>>,
  systemPrompt: string,
  schema: SchemaProfile,
  pairs: GeneratedPair[],
  seen: Set<string>,
  maxExpand: number,
): void {
  for (const seed of seeds) {
    const hasPlaceholders = seed.userTemplate.includes('{') || seed.assistantTemplate.includes('{');
    if (!hasPlaceholders) continue;

    for (const row of rows) {
      if (pairs.length >= maxExpand + seeds.length) return;

      const userContent = fillTemplate(seed.userTemplate, row);
      const assistantContent = fillTemplate(seed.assistantTemplate, row);

      // ── Validation gates ──
      if (!passesCoherenceCheck(userContent, assistantContent)) continue;

      const unfilledCount =
        (userContent.match(/\[[^\]]+\]/g) || []).length +
        (assistantContent.match(/\[[^\]]+\]/g) || []).length;
      if (unfilledCount > 2) continue;

      if (assistantContent === seed.assistantTemplate && userContent === seed.userTemplate) continue;
      if (userContent.trim().length < 15 || assistantContent.trim().length < 30) continue;
      if (seen.has(userContent)) continue;
      seen.add(userContent);

      const quality = computeExpandQuality(userContent, assistantContent, row, seed, schema);

      pairs.push({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
          { role: 'assistant', content: assistantContent },
        ],
        qualityScore: quality,
        tokenEstimate: estimateTokens([
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
          { role: 'assistant', content: assistantContent },
        ]),
        sourceRowIds: [String(rows.indexOf(row))],
        phase: 'expand',
        difficulty: seed.difficulty,
      });
    }
  }
}

// ============================================================================
// PHASE C: 8 diversification strategies
// ============================================================================

function diversify(
  existingPairs: GeneratedPair[],
  rows: Array<Record<string, any>>,
  systemPrompt: string,
  schema: SchemaProfile,
  seen: Set<string>,
  budget: number,
): void {
  const diversified: GeneratedPair[] = [];
  const budgetPerStrategy = Math.ceil(budget / 8);
  const strategyCounts: Record<string, number> = {};

  // Only diversify from expand pairs (not seeds — seeds are already optimal)
  const expandPairs = existingPairs.filter(p => p.phase === 'expand');
  const sourcePairs = expandPairs.length > 0 ? expandPairs : existingPairs;

  for (const pair of sourcePairs) {
    if (diversified.length >= budget) break;

    const userMsg = pair.messages.find(m => m.role === 'user')?.content || '';
    const assistantMsg = pair.messages.find(m => m.role === 'assistant')?.content || '';
    const dataPortion = extractDataPortion(userMsg);

    // ── 1. Question reformulation ──
    if (canAddStrategy(strategyCounts, 'reformulate', budgetPerStrategy)) {
      const prefix = pick(QUESTION_PREFIXES);
      const core = stripPrefix(userMsg);
      if (core.length > 20) {
        const newUser = prefix + core;
        if (tryAddDiversified(newUser, assistantMsg, systemPrompt, pair, 'reformulate', 0.90, seen, diversified)) {
          strategyCounts['reformulate'] = (strategyCounts['reformulate'] || 0) + 1;
        }
      }
    }

    // ── 2. Partial information ──
    if (canAddStrategy(strategyCounts, 'partial', budgetPerStrategy) && userMsg.length > 100) {
      const partial = dropSentences(userMsg, 0.6);
      if (partial && partial.length > 30) {
        const newDifficulty: DifficultyLevel = pair.difficulty === 'easy' ? 'medium' : 'hard';
        if (tryAddDiversified(partial, assistantMsg, systemPrompt, { ...pair, difficulty: newDifficulty }, 'partial_info', 0.85, seen, diversified)) {
          strategyCounts['partial'] = (strategyCounts['partial'] || 0) + 1;
        }
      }
    }

    // ── 3. Entity crossover ──
    if (canAddStrategy(strategyCounts, 'crossover', budgetPerStrategy) && rows.length > 5 && pair.sourceRowIds) {
      const originalIdx = Number(pair.sourceRowIds[0]);
      const randomRow = rows[Math.floor(Math.random() * rows.length)];
      const originalRow = rows[originalIdx] || {};
      const crossed = crossEntities(userMsg, originalRow, randomRow);
      if (crossed && crossed !== userMsg) {
        if (tryAddDiversified(crossed, assistantMsg, systemPrompt, pair, 'entity_crossover', 0.70, seen, diversified)) {
          strategyCounts['crossover'] = (strategyCounts['crossover'] || 0) + 1;
        }
      }
    }

    // ── 4. Instruction format shift ──
    if (canAddStrategy(strategyCounts, 'format', budgetPerStrategy) && dataPortion.length > 30) {
      const templates = [...IMPERATIVE_TEMPLATES, ...INTERROGATIVE_TEMPLATES];
      const template = pick(templates);
      const topic = extractTopicWords(userMsg);
      const newUser = template.replace('{{ topic }}', topic) + ' ' + dataPortion;
      if (tryAddDiversified(newUser, assistantMsg, systemPrompt, pair, 'format_shift', 0.85, seen, diversified)) {
        strategyCounts['format'] = (strategyCounts['format'] || 0) + 1;
      }
    }

    // ── 5. Multi-turn wrapping ──
    if (canAddStrategy(strategyCounts, 'multiturn', budgetPerStrategy) && assistantMsg.length > 200) {
      const paragraphs = assistantMsg.split(/\n\n/).filter(p => p.trim().length > 30);
      if (paragraphs.length >= 2) {
        const initial = paragraphs[0];
        const deeper = paragraphs.slice(1).join('\n\n');
        const followUp = pick(FOLLOW_UP_QUESTIONS);
        const multiKey = userMsg + '||' + followUp;
        if (!seen.has(multiKey)) {
          seen.add(multiKey);
          const newDifficulty: DifficultyLevel = Math.random() > 0.5 ? 'medium' : 'hard';
          diversified.push({
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userMsg },
              { role: 'assistant', content: initial + '\n\nWould you like me to go deeper on any of these points?' },
              { role: 'user', content: followUp },
              { role: 'assistant', content: deeper },
            ],
            qualityScore: pair.qualityScore * 0.80,
            tokenEstimate: estimateTokens([
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userMsg },
              { role: 'assistant', content: assistantMsg },
              { role: 'user', content: followUp },
              { role: 'assistant', content: deeper },
            ]),
            phase: 'diversify',
            difficulty: newDifficulty,
            strategy: 'multi_turn',
          });
          strategyCounts['multiturn'] = (strategyCounts['multiturn'] || 0) + 1;
        }
      }
    }

    // ── 6. Specificity gradient (make vague) ──
    if (canAddStrategy(strategyCounts, 'specificity', budgetPerStrategy) && userMsg.length > 80) {
      const vague = vagueify(userMsg);
      if (vague !== userMsg) {
        if (tryAddDiversified(vague, assistantMsg, systemPrompt, { ...pair, difficulty: 'hard' }, 'specificity_gradient', 0.75, seen, diversified)) {
          strategyCounts['specificity'] = (strategyCounts['specificity'] || 0) + 1;
        }
      }
    }

    // ── 7. Column focus rotation ──
    if (canAddStrategy(strategyCounts, 'focus', budgetPerStrategy) && dataPortion.length > 30) {
      const angle = pick(FOCUS_ANGLES);
      const focused = angle.prefix + dataPortion;
      if (tryAddDiversified(focused, assistantMsg, systemPrompt, pair, 'focus_rotation', 0.80, seen, diversified)) {
        strategyCounts['focus'] = (strategyCounts['focus'] || 0) + 1;
      }
    }

    // ── 8. Negation / edge case ──
    if (canAddStrategy(strategyCounts, 'negation', budgetPerStrategy) && dataPortion.length > 30) {
      const frame = pick(NEGATION_FRAMES);
      const negated = frame + dataPortion;
      if (tryAddDiversified(negated, assistantMsg, systemPrompt, { ...pair, difficulty: 'hard' }, 'negation', 0.70, seen, diversified)) {
        strategyCounts['negation'] = (strategyCounts['negation'] || 0) + 1;
      }
    }
  }

  // Append diversified pairs to the existing array
  existingPairs.push(...diversified);
}

// ============================================================================
// HELPERS
// ============================================================================

function tryAddDiversified(
  newUser: string,
  assistantMsg: string,
  systemPrompt: string,
  sourcePair: Pick<GeneratedPair, 'qualityScore' | 'difficulty'>,
  strategy: string,
  qualityMultiplier: number,
  seen: Set<string>,
  target: GeneratedPair[],
): boolean {
  if (seen.has(newUser)) return false;
  seen.add(newUser);
  target.push({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: newUser },
      { role: 'assistant', content: assistantMsg },
    ],
    qualityScore: Math.round(sourcePair.qualityScore * qualityMultiplier * 100) / 100,
    tokenEstimate: estimateTokens([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: newUser },
      { role: 'assistant', content: assistantMsg },
    ]),
    phase: 'diversify',
    difficulty: sourcePair.difficulty,
    strategy,
  });
  return true;
}

function canAddStrategy(counts: Record<string, number>, name: string, budget: number): boolean {
  return (counts[name] || 0) < budget;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function stripPrefix(text: string): string {
  return text.replace(
    /^(Based on|Analyze|Given|Please|For the|Review|What can|Looking at|Consider|A colleague)[^:]*[,:]\s*/i,
    '',
  );
}

function extractDataPortion(text: string): string {
  const colonIdx = text.indexOf(':');
  if (colonIdx > 0 && colonIdx < 80) return text.substring(colonIdx + 1).trim();
  return text;
}

function extractTopicWords(text: string): string {
  const words = text.split(/\s+/).filter(w => w.length > 5).slice(0, 3);
  return words.join(' ') || 'this record';
}

function dropSentences(text: string, keepRatio: number): string | null {
  const sentences = text.split(/[.|\n]/).filter(s => s.trim().length > 10);
  if (sentences.length <= 2) return null;
  const keepCount = Math.max(2, Math.ceil(sentences.length * keepRatio));
  const shuffled = [...sentences].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, keepCount).join('. ') + '.';
}

function vagueify(text: string): string {
  return text
    .replace(/\d+(\.\d+)?%/g, 'a certain percentage')
    .replace(/\$[\d,]+(\.\d+)?/g, 'a notable amount')
    .replace(/\d{4}(-\d{2}){1,2}/g, 'recently')
    .replace(/\b\d{3,}\b/g, 'several');
}

function crossEntities(
  text: string,
  originalRow: Record<string, any>,
  randomRow: Record<string, any>,
): string | null {
  let crossed = text;
  let swapCount = 0;

  for (const [key, val] of Object.entries(randomRow)) {
    if (val === null || val === undefined) continue;
    const strVal = String(val);
    if (strVal.length < 2 || strVal.length > 100) continue;

    const origVal = originalRow[key];
    if (!origVal || origVal === val) continue;
    const origStr = String(origVal);
    if (origStr.length < 2) continue;

    const escaped = origStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'g');
    if (regex.test(crossed)) {
      crossed = crossed.replace(regex, strVal);
      swapCount++;
      if (swapCount >= 3) break; // Don't swap everything
    }
  }

  return swapCount >= 1 ? crossed : null;
}

/**
 * Check if a filled template is semantically coherent.
 * Rejects nonsensical fills like "the high value of 0" or "significant null".
 */
function passesCoherenceCheck(user: string, assistant: string): boolean {
  if (user.includes('[') && user.includes(']')) {
    const unfilled = (user.match(/\[[^\]]+\]/g) || []).length;
    const totalWords = user.split(/\s+/).length;
    if (unfilled > totalWords * 0.3) return false;
  }

  if (assistant.trim().length < 30) return false;

  const incoherent = [
    /(?:high|significant|large|major|substantial)\s+(?:value|amount|number)\s+(?:of\s+)?(?:0|null|undefined|NaN|none)/i,
    /(?:increased|grew|surged|jumped)\s+(?:by|to)\s+(?:0|null|undefined)/i,
  ];
  for (const pattern of incoherent) {
    if (pattern.test(assistant)) return false;
  }

  return true;
}

/**
 * Compute quality based on data characteristics, not hardcoded.
 */
function computeExpandQuality(
  user: string, assistant: string,
  row: Record<string, any>, seed: SeedPair, schema: SchemaProfile,
): number {
  let score = 0.50;

  // Fill completeness
  const totalPlaceholders = seed.usedColumns.length;
  const unfilled = (user.match(/\[[^\]]+\]/g) || []).length +
                   (assistant.match(/\[[^\]]+\]/g) || []).length;
  score += (1 - unfilled / Math.max(totalPlaceholders * 2, 1)) * 0.20;

  // Data richness
  let rich = 0;
  for (const col of seed.usedColumns) {
    if (row[col] !== null && row[col] !== undefined && String(row[col]).length > 3) rich++;
  }
  score += (rich / Math.max(seed.usedColumns.length, 1)) * 0.15;

  // Response length
  if (assistant.length > 200) score += 0.10;
  else if (assistant.length > 100) score += 0.05;

  // Column coverage
  score += Math.min(seed.usedColumns.length / Math.max(schema.columns.length, 1), 1) * 0.05;

  return Math.min(1, Math.round(score * 100) / 100);
}

function estimateTokens(messages: TrainingMessage[]): number {
  return Math.ceil(messages.reduce((s, m) => s + m.content.length, 0) / 4);
}
