// lib/workers/studio/purpose-adapter.ts
/**
 * Purpose Adapter — Translates a PurposeSuggestion into PipelineConfig
 *
 * This is the bridge between the user's intent (purpose) and the pipeline's
 * behavior (config). Instead of passing purpose fields as strings into prompts
 * and hoping the LLM understands, we PROGRAMMATICALLY adapt every phase.
 *
 * How the industry does it:
 *   - NVIDIA NeMo Data Designer: column configs + Jinja prompts + validators = implicit purpose
 *   - Distilabel: Task classes (TextGeneration, EvolInstruct, CritiqueTask) = purpose as behavior
 *   - Scale AI: task templates + rubrics + annotation guidelines = purpose as specification
 *
 * What we do: the PurposeSuggestion (rich object from the wizard) becomes a PipelineConfig
 * that tells each module HOW to behave for THIS specific purpose.
 *
 * Key insight: taskType is NOT a binary switch (canvas vs non-canvas).
 * It's a spectrum that configures:
 *   - Which augmentation strategies to use and with what weights
 *   - What the judge should prioritize (fidelity for extraction, creativity for generation)
 *   - How many seeds to generate and at what difficulty distribution
 *   - What prompt structure to use (data-centric vs instruction-centric)
 *   - Which columns are most relevant (relevantSources → column filtering)
 *
 * Cost: $0 — pure configuration logic, no API calls.
 */

import type { SchemaProfile, ColumnProfile } from './schema-profiler';

// ============================================================================
// TYPES — The full purpose as it arrives from the wizard
// ============================================================================

/**
 * Complete purpose — everything the wizard can produce.
 * This extends what was previously in PairGenerationJobData.purposes[].
 * The worker must now receive ALL these fields, not just 6.
 */
export interface FullPurpose {
  id: string;
  title: string;
  description: string;
  taskType: string;
  systemPrompt: string;
  inputTemplate: string;
  outputFormat: string;
  relevantSources: string[];
  estimatedExamples: number;
  confidence: number;
  tags: string[];
  source: 'auto' | 'manual';
}

/**
 * Pipeline configuration — output of the adapter.
 * Every module in the pipeline reads this instead of raw purpose fields.
 */
export interface PipelineConfig {
  // ── Identity ──
  purposeId: string;
  purposeTitle: string;
  taskCategory: TaskCategory;
  isCanvasAgent: boolean;
  canvasMode?: 'collaborative' | 'supervised' | 'autonomous';

  // ── Prompt construction (→ prompt-builder) ──
  prompt: {
    systemMessage: string;           // Cleaned system prompt (canvas directives extracted)
    coreExpertise: string;           // Domain expertise extracted from systemPrompt
    inputStructure: string;          // How user messages should be structured
    outputStructure: string;         // What the model should produce
    focusColumns: string[];          // Columns most relevant to this purpose (from relevantSources)
    promptStyle: PromptStyle;        // Data-centric vs instruction-centric vs conversational
  };

  // ── Seed generation (→ seed-generator) ──
  seeds: {
    count: number;                   // 6-10 based on purpose complexity
    difficulty: { easy: number; medium: number; hard: number };
    requireMultiTurn: boolean;       // Whether multi-turn seeds are needed
    minColumnsPerPair: number;       // Minimum column usage per seed
    temperature: number;             // LLM temperature for seed generation
  };

  // ── Expansion (→ pair-expander) ──
  expansion: {
    strategies: StrategyConfig[];    // Which strategies to use and with what weight
    maxExpandRatio: number;          // How many expanded pairs per seed (0.5 = conservative, 0.8 = aggressive)
    coherenceStrictness: 'low' | 'medium' | 'high'; // How strict the coherence check should be
  };

  // ── Quality judging (→ quality-judge) ──
  judge: {
    enabled: boolean;
    weights: JudgeWeights;           // Per-axis weights adapted to task type
    threshold: number;               // Minimum quality to keep (0-1)
    batchSize: number;
  };

  // ── Dedup & balancing (→ dedup-balancer) ──
  balance: {
    enabled: boolean;
    similarityThreshold: number;     // MinHash similarity to consider duplicate
    difficultyDistribution: { easy: number; medium: number; hard: number };
    maxPairs: number;                // Hard cap for this purpose
  };

