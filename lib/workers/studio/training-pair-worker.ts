// lib/workers/studio/training-pair-worker.ts — v3
/**
 * Training Pair Generation Worker — Seed → Expand → Diversify
 *
 * ┌─────────────────────────────────────────────────────────────────────┐
 * │  PHASE 1: SEED — 1 LLM call, ~$0.01                               │
 * │                                                                     │
 * │  Send: schema profile + 3 sample rows + purpose config              │
 * │  Receive: 5 "seed" pairs — the PATTERNS of input→output mapping    │
 * │  The LLM's job is to understand the pattern, not process data.      │
 * ├─────────────────────────────────────────────────────────────────────┤
 * │  PHASE 2: EXPAND — 0 LLM tokens                                    │
 * │                                                                     │
 * │  Parse seeds to extract patterns:                                   │
 * │    - Which columns does the "user" message reference?               │
 * │    - How is the "assistant" response structured?                    │
 * │    - What format/style does the output use?                         │
 * │  Apply patterns to every sampled row → hundreds of pairs.           │
 * ├─────────────────────────────────────────────────────────────────────┤
 * │  PHASE 3: DIVERSIFY — 0 LLM tokens                                 │
 * │                                                                     │
 * │  Programmatic augmentation:                                         │
 * │    - Value swapping between rows (mix column values)                │
 * │    - Question reformulation (5 question templates per seed)         │
 * │    - Partial information (randomly omit some fields)                │
 * └─────────────────────────────────────────────────────────────────────┘
 *
 * COST MODEL (any dataset size, any pair target):
 *   Phase 1: 1 call × ~4K tokens = ~$0.01
 *   Phase 2: 0 tokens
 *   Phase 3: 0 tokens
 *   TOTAL: ~$0.01 always
 *
 *   8 rows → 24 pairs   → ~20s
 *   1K rows → 500 pairs  → ~25s
 *   60M rows → 500 pairs → ~30s
 */

import { Worker, Job, Queue } from 'bullmq';
import { getRedisConnection, createRedisConnection } from '@/lib/queues/redis';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import {
  analyzeSchema, fillTemplate,
  type SchemaProfile,
} from './labeling-functions';

// ============================================================================
// TYPES
// ============================================================================

export interface PairGenerationJobData {
  userId: string;
  trainingRunId: string;
  purposes: Array<{
    id: string;
    title: string;
    taskType: string;
    systemPrompt: string;
    inputTemplate: string;
    outputFormat: string;
  }>;
  dataSources: Array<{
    id: string;
    name: string;
    type: string;
    sourceType: 'dataset' | 'knowledge' | 'twin';
    count: number;
  }>;
  config: {
    maxPairsPerPurpose: number;
    batchSize: number;
  };
}

interface TrainingMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface GeneratedPair {
  messages: TrainingMessage[];
  qualityScore: number;
  tokenEstimate: number;
  sourceRowIds?: string[];
  phase: 'seed' | 'expand' | 'diversify';
}

interface SeedPair {
  userTemplate: string;   // The pattern: "Given customer {name} with {amount}..."
  assistantTemplate: string; // The pattern: "Classification: {category}, Risk: ..."
  usedColumns: string[];  // Which columns the seed references
  raw: { user: string; assistant: string }; // Original seed text
}

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULTS = {
  MAX_PAIRS_PER_PURPOSE: 500,
  SAMPLE_SIZE: 1000,       // Rows to sample for expansion
  SEED_COUNT: 5,           // Seeds per LLM call
  SEED_SAMPLE_ROWS: 3,    // Rows to show LLM for seeding
  DIVERSIFY_TEMPLATES: 4,  // Question reformulations per seed
};

const QUEUE_NAME = 'studio-training-pairs';

// ============================================================================
// QUEUE
// ============================================================================

let pairQueue: Queue | null = null;

export function getPairQueue(): Queue {
  if (!pairQueue) pairQueue = new Queue(QUEUE_NAME, { connection: getRedisConnection() });
  return pairQueue;
}

export async function enqueuePairGeneration(data: PairGenerationJobData): Promise<string> {
  const queue = getPairQueue();
  const jobId = `pairs_${data.trainingRunId}`;
  await queue.add('generate-pairs', data, {
    jobId,
    removeOnComplete: { age: 3600 },
    removeOnFail: { age: 1800 },
    attempts: 2,
    backoff: { type: 'exponential', delay: 5000 },
  });
  return jobId;
}

// ============================================================================
// DATA SAMPLING
// ============================================================================

