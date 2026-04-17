// lib/workers/studio/prompt-builder.ts
/**
 * Prompt Builder — Dynamic, data-driven prompt construction
 *
 * This is the KEY architectural difference from v3. Instead of hardcoded
 * "Sarah Chen, 67 years old" gold examples, we follow NVIDIA NeMo Data
 * Designer's pattern:
 *
 *   1. Read the schema profile (column types, distributions, correlations)
 *   2. Select representative sample rows from the ACTUAL user data
 *   3. Build a Jinja-style prompt template using nunjucks
 *   4. Render the template with real data → unique prompt per dataset
 *
 * The result: every dataset produces a DIFFERENT prompt because the prompt
 * is derived FROM the data, not pasted FROM a static example.
 *
 * Uses:
 *   nunjucks → Jinja2-compatible templating (same engine as NeMo Data Designer)
 *
 * Cost: $0 — pure string construction, no API calls.
 */

import nunjucks from 'nunjucks';
import type { SchemaProfile, ColumnProfile } from './schema-profiler';

// ============================================================================
// TYPES
// ============================================================================

export interface PurposeConfig {
  id: string;
  title: string;
  taskType: string;
  systemPrompt: string;
  inputTemplate: string;
  outputFormat: string;
}

export interface BuiltPrompt {
  systemMessage: string;   // System message for the LLM call
  userMessage: string;      // The constructed prompt
  metadata: {
    columnsUsed: string[];
    sampleRowsIncluded: number;
    taskType: string;
    templateVariables: Record<string, any>;
  };
}

// ============================================================================
// NUNJUCKS SETUP — configure once, reuse
// ============================================================================

// In-memory environment (no filesystem templates)
const nunjucksEnv = nunjucks.configure({ autoescape: false, trimBlocks: true, lstripBlocks: true });

// ============================================================================
// PROMPT TEMPLATE — The master template that adapts to ANY dataset
//
// This template uses nunjucks/Jinja2 syntax. Every variable ({{ }}) is
// populated from the schema profile and sample rows. There is ZERO static
// domain-specific content. The LLM sees the user's actual data and learns
// the patterns from it — not from our imagination of what their data looks like.
// ============================================================================

const SEED_PROMPT_TEMPLATE = `You are a senior training data engineer. Your task is to design training pairs that will fine-tune a language model to become a domain expert for the data below.

The quality bar: a human expert reviewing these pairs should learn something from the assistant's responses.

═══ TASK ═══
Purpose: "{{ purpose_title }}" ({{ purpose_taskType }})
System prompt the model will use: {{ purpose_systemPrompt }}
{{ purpose_inputTemplate_line }}
{{ purpose_outputFormat_line }}

═══ DATA SCHEMA ({{ column_count }} columns, {{ row_count }} total rows) ═══
Available columns — use EXACTLY these names in placeholders:
{{ column_names_str }}

{{ column_role_lines }}

Column details:
{{ column_details }}

{{ correlation_lines }}

Data quality: {{ data_quality_completeness }}% complete, {{ data_quality_consistency }}% consistent types

═══ REAL DATA SAMPLES (study these — this IS the domain) ═══
{{ sample_rows_text }}

═══ GENERATION RULES ═══

Generate exactly {{ seed_count }} seed training pairs with this distribution:
- {{ easy_count }} pairs at "easy" difficulty (direct summarization, single-focus)
- {{ medium_count }} pairs at "medium" difficulty (cross-column analysis, patterns)
- {{ hard_count }} pairs at "hard" difficulty (multi-factor reasoning, non-obvious insights)

CONSTRAINTS (each is hard, not a suggestion):

1. COLUMN SATURATION: Each pair must use at least {{ min_columns_per_pair }} columns. The model needs to learn inter-column relationships.

2. REASONING IN RESPONSES: The assistant must show HOW it reaches conclusions, not just WHAT. Use structures like "The {metric} of {value} combined with {other_column} suggests..."

3. CROSS-COLUMN INSIGHTS: At least {{ cross_column_count }} pairs must include insights that emerge ONLY from combining 2+ columns.

4. INSTRUCTION DIVERSITY — vary the user's voice:
   - Imperative: "Analyze...", "Evaluate..."
   - Interrogative: "What patterns...?", "How does this compare...?"
   - Conditional: "Given that..., what would you recommend...?"
   - Contextual: "A client is asking about..."

5. RESPONSE LENGTH: 100-500 words per assistant response. Under 100 = rejected.

6. PLACEHOLDERS: Use {exact_column_name} from the column list. Not synonyms, not abbreviations.

7. MULTI-TURN: Include at least 1 pair with a "followUp" object (second user question + assistant deepening).

Respond ONLY with a valid JSON array. No markdown, no backticks, no commentary outside the array.

[{
  "user": "concrete example using actual Row 1 values",
  "assistant": "analytical response showing reasoning chain derived from the data",
  "userPattern": "same with {column_name} placeholders",
  "assistantPattern": "same with {column_name} placeholders — keep the reasoning structure",
  "usedColumns": ["col1", "col2", "col3"],
  "difficulty": "easy|medium|hard"
}, ...]`;