  // ── Metadata passthrough ──
  tags: string[];
  confidence: number;
  description: string;
}

export type TaskCategory =
  | 'classification'
  | 'extraction'
  | 'generation'
  | 'question-answering'
  | 'summarization'
  | 'regression'
  | 'anomaly-detection'
  | 'recommendation'
  | 'canvas-agent'
  | 'conversational'
  | 'custom';

export type PromptStyle =
  | 'data-centric'       // "Given this row, analyze..."
  | 'instruction-centric' // "Write a summary of..."
  | 'conversational'      // "A user asks about..."
  | 'workflow'            // Canvas agent: "Design a workflow..."
  | 'hybrid';            // Mix of data + instruction

export interface StrategyConfig {
  name: string;
  enabled: boolean;
  weight: number;          // 0-1, how much of the diversification budget this gets
  qualityMultiplier: number; // Applied to base quality score
}

export interface JudgeWeights {
  coherence: number;
  fidelity: number;
  complexity: number;
  utility: number;
  naturalness: number;
}

// ============================================================================
// MAIN: adaptPurpose
// ============================================================================

/**
 * Transform a FullPurpose + SchemaProfile into a PipelineConfig.
 * This is called once per purpose at the start of the pipeline.
 */
export function adaptPurpose(
  purpose: FullPurpose,
  schema: SchemaProfile,
  globalConfig?: {
    maxPairsPerPurpose?: number;
    qualityThreshold?: number;
    enableJudge?: boolean;
    enableDedup?: boolean;
  },
): PipelineConfig {
  const taskCategory = resolveTaskCategory(purpose.taskType);
  const isCanvas = taskCategory === 'canvas-agent';
  const canvasMode = isCanvas ? extractCanvasMode(purpose.taskType) : undefined;

  // ── Extract clean system prompt (strip canvas directives if present) ──
  const { coreExpertise, cleanedPrompt } = parseSystemPrompt(purpose.systemPrompt, isCanvas);

  // ── Determine which columns matter most ──
  const focusColumns = resolveFocusColumns(purpose.relevantSources, schema);

  // ── Adapt everything based on task category ──
  const promptStyle = resolvePromptStyle(taskCategory);
  const seedConfig = resolveSeedConfig(taskCategory, schema, purpose.confidence);
  const strategies = resolveStrategies(taskCategory, schema);
  const judgeWeights = resolveJudgeWeights(taskCategory);
  const difficultyDist = resolveDifficultyDistribution(taskCategory, purpose.confidence);

  return {
    purposeId: purpose.id,
    purposeTitle: purpose.title,
    taskCategory,
    isCanvasAgent: isCanvas,
    canvasMode,

    prompt: {
      systemMessage: cleanedPrompt,
      coreExpertise,
      inputStructure: purpose.inputTemplate || inferInputStructure(taskCategory, schema),
      outputStructure: purpose.outputFormat || inferOutputStructure(taskCategory, schema),
      focusColumns,
      promptStyle,
    },

    seeds: seedConfig,

    expansion: {
      strategies,
      maxExpandRatio: isCanvas ? 0.4 : taskCategory === 'extraction' ? 0.7 : 0.6,
      coherenceStrictness: taskCategory === 'extraction' ? 'high' : taskCategory === 'generation' ? 'low' : 'medium',
    },

    judge: {
      enabled: globalConfig?.enableJudge !== false,
      weights: judgeWeights,
      threshold: globalConfig?.qualityThreshold ?? (isCanvas ? 0.55 : 0.6),
      batchSize: 20,
    },

    balance: {
      enabled: globalConfig?.enableDedup !== false,
      similarityThreshold: taskCategory === 'classification' ? 0.70 : 0.65,
      difficultyDistribution: difficultyDist,
      maxPairs: globalConfig?.maxPairsPerPurpose ?? 500,
    },

    tags: purpose.tags,
    confidence: purpose.confidence,
    description: purpose.description,
  };
}

// ============================================================================
// TASK CATEGORY RESOLUTION
// ============================================================================