async function sampleDatasetRows(
  userId: string, datasetId: string, maxSample: number,
): Promise<{ rows: Array<{ rowIndex: number; data: Record<string, any> }>; totalCount: number }> {
  const { rows: [meta] } = await workerDb.query(
    `SELECT row_count FROM datasets WHERE id = $1 AND user_id = $2`, [datasetId, userId],
  );
  const total = meta?.row_count || 0;
  if (total === 0) return { rows: [], totalCount: 0 };

  const sampleSize = Math.min(maxSample, total);
  let query: string;
  let params: any[];

  if (total <= sampleSize) {
    query = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 ORDER BY row_index LIMIT $2`;
    params = [datasetId, sampleSize];
  } else {
    const step = Math.floor(total / sampleSize);
    query = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1 AND row_index % $2 = 0 LIMIT $3`;
    params = [datasetId, step, sampleSize];
  }

  const { rows } = await workerDb.query(query, params);
  return {
    rows: rows.map((r: any) => ({ rowIndex: r.row_index, data: r.data })),
    totalCount: total,
  };
}

async function sampleTwinInstances(userId: string, typeId: string, max: number): Promise<Array<Record<string, any>>> {
  const { neo4jQuery } = await import('@/lib/db/neo4j');
  const instances = await neo4jQuery<any>(
    `MATCH (o:Object {userId: $userId, objectTypeId: $typeId})
     RETURN o.id AS id, o.name AS name, properties(o) AS props LIMIT $limit`,
    { userId, typeId, limit: max }, 'READ',
  );
  return instances.map((i: any) => {
    const clean: Record<string, any> = { name: i.name };
    for (const [k, v] of Object.entries(i.props || {})) {
      if (!k.startsWith('_') && !['userId', 'objectTypeId', 'id'].includes(k)) clean[k] = v;
    }
    return clean;
  });
}

async function sampleKnowledgeContent(userId: string, itemId: string, itemType: string, max: number): Promise<Array<Record<string, any>>> {
  const query = itemType === 'folder'
    ? `SELECT name, metadata FROM project_files WHERE parent_id = $1 AND user_id = $2 AND trash_status = 'active' ORDER BY name LIMIT $3`
    : `SELECT name, metadata FROM project_files WHERE id = $1 AND user_id = $2 LIMIT $3`;
  const { rows } = await workerDb.query(query, [itemId, userId, max]);
  return rows.map((r: any) => ({
    name: r.name,
    content: r.metadata?.content || r.metadata?.summary || '',
    topics: (r.metadata?.topics || []).join(', '),
  })).filter((r: any) => r.content);
}

// ============================================================================
// PHASE 1: SEED — One LLM call to learn the pattern
// ============================================================================

async function generateSeeds(
  purpose: PairGenerationJobData['purposes'][0],
  schema: SchemaProfile,
  sampleRows: Array<Record<string, any>>,
): Promise<SeedPair[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY required');

  // Build a compact schema summary
  const schemaSummary = schema.columns.map(c => {
    const parts = [`${c.name} (${c.type})`];
    if (c.isCategorial) parts.push(`categories: ${c.topValues.slice(0, 5).map(v => v.value).join(', ')}`);
    if (c.numericRange) parts.push(`range: ${c.numericRange.min}-${c.numericRange.max}`);
    if (c.isText) parts.push(`text, avg ${c.avgLength} chars`);
    return parts.join(' | ');
  }).join('\n');

  // Show only 3 sample rows
  const rowSamples = sampleRows.slice(0, DEFAULTS.SEED_SAMPLE_ROWS).map((row, i) =>
    `Row ${i + 1}: ${Object.entries(row).map(([k, v]) => `${k}=${String(v ?? '').substring(0, 80)}`).join(', ')}`
  ).join('\n');

  // List exact column names for the LLM to use
  const columnNames = schema.columns.map(c => c.name);

  const prompt = `You are designing training data patterns for fine-tuning. 

Task: "${purpose.title}" (${purpose.taskType})
System prompt: ${purpose.systemPrompt}
${purpose.inputTemplate ? `Input template: ${purpose.inputTemplate}` : ''}
${purpose.outputFormat ? `Output format: ${purpose.outputFormat}` : ''}

Data columns (use EXACTLY these names in {placeholders}):
${columnNames.join(', ')}

Column details:
${schemaSummary}

Sample rows:
${rowSamples}

Generate exactly ${DEFAULTS.SEED_COUNT} seed training pairs.

CRITICAL: In "userPattern" and "assistantPattern", use {exact_column_name} placeholders from the column list above. Example: if column is "customer_name", use {customer_name} not {name} or {Customer Name}.

Respond ONLY with valid JSON array:
[{
  "user": "concrete example user message using Row 1 values",
  "assistant": "concrete example assistant response",
  "userPattern": "same message but with {column_name} placeholders instead of values",
  "assistantPattern": "same response but with {column_name} placeholders instead of values",
  "usedColumns": ["col1", "col2"]
}, ...]`;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 4096,
        temperature: 0.7,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!resp.ok) throw new Error(`API ${resp.status}`);
    const data = await resp.json();
    let text = data.content?.[0]?.text || '';

    // Parse (with truncation recovery)
    text = text.trim();
    if (text.startsWith('```')) text = text.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');

    let parsed: any[];
    try {
      parsed = JSON.parse(text);
    } catch {
      const lastGood = Math.max(text.lastIndexOf('}]'), text.lastIndexOf('},'));
      if (lastGood > 0) {
        let truncated = text.substring(0, lastGood + 1);
        if (!truncated.endsWith(']')) truncated += ']';
        parsed = JSON.parse(truncated);
      } else {
        return [];
      }
    }

    if (!Array.isArray(parsed)) return [];

    return parsed.filter(p => p.user && p.assistant).map(p => ({
      userTemplate: p.userPattern || p.user,
      assistantTemplate: p.assistantPattern || p.assistant,
      usedColumns: p.usedColumns || [],
      raw: { user: p.user, assistant: p.assistant },
    }));
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '[Seed] LLM call failed');
    return [];
  }
}