// ============================================================================
// MAIN: buildPrompt
// ============================================================================

export function buildPrompt(
  purpose: PurposeConfig,
  schema: SchemaProfile,
  sampleRows: Array<Record<string, any>>,
): BuiltPrompt {
  // ── Select representative sample rows ──
  // Don't just take the first N — pick diverse rows that cover different
  // category values and numeric ranges (NeMo pattern: statistical diversity)
  const selectedRows = selectDiverseRows(sampleRows, schema, 5);

  // ── Classify columns by role ──
  const columnNames = schema.columns.map(c => c.name);
  const textColumns = schema.columns.filter(c => c.isText).map(c => c.name);
  const categoryColumns = schema.columns.filter(c => c.isCategorial).map(c => c.name);
  const numericColumns = schema.columns.filter(c => c.isNumeric).map(c => c.name);
  const temporalColumns = schema.columns.filter(c => c.isTemporal).map(c => c.name);

  // ── Compute adaptive generation parameters ──
  const seedCount = computeSeedCount(schema);
  const { easy, medium, hard } = computeDifficultyDistribution(seedCount);
  const minColumnsPerPair = Math.min(4, columnNames.length);
  const crossColumnCount = Math.max(2, Math.floor(seedCount * 0.4));

  // ── Truncate long values in sample rows for prompt efficiency ──
  const truncatedRows = selectedRows.map(row => {
    const truncated: Record<string, any> = {};
    for (const [k, v] of Object.entries(row)) {
      if (v === null || v === undefined) {
        truncated[k] = '[null]';
      } else {
        const str = String(v);
        truncated[k] = str.length > 300 ? str.substring(0, 297) + '...' : str;
      }
    }
    return truncated;
  });

  // ── Pre-compute ALL complex strings in JS (not nunjucks) ──
  // This is the NeMo pattern: templates are dumb, logic is in code.

  const columnDetails = schema.columns.map(c => {
    const parts = [`${c.name} (${c.type})`];
    if (c.isCategorial) {
      const cats = c.topValues.slice(0, 6).map(v => v.value).join(', ');
      parts.push(`categories: ${cats}`);
    }
    if (c.numericRange) {
      let range = `range: ${c.numericRange.min}–${c.numericRange.max}, avg: ${c.numericRange.avg}, median: ${c.numericRange.median}, σ: ${c.numericRange.stddev}`;
      if ((c.outlierCount || 0) > 0) range += `, ${c.outlierCount} outliers`;
      parts.push(range);
    }
    if (c.isText) parts.push(`free text, avg ${c.avgLength} chars`);
    if (c.isIdentifier) parts.push(`identifier/key`);
    if (c.nullPercent > 10) parts.push(`${c.nullPercent}% null`);
    return parts.join(' | ');
  }).join('\n');

  const columnRoleLines = [
    textColumns.length > 0 ? `Rich text columns (build deep reasoning around these): ${textColumns.join(', ')}` : '',
    categoryColumns.length > 0 ? `Category columns (use for classification/segmentation): ${categoryColumns.join(', ')}` : '',
    numericColumns.length > 0 ? `Numeric columns (use for thresholds/comparisons/anomalies): ${numericColumns.join(', ')}` : '',
    temporalColumns.length > 0 ? `Temporal columns (use for time-based analysis): ${temporalColumns.join(', ')}` : '',
  ].filter(Boolean).join('\n');

  const correlationLines = schema.correlations.length > 0
    ? 'Detected relationships:\n' + schema.correlations.map(c =>
        `  ${c.col1} ↔ ${c.col2} (${c.type}, strength: ${c.strength})`
      ).join('\n')
    : '';

  const sampleRowsText = truncatedRows.map((row, i) =>
    `Row ${i + 1}:\n` + Object.entries(row).map(([k, v]) => `  ${k}: ${v}`).join('\n')
  ).join('\n\n');

  // ── Render the template with nunjucks (only simple variable substitution now) ──
  const templateVars = {
    purpose_title: purpose.title,
    purpose_taskType: purpose.taskType,
    purpose_systemPrompt: purpose.systemPrompt,
    purpose_inputTemplate_line: purpose.inputTemplate ? `User input template hint: ${purpose.inputTemplate}` : '',
    purpose_outputFormat_line: purpose.outputFormat ? `Expected output format: ${purpose.outputFormat}` : '',
    column_count: schema.columns.length,
    row_count: schema.rowCount,
    column_names_str: columnNames.join(', '),
    column_role_lines: columnRoleLines,
    column_details: columnDetails,
    correlation_lines: correlationLines,
    sample_rows_text: sampleRowsText,
    seed_count: seedCount,
    easy_count: easy,
    medium_count: medium,
    hard_count: hard,
    min_columns_per_pair: minColumnsPerPair,
    cross_column_count: crossColumnCount,
    data_quality_completeness: Math.round((schema.dataQuality?.completeness ?? 0) * 100),
    data_quality_consistency: Math.round((schema.dataQuality?.consistency ?? 0) * 100),
  };

  const renderedPrompt = nunjucks.renderString(SEED_PROMPT_TEMPLATE, templateVars);

  // ── Build system message ──
  const systemMessage = [
    'You are an expert training data engineer at a world-class AI lab.',
    'You generate training pairs that maximize knowledge extraction from real data.',
    'You always respond with valid JSON arrays — no markdown, no commentary.',
    'Every pair you generate must demonstrate genuine domain expertise.',
  ].join(' ');

  return {
    systemMessage,
    userMessage: renderedPrompt,
    metadata: {
      columnsUsed: columnNames,
      sampleRowsIncluded: selectedRows.length,
      taskType: purpose.taskType,
      templateVariables: {
        seedCount, easy, medium, hard,
        minColumnsPerPair, crossColumnCount,
        schemaColumns: columnNames.length,
        correlationsFound: schema.correlations.length,
        dataQuality: schema.dataQuality,
      },
    },
  };
}