function resolveTaskCategory(taskType: string): TaskCategory {
  if (taskType.startsWith('canvas-agent') || taskType.startsWith('canvas-orchestrator')) {
    return 'canvas-agent';
  }

  const known: Record<string, TaskCategory> = {
    'classification': 'classification',
    'extraction': 'extraction',
    'generation': 'generation',
    'question-answering': 'question-answering',
    'summarization': 'summarization',
    'regression': 'regression',
    'anomaly-detection': 'anomaly-detection',
    'recommendation': 'recommendation',
    'conversational': 'conversational',
  };

  return known[taskType] || 'custom';
}

function extractCanvasMode(taskType: string): 'collaborative' | 'supervised' | 'autonomous' {
  if (taskType.includes('autonomous')) return 'autonomous';
  if (taskType.includes('supervised')) return 'supervised';
  return 'collaborative';
}

// ============================================================================
// SYSTEM PROMPT PARSING
// ============================================================================

/**
 * Extract core expertise and clean canvas directives from systemPrompt.
 * Canvas agents have [Canvas Agent Directives], [Agent Mission], etc.
 * embedded in the systemPrompt. We extract these for structured use
 * and return the clean domain expertise portion.
 */
function parseSystemPrompt(
  systemPrompt: string,
  isCanvas: boolean,
): { coreExpertise: string; cleanedPrompt: string } {
  if (!isCanvas || !systemPrompt.includes('[Canvas Agent Directives]')) {
    return {
      coreExpertise: systemPrompt.substring(0, 500),
      cleanedPrompt: systemPrompt,
    };
  }

  // Extract everything before [Canvas Agent Directives] as core expertise
  const directivesStart = systemPrompt.indexOf('[Canvas Agent Directives]');
  const coreExpertise = systemPrompt.substring(0, directivesStart).trim();

  // The full prompt is still useful as the system message —
  // the canvas directives help the model understand its orchestration role
  return {
    coreExpertise: coreExpertise || systemPrompt.substring(0, 500),
    cleanedPrompt: systemPrompt,
  };
}

// ============================================================================
// COLUMN FOCUS RESOLUTION
// ============================================================================

/**
 * Map relevantSources (data source names) to actual column names.
 * If relevantSources is empty, return all columns (no filtering).
 */
function resolveFocusColumns(
  relevantSources: string[],
  schema: SchemaProfile,
): string[] {
  if (!relevantSources || relevantSources.length === 0) {
    return schema.columns.map(c => c.name);
  }

  // relevantSources are data source names, not column names.
  // For now, return all columns but in priority order:
  // columns with names matching source keywords first.
  const sourceKeywords = relevantSources.flatMap(s =>
    s.toLowerCase().split(/[\s_-]+/).filter(w => w.length > 2)
  );

  const scored = schema.columns.map(col => {
    const colWords = col.name.toLowerCase().split(/[\s_-]+/);
    const matchScore = colWords.filter(w => sourceKeywords.includes(w)).length;
    return { col, matchScore };
  });

  // Sort: matching columns first, then by information density (entropy)
  scored.sort((a, b) => {
    if (a.matchScore !== b.matchScore) return b.matchScore - a.matchScore;
    return (b.col.entropy || 0) - (a.col.entropy || 0);
  });

  return scored.map(s => s.col.name);
}

// ============================================================================
// PROMPT STYLE
// ============================================================================

function resolvePromptStyle(task: TaskCategory): PromptStyle {
  const map: Record<TaskCategory, PromptStyle> = {
    'classification': 'data-centric',
    'extraction': 'data-centric',
    'regression': 'data-centric',
    'anomaly-detection': 'data-centric',
    'generation': 'instruction-centric',
    'summarization': 'instruction-centric',
    'question-answering': 'conversational',
    'recommendation': 'conversational',
    'canvas-agent': 'workflow',
    'conversational': 'conversational',
    'custom': 'hybrid',
  };
  return map[task] || 'hybrid';
}

// ============================================================================
// SEED CONFIGURATION — adapted per task
// ============================================================================