// ============================================================================
// PHASE 1b: CANVAS AGENT SEEDS — Reasoning/planning pairs (not JSON workflows)
// ============================================================================
// Canvas agent models learn WHAT to build and HOW to reason about it.
// The actual JSON output format ({ nodes, connections }) is injected at runtime
// by the agent-route.ts RESPONSE_FORMAT_DIRECTIVE — NOT baked into training.
//
// This produces pairs like:
//   user: "Build a pipeline that monitors OneDrive for new files and sends alerts via Gmail"
//   assistant: "Plan: 1) OneDrive Trigger — watches for new files in the target folder
//     2) Function — extracts file metadata (name, size, type, modified date)
//     3) IF — filters by file type (.csv, .xlsx only)
//     4) Gmail — sends notification with file details to the team
//     Connection flow: trigger → extract → filter → notify.
//     Error handling: add an error branch on the IF node for unsupported file types."

function isCanvasAgentPurpose(purpose: PairGenerationJobData['purposes'][0]): boolean {
  return purpose.taskType.startsWith('canvas-agent') || purpose.taskType.startsWith('canvas-orchestrator');
}

async function generateCanvasAgentSeeds(
  purpose: PairGenerationJobData['purposes'][0],
  schema: SchemaProfile,
  sampleRows: Array<Record<string, any>>,
): Promise<SeedPair[]> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY required');

  // Extract the operating mode from taskType (canvas-agent:collaborative → collaborative)
  const mode = purpose.taskType.split(':')[1] || 'collaborative';

  // Extract the mission from the system prompt if present
  const missionMatch = purpose.systemPrompt.match(/\[Agent Mission\]\s*([\s\S]*?)(?:\[Output Format\]|$)/);
  const mission = missionMatch?.[1]?.trim() || '';

  // Extract the core expertise (before the [Canvas Agent Directives] block)
  const corePrompt = purpose.systemPrompt.split('[Canvas Agent Directives]')[0].trim();

  // Build context about the user's data domain (so seeds are domain-relevant)
  const domainContext = schema.columns.length > 0
    ? `The user works with data that includes: ${schema.columns.slice(0, 10).map(c => `${c.name} (${c.type}${c.isCategorial ? ', categories: ' + c.topValues.slice(0, 3).map(v => v.value).join('/') : ''})`).join(', ')}.`
    : '';

  const sampleContext = sampleRows.length > 0
    ? `Sample data row: ${Object.entries(sampleRows[0]).slice(0, 8).map(([k, v]) => `${k}=${String(v ?? '').substring(0, 60)}`).join(', ')}`
    : '';

  const prompt = `You are generating training data for a Canvas Agent — an AI that designs automation workflows on a visual node canvas.

Agent expertise: ${corePrompt}
${mission ? `Agent mission: ${mission}` : ''}
Operating mode: ${mode}
${domainContext}
${sampleContext}

Generate exactly ${DEFAULTS.SEED_COUNT * 3} training pairs. Each pair is a user request and the agent's REASONING response.

CRITICAL RULES:
- The "assistant" response must be a PLANNING/REASONING response — describing step-by-step what nodes to use, how to connect them, and why
- NEVER include raw JSON in the assistant response. The agent learns to THINK about workflows, not to output JSON (JSON formatting is handled at runtime)
- Include concrete node names: scheduleTrigger, httpRequest, gmail, function, if, webhook, awsLambda, googleSheets, slack, oneDrive, s3, postgres, mysql, etc.
- Vary complexity: some simple (2-3 nodes), some medium (4-6 nodes), some complex (7+ nodes with branches)
- Vary request styles: some direct ("build X"), some vague ("I need to automate Y"), some iterative ("add error handling to the pipeline")
- Include reasoning about: node selection, connection flow, parameter considerations, error handling, scheduling
- Reference the user's domain when relevant

Respond ONLY with valid JSON array:
[{
  "user": "natural language request for building a workflow",
  "assistant": "detailed reasoning: what nodes to use, how to connect them, why this design, parameter considerations, error handling approach",
  "userPattern": "generalized version with {domain_concept} placeholders where applicable",
  "assistantPattern": "generalized reasoning pattern",
  "usedColumns": []
}, ...]`;

  try {
    const resp = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        max_tokens: 8192,     // More room — reasoning pairs are verbose but not JSON-massive
        temperature: 0.8,     // Higher creativity for diverse workflow designs
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!resp.ok) throw new Error(`API ${resp.status}`);
    const data = await resp.json();
    let text = data.content?.[0]?.text || '';

    text = text.trim();
    if (text.startsWith('```')) text = text.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');

    let parsed: any[];
    try {
      parsed = JSON.parse(text);
    } catch {
      const lastGood = Math.max(text.lastIndexOf('}]'), text.lastIndexOf('},'));
      if (lastGood > 0) {
        let truncated = text.substring(0, lastGood + 1);
        if (!truncated.endsWith(']')) truncated += ']';
        parsed = JSON.parse(truncated);
      } else {
        return [];
      }
    }

    if (!Array.isArray(parsed)) return [];

    workerLogger.info({ count: parsed.length }, '[Canvas Agent Seed] Generated reasoning pairs');

    return parsed.filter(p => p.user && p.assistant).map(p => ({
      userTemplate: p.userPattern || p.user,
      assistantTemplate: p.assistantPattern || p.assistant,
      usedColumns: p.usedColumns || [],
      raw: { user: p.user, assistant: p.assistant },
    }));
  } catch (err: any) {
    workerLogger.error({ error: err.message }, '[Canvas Agent Seed] LLM call failed');
    return [];
  }
}