// ============================================================================
// DIVERSE ROW SELECTION — Don't just take first N rows
//
// NeMo Data Designer uses statistical samplers to ensure diversity.
// We approximate by selecting rows that maximize value coverage across
// categorical columns and spread across numeric ranges.
// ============================================================================

function selectDiverseRows(
  rows: Array<Record<string, any>>,
  schema: SchemaProfile,
  count: number,
): Array<Record<string, any>> {
  if (rows.length <= count) return rows;

  const selected: Array<Record<string, any>> = [];
  const seenCategoryValues: Record<string, Set<string>> = {};

  // Initialize tracking for categorical columns
  for (const col of schema.columns.filter(c => c.isCategorial)) {
    seenCategoryValues[col.name] = new Set();
  }

  // First pass: greedily pick rows that introduce new category values
  for (const row of rows) {
    if (selected.length >= count) break;

    let addsNewValue = false;
    for (const [colName, seen] of Object.entries(seenCategoryValues)) {
      const val = String(row[colName] ?? '');
      if (val && !seen.has(val)) {
        addsNewValue = true;
        break;
      }
    }

    if (addsNewValue || selected.length === 0) {
      selected.push(row);
      for (const [colName, seen] of Object.entries(seenCategoryValues)) {
        const val = String(row[colName] ?? '');
        if (val) seen.add(val);
      }
    }
  }

  // Second pass: if we still need rows, pick from remaining by spread
  if (selected.length < count) {
    const remaining = rows.filter(r => !selected.includes(r));
    // Pick evenly spaced rows from the remainder
    const step = Math.max(1, Math.floor(remaining.length / (count - selected.length)));
    for (let i = 0; i < remaining.length && selected.length < count; i += step) {
      selected.push(remaining[i]);
    }
  }

  return selected.slice(0, count);
}