function resolveSeedConfig(
  task: TaskCategory,
  schema: SchemaProfile,
  confidence: number,
): PipelineConfig['seeds'] {
  const colCount = schema.columns.length;
  const hasCorrelations = schema.correlations.length > 0;
  const hasText = schema.columns.some(c => c.isText);

  // Base count varies by task complexity
  let count = 6;
  if (task === 'canvas-agent') count = 5;               // Canvas needs fewer but more specialized seeds
  else if (task === 'extraction') count = 8;             // Extraction benefits from more pattern variety
  else if (task === 'question-answering') count = 8;     // QA needs diverse question types
  else if (task === 'generation') count = 7;
  else if (task === 'classification') count = 6;

  // Schema complexity bonus
  if (colCount > 8) count += 1;
  if (colCount > 15) count += 1;
  if (hasCorrelations) count += 1;
  if (hasText) count += 1;
  count = Math.min(count, 10);

  // Difficulty distribution: high-confidence data → more hard pairs
  const hardRatio = confidence > 0.7 ? 0.30 : confidence > 0.4 ? 0.25 : 0.15;
  const easyRatio = confidence > 0.7 ? 0.30 : 0.40;
  const mediumRatio = 1 - easyRatio - hardRatio;

  const easy = Math.max(1, Math.round(count * easyRatio));
  const hard = Math.max(1, Math.round(count * hardRatio));
  const medium = count - easy - hard;

  return {
    count,
    difficulty: { easy, medium, hard },
    requireMultiTurn: ['question-answering', 'conversational', 'canvas-agent', 'recommendation'].includes(task),
    minColumnsPerPair: Math.min(
      task === 'classification' ? 3 : task === 'extraction' ? 2 : 4,
      colCount,
    ),
    temperature: task === 'extraction' ? 0.3 : task === 'generation' ? 0.6 : 0.5,
  };
}

// ============================================================================
// STRATEGY CONFIGURATION — which augmentations and with what weights
// ============================================================================

/**
 * Each task type benefits from different augmentation strategies.
 *
 * Classification: heavy on entity crossover (see different examples for same class)
 * Extraction: heavy on partial info (extract from incomplete data)
 * Generation: heavy on format variation + specificity gradient
 * QA: heavy on reformulation + multi-turn
 * Canvas: heavy on multi-turn + negation (edge cases in workflows)
 */