// ============================================================================
// PHASE 2b: CANVAS AGENT EXPAND — Diversify reasoning with domain variations
// ============================================================================
// Unlike classic expand (which fills templates with row data), canvas agent expand
// creates variations of the reasoning seeds by combining different workflow scenarios.

function expandCanvasAgentSeeds(
  seeds: SeedPair[],
  systemPrompt: string,
  maxPairs: number,
): GeneratedPair[] {
  if (seeds.length === 0) return [];

  const pairs: GeneratedPair[] = [];
  const seenUsers = new Set<string>();

  // Add raw seeds as high-quality pairs
  for (const seed of seeds) {
    seenUsers.add(seed.raw.user);
    pairs.push({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: seed.raw.user },
        { role: 'assistant', content: seed.raw.assistant },
      ],
      qualityScore: 0.92,
      tokenEstimate: Math.ceil((systemPrompt.length + seed.raw.user.length + seed.raw.assistant.length) / 4),
      phase: 'seed',
    });
    if (pairs.length >= maxPairs) return pairs;
  }

  // Diversify with request reformulations specific to canvas agents
  const CANVAS_PREFIXES = [
    'I need a workflow that ',
    'Can you build an automation for ',
    'Design a pipeline to ',
    'Set up a flow that ',
    'Create an automated process for ',
    'I want to automate ',
    'Help me build a workflow for ',
    'Build me a canvas that handles ',
  ];

  const CANVAS_SUFFIXES = [
    '',
    ' Make it robust with error handling.',
    ' It should run on a schedule.',
    ' Include logging at each step.',
    ' Add retry logic for API calls.',
    ' Keep it simple and maintainable.',
  ];

  for (const seed of seeds) {
    if (pairs.length >= maxPairs) break;

    // Extract the core intent from the user message
    const coreIntent = seed.raw.user
      .replace(/^(Build|Create|Design|Set up|I need|Can you|Help me)[^a-z]*/i, '')
      .trim();

    if (coreIntent.length < 15) continue;

    // Generate 2 variations per seed
    for (let v = 0; v < 2; v++) {
      if (pairs.length >= maxPairs) break;

      const prefix = CANVAS_PREFIXES[Math.floor(Math.random() * CANVAS_PREFIXES.length)];
      const suffix = CANVAS_SUFFIXES[Math.floor(Math.random() * CANVAS_SUFFIXES.length)];
      const newUser = prefix + coreIntent + suffix;

      if (seenUsers.has(newUser)) continue;
      seenUsers.add(newUser);

      pairs.push({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: newUser },
          { role: 'assistant', content: seed.raw.assistant },
        ],
        qualityScore: 0.78,
        tokenEstimate: Math.ceil((systemPrompt.length + newUser.length + seed.raw.assistant.length) / 4),
        phase: 'expand',
      });
    }
  }

  // Diversify with multi-turn conversational pairs (iterative refinement)
  const iterativePrompts = [
    'Now add error handling to this workflow.',
    'Can you also add a notification step at the end?',
    'Make the trigger run every 15 minutes instead.',
    'Add a branch for handling edge cases.',
    'What if the API returns an error? Add a fallback path.',
  ];

  for (let i = 0; i < Math.min(seeds.length, iterativePrompts.length); i++) {
    if (pairs.length >= maxPairs) break;
    const seed = seeds[i];
    const iterPrompt = iterativePrompts[i];

    pairs.push({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: seed.raw.user },
        { role: 'assistant', content: seed.raw.assistant },
        { role: 'user', content: iterPrompt },
        { role: 'assistant', content: `Good idea. I'll modify the workflow: ${seed.raw.assistant.split('.').slice(0, 2).join('.')}. Additionally, I'll add a dedicated branch to handle this — connecting a new conditional node after the main processing step to check for the condition and route accordingly.` },
      ],
      qualityScore: 0.85,
      tokenEstimate: Math.ceil((systemPrompt.length + seed.raw.user.length + seed.raw.assistant.length + iterPrompt.length + 200) / 4),
      phase: 'diversify',
    });
  }

  return pairs;
}

