// lib/workers/studio/seed-generator.ts
/**
 * Seed Generator — LLM API calls to produce seed training pairs
 *
 * Receives a BuiltPrompt from prompt-builder and sends it to the LLM.
 * Parses + validates the response using Zod schemas (not hope-based parsing).
 *
 * Key differences from v3:
 *   - Zod validation: every seed is validated against a strict schema
 *   - Truncation recovery: if the LLM truncates JSON, we recover gracefully
 *   - Retry with backoff: transient API failures don't kill the pipeline
 *   - Multi-turn extraction: seeds with followUp are parsed into multi-turn pairs
 *   - No static content: receives prompt from prompt-builder, adds nothing of its own
 *
 * Uses:
 *   zod → Runtime validation of LLM JSON output
 *
 * Cost: 1 LLM call × ~6K tokens ≈ $0.02
 */

import { z } from 'zod';
import { workerLogger } from '@/lib/logger';
import type { BuiltPrompt } from './prompt-builder';

// ============================================================================
// TYPES (exported — used by pair-expander and training-pair-worker)
// ============================================================================

export type DifficultyLevel = 'easy' | 'medium' | 'hard';

export interface SeedPair {
  userTemplate: string;          // Pattern with {column_name} placeholders
  assistantTemplate: string;     // Pattern with {column_name} placeholders
  usedColumns: string[];         // Which columns this seed references
  raw: {                         // Concrete example (filled with real data)
    user: string;
    assistant: string;
  };
  difficulty: DifficultyLevel;
  turnCount: number;             // 1 = single-turn, 2+ = multi-turn
  followUp?: {                   // Second turn if multi-turn
    user: string;
    assistant: string;
    userTemplate?: string;
    assistantTemplate?: string;
  };
}

export interface SeedGeneratorOptions {
  model?: string;
  temperature?: number;
  maxRetries?: number;
  apiKey?: string;               // Override ANTHROPIC_API_KEY
}

// ============================================================================
// ZOD SCHEMAS — Strict validation of LLM output
// ============================================================================

const SeedPairSchema = z.object({
  user: z.string().min(10),
  assistant: z.string().min(30),
  userPattern: z.string().optional(),
  assistantPattern: z.string().optional(),
  usedColumns: z.array(z.string()).optional().default([]),
  difficulty: z.enum(['easy', 'medium', 'hard']).optional().default('medium'),
  reasoning: z.string().optional(),
  followUp: z.object({
    user: z.string().min(5),
    assistant: z.string().min(20),
    userPattern: z.string().optional(),
    assistantPattern: z.string().optional(),
  }).optional(),
});

const SeedArraySchema = z.array(SeedPairSchema).min(1);

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULT_MODEL = 'claude-sonnet-4-20250514';
const DEFAULT_TEMPERATURE = 0.5;
const DEFAULT_MAX_TOKENS = 8192;
const DEFAULT_MAX_RETRIES = 2;
const RETRY_DELAY_MS = 3000;

// ============================================================================
// MAIN: generateSeeds
// ============================================================================

export async function generateSeeds(
  prompt: BuiltPrompt,
  options: SeedGeneratorOptions = {},
): Promise<SeedPair[]> {
  const apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY required for seed generation');

  const model = options.model || DEFAULT_MODEL;
  const temperature = options.temperature ?? DEFAULT_TEMPERATURE;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const delay = RETRY_DELAY_MS * Math.pow(2, attempt - 1);
      workerLogger.info({ attempt, delay }, `[SeedGen] Retrying in ${delay}ms...`);
      await sleep(delay);
    }

    try {
      const rawText = await callLLM(apiKey, model, temperature, prompt);
      const seeds = parseAndValidate(rawText);

      if (seeds.length === 0) {
        workerLogger.warn({ attempt }, '[SeedGen] LLM returned 0 valid seeds');
        lastError = new Error('Zero valid seeds parsed');
        continue;
      }

      workerLogger.info({
        seeds: seeds.length,
        difficulties: seeds.map(s => s.difficulty),
        multiTurn: seeds.filter(s => s.turnCount > 1).length,
      }, `[SeedGen] Generated ${seeds.length} seeds`);

      return seeds;

    } catch (err: any) {
      lastError = err;
      workerLogger.warn({ attempt, error: err.message }, '[SeedGen] Attempt failed');
    }
  }

  workerLogger.error({ error: lastError?.message }, '[SeedGen] All attempts failed');
  return [];
}