function resolveStrategies(
  task: TaskCategory,
  schema: SchemaProfile,
): StrategyConfig[] {
  // Default weights — every strategy starts equal
  const defaults: Record<string, StrategyConfig> = {
    reformulate:          { name: 'reformulate',          enabled: true, weight: 0.12, qualityMultiplier: 0.90 },
    partial_info:         { name: 'partial_info',         enabled: true, weight: 0.12, qualityMultiplier: 0.85 },
    entity_crossover:     { name: 'entity_crossover',     enabled: true, weight: 0.12, qualityMultiplier: 0.70 },
    format_shift:         { name: 'format_shift',         enabled: true, weight: 0.12, qualityMultiplier: 0.85 },
    multi_turn:           { name: 'multi_turn',           enabled: true, weight: 0.12, qualityMultiplier: 0.80 },
    specificity_gradient: { name: 'specificity_gradient', enabled: true, weight: 0.12, qualityMultiplier: 0.75 },
    focus_rotation:       { name: 'focus_rotation',       enabled: true, weight: 0.12, qualityMultiplier: 0.80 },
    negation:             { name: 'negation',             enabled: true, weight: 0.12, qualityMultiplier: 0.70 },
  };

  // Now override per task type
  const strategies = { ...defaults };

  switch (task) {
    case 'classification':
      strategies.entity_crossover.weight = 0.25;    // See different examples
      strategies.partial_info.weight = 0.20;         // Classify from incomplete info
      strategies.negation.weight = 0.15;             // Edge cases matter for classification
      strategies.specificity_gradient.weight = 0.05; // Less useful
      strategies.multi_turn.weight = 0.05;           // Classification is usually single-turn
      break;

    case 'extraction':
      strategies.partial_info.weight = 0.25;         // Extract from noisy/incomplete data
      strategies.reformulate.weight = 0.20;          // Same data, different ask
      strategies.entity_crossover.weight = 0.20;     // Different entities, same extraction pattern
      strategies.multi_turn.weight = 0.05;           // Extraction is usually single-turn
      strategies.specificity_gradient.weight = 0.05;
      break;

    case 'generation':
      strategies.format_shift.weight = 0.20;         // Vary instruction style
      strategies.specificity_gradient.weight = 0.20; // Vague → precise creativity spectrum
      strategies.reformulate.weight = 0.15;
      strategies.multi_turn.weight = 0.15;           // Creative back-and-forth
      strategies.entity_crossover.weight = 0.05;     // Less useful for generation
      break;

    case 'question-answering':
      strategies.reformulate.weight = 0.25;          // Many ways to ask the same question
      strategies.multi_turn.weight = 0.25;           // QA is inherently conversational
      strategies.partial_info.weight = 0.15;         // Answer with limited context
      strategies.entity_crossover.weight = 0.05;
      break;

    case 'summarization':
      strategies.partial_info.weight = 0.20;         // Summarize varying amounts of info
      strategies.focus_rotation.weight = 0.20;       // Different summary angles
      strategies.format_shift.weight = 0.15;
      strategies.entity_crossover.weight = 0.05;
      strategies.negation.weight = 0.05;
      break;

    case 'anomaly-detection':
      strategies.negation.weight = 0.30;             // "What if this IS normal?" edge cases
      strategies.entity_crossover.weight = 0.20;     // Swap values to create near-anomalies
      strategies.specificity_gradient.weight = 0.15;
      strategies.multi_turn.weight = 0.05;
      break;

    case 'recommendation':
      strategies.multi_turn.weight = 0.25;           // Recommendations are conversational
      strategies.reformulate.weight = 0.20;          // Different ways to ask for recs
      strategies.specificity_gradient.weight = 0.15; // Vague vs specific preferences
      strategies.entity_crossover.weight = 0.10;
      break;

    case 'canvas-agent':
      strategies.multi_turn.weight = 0.30;           // Workflows are multi-step conversations
      strategies.negation.weight = 0.20;             // "What if this step fails?"
      strategies.format_shift.weight = 0.15;
      strategies.entity_crossover.weight = 0.05;     // Less useful for canvas
      strategies.partial_info.weight = 0.05;
      break;

    case 'regression':
      strategies.entity_crossover.weight = 0.25;     // Different numeric inputs
      strategies.partial_info.weight = 0.20;         // Predict from missing features
      strategies.negation.weight = 0.15;             // What if the trend reverses
      strategies.multi_turn.weight = 0.05;
      break;
  }

  // Normalize weights to sum to 1.0
  const total = Object.values(strategies).reduce((s, c) => s + c.weight, 0);
  if (total > 0) {
    for (const s of Object.values(strategies)) {
      s.weight = Math.round((s.weight / total) * 100) / 100;
    }
  }

  // Disable strategies that need features the schema doesn't have
  if (!schema.columns.some(c => c.isNumeric)) {
    strategies.specificity_gradient.enabled = false;
  }
  if (schema.columns.length < 3) {
    strategies.focus_rotation.enabled = false;
  }

  return Object.values(strategies);
}

// ============================================================================
// JUDGE WEIGHTS — what matters most per task type
// ============================================================================

/**
 * Different tasks need different quality priorities:
 *   - Extraction: fidelity is king (don't hallucinate data)
 *   - Generation: naturalness + complexity matter more
 *   - Classification: coherence + utility (correct reasoning chain)
 *   - QA: utility + coherence (answer the actual question)
 */
function resolveJudgeWeights(task: TaskCategory): JudgeWeights {
  const presets: Record<TaskCategory, JudgeWeights> = {
    'classification':     { coherence: 0.25, fidelity: 0.20, complexity: 0.15, utility: 0.25, naturalness: 0.15 },
    'extraction':         { coherence: 0.15, fidelity: 0.35, complexity: 0.10, utility: 0.25, naturalness: 0.15 },
    'generation':         { coherence: 0.15, fidelity: 0.15, complexity: 0.25, utility: 0.20, naturalness: 0.25 },
    'question-answering': { coherence: 0.20, fidelity: 0.20, complexity: 0.15, utility: 0.30, naturalness: 0.15 },
    'summarization':      { coherence: 0.20, fidelity: 0.25, complexity: 0.15, utility: 0.25, naturalness: 0.15 },
    'regression':         { coherence: 0.15, fidelity: 0.35, complexity: 0.15, utility: 0.25, naturalness: 0.10 },
    'anomaly-detection':  { coherence: 0.20, fidelity: 0.30, complexity: 0.20, utility: 0.20, naturalness: 0.10 },
    'recommendation':     { coherence: 0.15, fidelity: 0.15, complexity: 0.20, utility: 0.25, naturalness: 0.25 },
    'canvas-agent':       { coherence: 0.25, fidelity: 0.10, complexity: 0.25, utility: 0.25, naturalness: 0.15 },
    'conversational':     { coherence: 0.15, fidelity: 0.15, complexity: 0.15, utility: 0.25, naturalness: 0.30 },
    'custom':             { coherence: 0.20, fidelity: 0.20, complexity: 0.20, utility: 0.20, naturalness: 0.20 },
  };

  return presets[task] || presets['custom'];
}