// ============================================================================
// PHASE 2: EXPAND — Fill seed patterns with real data rows (0 tokens)
// ============================================================================

function expandSeeds(
  seeds: SeedPair[],
  rows: Array<Record<string, any>>,
  systemPrompt: string,
  maxPairs: number,
): GeneratedPair[] {
  if (seeds.length === 0 || rows.length === 0) return [];

  const pairs: GeneratedPair[] = [];
  const seenUsers = new Set<string>();

  // First: add the raw seeds themselves as high-quality pairs
  for (const seed of seeds) {
    seenUsers.add(seed.raw.user);
    pairs.push({
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: seed.raw.user },
        { role: 'assistant', content: seed.raw.assistant },
      ],
      qualityScore: 0.95,
      tokenEstimate: Math.ceil((systemPrompt.length + seed.raw.user.length + seed.raw.assistant.length) / 4),
      phase: 'seed',
    });
    if (pairs.length >= maxPairs) return pairs;
  }

  // Fix seeds that don't have {placeholders}: reverse-engineer patterns
  // by finding column values in the raw seed text and replacing them
  const fixedSeeds = seeds.map(seed => {
    const hasUserPlaceholders = seed.userTemplate.includes('{');
    const hasAssistantPlaceholders = seed.assistantTemplate.includes('{');

    if (hasUserPlaceholders && hasAssistantPlaceholders) return seed;

    // Reverse-engineer: find column values from sample rows in the raw text
    let userPattern = seed.raw.user;
    let assistantPattern = seed.raw.assistant;
    const usedCols: string[] = [];

    // Use first row to detect which values appear in the seed text
    if (rows.length > 0) {
      const firstRow = rows[0];
      for (const [colName, value] of Object.entries(firstRow)) {
        if (value === null || value === undefined) continue;
        const strVal = String(value);
        if (strVal.length < 2 || strVal.length > 200) continue;

        // Escape regex special chars
        const escaped = strVal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escaped, 'g');

        if (regex.test(userPattern)) {
          userPattern = userPattern.replace(regex, `{${colName}}`);
          usedCols.push(colName);
        }
        if (regex.test(assistantPattern)) {
          assistantPattern = assistantPattern.replace(regex, `{${colName}}`);
          if (!usedCols.includes(colName)) usedCols.push(colName);
        }
      }
    }

    // Only use fixed pattern if we found at least 1 column replacement
    if (usedCols.length === 0) return seed;

    return {
      ...seed,
      userTemplate: userPattern,
      assistantTemplate: assistantPattern,
      usedColumns: usedCols,
    };
  });

  // Expand: apply each seed's pattern to every row
  for (const seed of fixedSeeds) {
    // Check if pattern has any placeholders at all
    const hasPlaceholders = seed.userTemplate.includes('{') || seed.assistantTemplate.includes('{');
    if (!hasPlaceholders) continue;

    for (const row of rows) {
      if (pairs.length >= maxPairs) return pairs;

      const userContent = fillTemplate(seed.userTemplate, row);
      const assistantContent = fillTemplate(seed.assistantTemplate, row);

      // Skip if too many unfilled placeholders
      const unfilledCount = (userContent.match(/\[[^\]]+\]/g) || []).length +
                           (assistantContent.match(/\[[^\]]+\]/g) || []).length;
      if (unfilledCount > 2) continue;

      // Skip if output didn't change from template (no data filled)
      if (assistantContent === seed.assistantTemplate && userContent === seed.userTemplate) continue;
      if (userContent.trim().length < 15 || assistantContent.trim().length < 10) continue;

      // Skip duplicates
      if (seenUsers.has(userContent)) continue;
      seenUsers.add(userContent);

      pairs.push({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
          { role: 'assistant', content: assistantContent },
        ],
        qualityScore: 0.80,
        tokenEstimate: Math.ceil((systemPrompt.length + userContent.length + assistantContent.length) / 4),
        sourceRowIds: [String(rows.indexOf(row))],
        phase: 'expand',
      });
    }
  }

  return pairs;
}