// ============================================================================
// ADAPTIVE PARAMETERS — adjust generation config based on data shape
// ============================================================================

/**
 * Compute how many seeds to generate based on schema richness.
 * More columns + more correlations = more seeds needed to cover the space.
 */
function computeSeedCount(schema: SchemaProfile): number {
  const colCount = schema.columns.length;
  const hasCorrelations = schema.correlations.length > 0;
  const hasText = schema.columns.some(c => c.isText);

  // Base: 6 seeds for simple schemas, up to 10 for complex ones
  let count = 6;
  if (colCount > 8) count += 1;
  if (colCount > 15) count += 1;
  if (hasCorrelations) count += 1;
  if (hasText) count += 1;

  return Math.min(count, 10);
}

/**
 * Split seed count into difficulty tiers.
 * Follows curriculum learning: more easy pairs for stable base,
 * fewer hard pairs for peak performance.
 */
function computeDifficultyDistribution(
  total: number,
): { easy: number; medium: number; hard: number } {
  const easy = Math.ceil(total * 0.375);       // ~37.5%
  const hard = Math.max(2, Math.floor(total * 0.25)); // ~25%, min 2
  const medium = total - easy - hard;           // remainder
  return { easy, medium, hard };
}

// ============================================================================
// UTILITY: Build a prompt for the judge (used by quality-judge.ts)
// ============================================================================

export function buildJudgePrompt(
  pairs: Array<{ index: number; user: string; assistant: string }>,
  purpose: PurposeConfig,
): string {
  // Pre-truncate values before passing to nunjucks (nunjucks can't do [:200] slices)
  const truncatedPurpose = {
    ...purpose,
    systemPrompt: (purpose.systemPrompt || '').substring(0, 200),
  };
  const truncatedPairs = pairs.map(p => ({
    index: p.index,
    user: (p.user || '').substring(0, 500),
    assistant: (p.assistant || '').substring(0, 800),
  }));

  const judgeTemplate = `You are a training data quality judge. Score each pair on 5 axes (0.0 to 1.0).

CONTEXT: Pairs for fine-tuning with purpose "{{ purpose.title }}" ({{ purpose.taskType }})
System prompt: {{ purpose.systemPrompt }}

RUBRIC:
- coherence: Does the response logically follow from the input?
- fidelity: Does it accurately use the provided data? No hallucinations?
- complexity: Analytical depth. Echo = 0.2, cross-column insight = 0.7, non-obvious = 0.9+
- utility: Would this teach a model something valuable? Repetitive = low, unique = high
- naturalness: Real conversation feel? Template-robotic = low, natural = high

PAIRS:
{% for pair in pairs %}
[PAIR {{ pair.index }}]
USER: {{ pair.user }}
ASSISTANT: {{ pair.assistant }}
{% if not loop.last %}---{% endif %}
{% endfor %}

Respond ONLY with a JSON array:
[{"index": 0, "coherence": 0.8, "fidelity": 0.9, "complexity": 0.7, "utility": 0.8, "naturalness": 0.75}, ...]`;

  return nunjucks.renderString(judgeTemplate, { pairs: truncatedPairs, purpose: truncatedPurpose });
}