// ============================================================================
// LLM CALL — Single responsibility: send prompt, get text back
// ============================================================================

async function callLLM(
  apiKey: string,
  model: string,
  temperature: number,
  prompt: BuiltPrompt,
): Promise<string> {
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
      temperature,
      system: prompt.systemMessage,
      messages: [{ role: 'user', content: prompt.userMessage }],
    }),
  });

  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new Error(`API ${resp.status}: ${body.substring(0, 200)}`);
  }

  const data = await resp.json();
  const text = data.content?.[0]?.text || '';

  if (!text) throw new Error('Empty response from LLM');
  return text;
}

// ============================================================================
// PARSE & VALIDATE — Robust JSON extraction with Zod
// ============================================================================

function parseAndValidate(rawText: string): SeedPair[] {
  // ── Step 1: Clean the text ──
  let text = rawText.trim();

  // Strip markdown code fences if present
  if (text.startsWith('```')) {
    text = text.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
  }

  // ── Step 2: Try direct JSON parse ──
  let parsed: any[];
  try {
    parsed = JSON.parse(text);
  } catch {
    // ── Step 3: Truncation recovery ──
    // LLM may have been cut off mid-JSON. Find the last complete object.
    parsed = recoverTruncatedJSON(text);
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    workerLogger.warn('[SeedGen] Could not parse any valid JSON array');
    return [];
  }

  // ── Step 4: Validate each seed with Zod ──
  const validSeeds: SeedPair[] = [];

  for (let i = 0; i < parsed.length; i++) {
    const result = SeedPairSchema.safeParse(parsed[i]);
    if (!result.success) {
      workerLogger.debug({ index: i, errors: result.error.issues },
        '[SeedGen] Seed failed validation — skipping');
      continue;
    }

    const p = result.data;
    validSeeds.push({
      userTemplate: p.userPattern || p.user,
      assistantTemplate: p.assistantPattern || p.assistant,
      usedColumns: p.usedColumns,
      raw: { user: p.user, assistant: p.assistant },
      difficulty: p.difficulty,
      turnCount: p.followUp ? 2 : 1,
      followUp: p.followUp ? {
        user: p.followUp.user,
        assistant: p.followUp.assistant,
        userTemplate: p.followUp.userPattern,
        assistantTemplate: p.followUp.assistantPattern,
      } : undefined,
    });
  }

  return validSeeds;
}

/**
 * Attempt to recover a valid JSON array from truncated LLM output.
 *
 * Strategy: find the last complete object boundary and close the array.
 * This handles cases where the LLM hits max_tokens mid-output.
 */
function recoverTruncatedJSON(text: string): any[] {
  // Try progressively shorter substrings
  const candidates = [
    text.lastIndexOf('}]'),    // Clean end: ...}]
    text.lastIndexOf('},'),    // Cut after an object: ...},
    text.lastIndexOf('}'),     // Cut mid-array: ...}
  ];

  for (const pos of candidates) {
    if (pos <= 0) continue;

    let attempt = text.substring(0, pos + 1);

    // Ensure it ends with ]
    if (!attempt.endsWith(']')) {
      // Remove trailing comma if present
      attempt = attempt.replace(/,\s*$/, '');
      attempt += ']';
    }

    // Ensure it starts with [
    const arrayStart = attempt.indexOf('[');
    if (arrayStart >= 0) {
      attempt = attempt.substring(arrayStart);
    }

    try {
      const result = JSON.parse(attempt);
      if (Array.isArray(result) && result.length > 0) {
        workerLogger.info({ recovered: result.length },
          '[SeedGen] Recovered truncated JSON');
        return result;
      }
    } catch {
      continue;
    }
  }

  // Last resort: try to extract individual JSON objects with regex
  return extractIndividualObjects(text);
}

/**
 * Nuclear option: extract individual { } objects from malformed text.
 * Useful when the array wrapper is broken but individual objects are valid.
 */
function extractIndividualObjects(text: string): any[] {
  const objects: any[] = [];
  let depth = 0;
  let start = -1;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (text[i] === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          const obj = JSON.parse(text.substring(start, i + 1));
          if (obj.user && obj.assistant) objects.push(obj);
        } catch { /* skip malformed object */ }
        start = -1;
      }
    }
  }

  if (objects.length > 0) {
    workerLogger.info({ extracted: objects.length },
      '[SeedGen] Extracted individual objects from broken JSON');
  }

  return objects;
}

// ============================================================================
// UTILITY
// ============================================================================

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