// ============================================================================
// PHASE 3: DIVERSIFY — Programmatic augmentation (0 tokens)
// ============================================================================

const QUESTION_PREFIXES = [
  'Based on this data, ',
  'Analyze the following: ',
  'Given the information below, ',
  'Please evaluate: ',
  'For the following case, ',
  'Review this and provide your assessment: ',
  'What can you determine from: ',
];

function diversifyPairs(
  expandedPairs: GeneratedPair[],
  rows: Array<Record<string, any>>,
  systemPrompt: string,
  maxTotal: number,
): GeneratedPair[] {
  if (expandedPairs.length === 0) return [];

  const diversified: GeneratedPair[] = [];
  const existingUsers = new Set(expandedPairs.map(p => p.messages.find(m => m.role === 'user')?.content));

  for (const pair of expandedPairs) {
    if (diversified.length + expandedPairs.length >= maxTotal) break;

    const userMsg = pair.messages.find(m => m.role === 'user')?.content || '';
    const assistantMsg = pair.messages.find(m => m.role === 'assistant')?.content || '';

    // Strategy 1: Question reformulation (add different prefix)
    const prefix = QUESTION_PREFIXES[Math.floor(Math.random() * QUESTION_PREFIXES.length)];
    // Strip existing prefix-like patterns
    const coreQuestion = userMsg.replace(/^(Based on|Analyze|Given|Please|For the|Review|What can)[^:]*[,:]\s*/i, '');
    if (coreQuestion.length > 20) {
      const newUser = prefix + coreQuestion;
      if (!existingUsers.has(newUser)) {
        existingUsers.add(newUser);
        diversified.push({
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: newUser },
            { role: 'assistant', content: assistantMsg },
          ],
          qualityScore: 0.70,
          tokenEstimate: Math.ceil((systemPrompt.length + newUser.length + assistantMsg.length) / 4),
          phase: 'diversify',
        });
      }
    }

    // Strategy 2: Partial information (randomly shorten user message)
    if (userMsg.length > 100) {
      const sentences = userMsg.split(/[.|\n]/).filter(s => s.trim().length > 10);
      if (sentences.length > 2) {
        // Keep first + random subset
        const partial = [sentences[0], sentences[Math.floor(Math.random() * (sentences.length - 1)) + 1]].join('. ') + '.';
        if (!existingUsers.has(partial) && partial.length > 30) {
          existingUsers.add(partial);
          diversified.push({
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: partial },
              { role: 'assistant', content: assistantMsg },
            ],
            qualityScore: 0.65,
            tokenEstimate: Math.ceil((systemPrompt.length + partial.length + assistantMsg.length) / 4),
            phase: 'diversify',
          });
        }
      }
    }
  }

  return diversified;
}

// ============================================================================
// PERSISTENCE
// ============================================================================