// ============================================================================
// DIFFICULTY DISTRIBUTION
// ============================================================================

function resolveDifficultyDistribution(
  task: TaskCategory,
  confidence: number,
): { easy: number; medium: number; hard: number } {
  // High-confidence data can support more hard pairs
  // Low-confidence data needs more easy pairs for a stable base
  if (confidence > 0.7) {
    return task === 'canvas-agent'
      ? { easy: 0.20, medium: 0.40, hard: 0.40 }   // Canvas agents need complex reasoning
      : { easy: 0.30, medium: 0.35, hard: 0.35 };
  }
  if (confidence > 0.4) {
    return { easy: 0.40, medium: 0.35, hard: 0.25 }; // Default balanced
  }
  return { easy: 0.50, medium: 0.35, hard: 0.15 };   // Low confidence: safety first
}

// ============================================================================
// INPUT/OUTPUT STRUCTURE INFERENCE
// ============================================================================

/**
 * When the user didn't provide inputTemplate, infer one from task + schema.
 */
function inferInputStructure(task: TaskCategory, schema: SchemaProfile): string {
  const colNames = schema.columns.map(c => c.name);
  const textCols = schema.columns.filter(c => c.isText).map(c => `{${c.name}}`);
  const catCols = schema.columns.filter(c => c.isCategorial).map(c => `{${c.name}}`);
  const numCols = schema.columns.filter(c => c.isNumeric).map(c => `{${c.name}}`);

  switch (task) {
    case 'classification':
      return `Classify the following record: ${colNames.map(c => `${c}: {${c}}`).join(', ')}`;
    case 'extraction':
      return textCols.length > 0
        ? `Extract key information from: ${textCols.join(', ')}`
        : `Extract structured data from: ${colNames.slice(0, 5).map(c => `{${c}}`).join(', ')}`;
    case 'question-answering':
      return `Given: ${colNames.slice(0, 6).map(c => `${c}: {${c}}`).join(', ')}. Answer the following question:`;
    case 'summarization':
      return textCols.length > 0
        ? `Summarize: ${textCols.join(', ')}`
        : `Summarize this record: ${colNames.slice(0, 5).map(c => `{${c}}`).join(', ')}`;
    case 'anomaly-detection':
      return `Evaluate this data point for anomalies: ${numCols.concat(catCols).slice(0, 6).join(', ')}`;
    case 'recommendation':
      return `Based on: ${colNames.slice(0, 5).map(c => `${c}: {${c}}`).join(', ')}. What would you recommend?`;
    case 'canvas-agent':
      return `Design a workflow for: {task_description}. Available data: ${colNames.slice(0, 4).join(', ')}`;
    default:
      return `Given: ${colNames.slice(0, 6).map(c => `${c}: {${c}}`).join(', ')}`;
  }
}

function inferOutputStructure(task: TaskCategory, schema: SchemaProfile): string {
  switch (task) {
    case 'classification':
      const cats = schema.columns.filter(c => c.isCategorial);
      return cats.length > 0
        ? `Category: one of [${cats[0].topValues.slice(0, 5).map(v => v.value).join(', ')}] with confidence and reasoning`
        : 'Category label with confidence score and reasoning';
    case 'extraction':
      return 'Structured extraction with field names, values, and confidence scores';
    case 'question-answering':
      return 'Direct answer followed by supporting evidence from the data';
    case 'summarization':
      return 'Concise summary (2-4 sentences) capturing key points';
    case 'anomaly-detection':
      return 'Anomaly assessment: normal/anomalous, severity (low/medium/high), contributing factors';
    case 'recommendation':
      return 'Ranked recommendations with rationale based on the data';
    case 'regression':
      return 'Predicted value with confidence interval and key contributing factors';
    case 'canvas-agent':
      return 'Workflow definition with steps, conditions, and expected outputs';
    default:
      return 'Detailed analytical response based on the provided data';
  }
}