async function writePairsBatch(
  userId: string, runId: string, purposeId: string,
  pairs: GeneratedPair[], sourceType: string, sourceId: string, startIdx: number,
): Promise<number> {
  if (pairs.length === 0) return 0;

  const values: any[] = [];
  const placeholders: string[] = [];
  let idx = 1;

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    placeholders.push(`($${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++},$${idx++})`);
    values.push(runId, userId, purposeId, startIdx + i,
      JSON.stringify(p.messages), sourceType, sourceId,
      p.sourceRowIds || null, p.qualityScore, p.tokenEstimate,
      JSON.stringify({ phase: p.phase }));
  }

  await workerDb.query(
    `INSERT INTO training_pairs (training_run_id,user_id,purpose_id,pair_index,messages,source_type,source_id,source_row_ids,quality_score,token_count,metadata)
     VALUES ${placeholders.join(',')}`, values);
  return pairs.length;
}

async function updateRunStatus(userId: string, runId: string, status: string, progress: number, extra?: Record<string, any>) {
  const { rows: [run] } = await workerDb.query(`SELECT metadata FROM project_files WHERE id=$1 AND user_id=$2`, [runId, userId]);
  if (!run) return;
  const md = run.metadata || {};
  await workerDb.query(
    `UPDATE project_files SET metadata=$1, updated_at=NOW() WHERE id=$2 AND user_id=$3`,
    [JSON.stringify({
      ...md, status, progress,
      ...(status === 'training' && !md.started_at ? { started_at: new Date().toISOString() } : {}),
      ...(status === 'ready' ? { completed_at: new Date().toISOString() } : {}),
      ...(extra ? { metrics: { ...md.metrics, ...extra } } : {}),
    }), runId, userId]);
}

// ============================================================================
// JOB PROCESSOR — Seed → Expand → Diversify
// ============================================================================

async function processJob(job: Job<PairGenerationJobData>): Promise<{
  totalPairs: number; totalTokens: number; avgQuality: number; durationMs: number;
  breakdown: { seed: number; expand: number; diversify: number };
}> {
  const { userId, trainingRunId, purposes, dataSources, config } = job.data;
  const startTime = Date.now();

  const totalSourceRows = dataSources.reduce((s, d) => s + (d.count || 0), 0);
  const smartMax = Math.min(
    config?.maxPairsPerPurpose || DEFAULTS.MAX_PAIRS_PER_PURPOSE,
    Math.max(totalSourceRows * 3, 20),
  );

  workerLogger.info({ userId, trainingRunId, purposes: purposes.length, sources: dataSources.length, totalSourceRows, smartMax },
    '🏭 [PairGen] Starting Seed→Expand→Diversify pipeline...');

  await updateRunStatus(userId, trainingRunId, 'training', 5);
  await job.updateProgress(5);

  let totalPairs = 0;
  let totalTokens = 0;
  let totalQuality = 0;
  let globalIndex = 0;
  const phaseCounts = { seed: 0, expand: 0, diversify: 0 };

  for (let pi = 0; pi < purposes.length; pi++) {
    const purpose = purposes[pi];
    const perPurposeMax = Math.ceil(smartMax / purposes.length);

    // ── Collect sample data from ALL sources ──
    const allSampleRows: Array<Record<string, any>> = [];

    for (const source of dataSources) {
      if (source.sourceType === 'dataset') {
        const { rows, totalCount } = await sampleDatasetRows(userId, source.id, DEFAULTS.SAMPLE_SIZE);
        allSampleRows.push(...rows.map(r => r.data));
      } else if (source.sourceType === 'twin') {
        const instances = await sampleTwinInstances(userId, source.id, DEFAULTS.SAMPLE_SIZE);
        allSampleRows.push(...instances);
      } else if (source.sourceType === 'knowledge') {
        const items = await sampleKnowledgeContent(userId, source.id, source.type, 50);
        allSampleRows.push(...items);
      }
    }

    if (allSampleRows.length === 0) {
      workerLogger.warn({ purpose: purpose.title }, '[PairGen] No data rows found');
      continue;
    }

    await job.updateProgress(15 + Math.round((pi / purposes.length) * 10));

    // ══════════════════════════════════════════════════════════════
    // PHASE 1: SEED — One LLM call per purpose (~20-30s, ~$0.01)
    // ══════════════════════════════════════════════════════════════

    const isCanvasAgent = isCanvasAgentPurpose(purpose);

    if (isCanvasAgent) {
      workerLogger.info({ purpose: purpose.title, sampleRows: allSampleRows.length }, '[Phase 1] Generating CANVAS AGENT reasoning seeds...');
    } else {
      workerLogger.info({ purpose: purpose.title, sampleRows: allSampleRows.length }, '[Phase 1] Generating seeds...');
    }

    const schema = analyzeSchema(allSampleRows.slice(0, 200), totalSourceRows || allSampleRows.length);

    // Route: canvas-agent uses reasoning seeds, classic uses data-pattern seeds
    const seeds = isCanvasAgent
      ? await generateCanvasAgentSeeds(purpose, schema, allSampleRows)
      : await generateSeeds(purpose, schema, allSampleRows);

    workerLogger.info({ seeds: seeds.length, isCanvasAgent }, '[Phase 1] Seeds generated');

    await job.updateProgress(45);
    await updateRunStatus(userId, trainingRunId, 'training', 45);

    // ══════════════════════════════════════════════════════════════
    // PHASE 2: EXPAND — Fill patterns with data (instant, 0 tokens)
    // Canvas agents use reasoning expansion instead of data-fill
    // ══════════════════════════════════════════════════════════════

    const expandTarget = Math.floor(perPurposeMax * 0.7);
    const expanded = isCanvasAgent
      ? expandCanvasAgentSeeds(seeds, purpose.systemPrompt, expandTarget)
      : expandSeeds(seeds, allSampleRows, purpose.systemPrompt, expandTarget);

    workerLogger.info({ expanded: expanded.length, isCanvasAgent }, '[Phase 2] Pairs expanded');

    await job.updateProgress(70);
    await updateRunStatus(userId, trainingRunId, 'training', 70);

    // ══════════════════════════════════════════════════════════════
    // PHASE 3: DIVERSIFY — Programmatic augmentation (instant, 0 tokens)
    // Canvas agents already diversified in Phase 2b, skip classic diversify
    // ══════════════════════════════════════════════════════════════

    const diversified = isCanvasAgent
      ? []  // Canvas agent diversity is built into expandCanvasAgentSeeds
      : diversifyPairs(expanded, allSampleRows, purpose.systemPrompt, perPurposeMax);

    workerLogger.info({ diversified: diversified.length }, '[Phase 3] Pairs diversified');

    await job.updateProgress(85);
    await updateRunStatus(userId, trainingRunId, 'training', 85);

    // ── Combine and persist ──
    const allPairs = [...expanded, ...diversified].slice(0, perPurposeMax);

    // Count by phase
    for (const p of allPairs) {
      if (p.phase === 'seed') phaseCounts.seed++;
      else if (p.phase === 'expand') phaseCounts.expand++;
      else phaseCounts.diversify++;
    }

    const written = await writePairsBatch(
      userId, trainingRunId, purpose.id, allPairs,
      dataSources[0]?.sourceType || 'dataset', dataSources[0]?.id || '', globalIndex,
    );

    globalIndex += written;
    totalPairs += written;
    totalTokens += allPairs.reduce((s, p) => s + p.tokenEstimate, 0);
    totalQuality += allPairs.reduce((s, p) => s + p.qualityScore, 0);
  }

  await job.updateProgress(95);
  await updateRunStatus(userId, trainingRunId, 'training', 95);

  const avgQuality = totalPairs > 0 ? Math.round((totalQuality / totalPairs) * 100) / 100 : 0;
  const durationMs = Date.now() - startTime;

  await updateRunStatus(userId, trainingRunId, 'ready', 100, {
    total_pairs: totalPairs, total_tokens: totalTokens,
    avg_quality: avgQuality, generation_duration_ms: durationMs,
    phase_breakdown: phaseCounts,
  });

  workerLogger.info({
    totalPairs, totalTokens, avgQuality, durationMs, phaseCounts,
  }, `✅ [PairGen] Complete: ${totalPairs} pairs (seed:${phaseCounts.seed} expand:${phaseCounts.expand} diversify:${phaseCounts.diversify}) in ${(durationMs / 1000).toFixed(1)}s`);

  return { totalPairs, totalTokens, avgQuality, durationMs, breakdown: phaseCounts };
}

// ============================================================================
// WORKER
// ============================================================================

let pairWorker: Worker | null = null;

export function startPairGenerationWorker(): Worker {
  pairWorker = new Worker(QUEUE_NAME, async (job) => processJob(job), {
    connection: createRedisConnection(), concurrency: 2,
  });

  pairWorker.on('completed', (job) => workerLogger.info({ jobId: job.id }, '✅ [PairGen] Job completed'));
  pairWorker.on('failed', (job, err) => {
    workerLogger.error({ jobId: job?.id, error: err.message }, '❌ [PairGen] Job failed');
    if (job?.data) updateRunStatus(job.data.userId, job.data.trainingRunId, 'failed', 0, { error: err.message }).catch(() => {});
  });

  workerLogger.info('🏭 [PairGen] Worker started (Seed→Expand→Diversify)');
  return pairWorker;
}

export async function stopPairGenerationWorker(): Promise<void> {
  if (pairWorker) { await pairWorker.close(); pairWorker = null; }
}