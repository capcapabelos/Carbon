// lib/workers/studio/labeling-functions.ts
/**
 * Labeling Functions — Snorkel-inspired programmatic labelers
 *
 * Instead of asking an LLM to label every row, we generate programmatic
 * rules from the data schema and apply them mechanically. Multiple labelers
 * "vote" on each row — agreement = high quality, disagreement = flag for review.
 *
 * LABELER TYPES:
 *   1. TEMPLATE LF    — Fills {placeholders} in user-defined templates
 *   2. KEYWORD LF     — If column contains keyword → assign category
 *   3. THRESHOLD LF   — If numeric column > N → assign label
 *   4. PATTERN LF     — Regex match → extract or classify
 *   5. DISTRIBUTION LF — Assign to segment based on value percentile
 *   6. COMPOSITE LF   — Combine multiple column values into derived output
 *
 * WORKFLOW:
 *   1. analyzeSchema(sampleRows) → detects column types, distributions
 *   2. generateLabelers(purpose, schema) → produces LF set for this task
 *   3. applyLabelers(row, labelers) → returns { output, quality, agreement }
 *   4. buildPair(purpose, row, labelResult) → training pair ready to persist
 *
 * COST: $0 — pure engineering, no API calls.
 */

// ============================================================================
// TYPES
// ============================================================================

export interface ColumnProfile {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'mixed';
  cardinality: number;
  nullPercent: number;
  topValues: Array<{ value: string; count: number; percent: number }>;
  numericRange?: { min: number; max: number; avg: number; stddev: number };
  avgLength?: number;
  isCategorial: boolean;    // cardinality < 30 and type is string
  isIdentifier: boolean;    // high cardinality, likely PK/FK
  isText: boolean;          // avg length > 50, likely free text
  isNumeric: boolean;
}

export interface SchemaProfile {
  columns: ColumnProfile[];
  rowCount: number;
  sampleSize: number;
  // Detected relationships between columns
  correlations: Array<{ col1: string; col2: string; strength: number }>;
}

export type LabelerType = 'template' | 'keyword' | 'threshold' | 'pattern' | 'distribution' | 'composite';

export interface Labeler {
  id: string;
  type: LabelerType;
  name: string;           // Human-readable description
  targetColumn?: string;  // Which column this labeler primarily uses
  weight: number;         // 0-1, how much to trust this labeler
  apply: (row: Record<string, any>) => LabelResult | null;
}

export interface LabelResult {
  output: string;         // The generated output/label
  confidence: number;     // 0-1, how confident this labeler is
  labelerId: string;
}

export interface VotedResult {
  userContent: string;
  assistantContent: string;
  quality: number;        // 0-1, based on labeler agreement
  agreementRatio: number; // What fraction of labelers agreed
  labelerCount: number;
  votedLabelers: string[];
}

// ============================================================================
// SCHEMA ANALYSIS — Detect column types and patterns from sample
// ============================================================================

export function analyzeSchema(
  sampleRows: Array<Record<string, any>>,
  totalRowCount: number,
): SchemaProfile {
  if (sampleRows.length === 0) {
    return { columns: [], rowCount: totalRowCount, sampleSize: 0, correlations: [] };
  }

  const colNames = Object.keys(sampleRows[0]);
  const columns: ColumnProfile[] = [];

  for (const colName of colNames) {
    let nullCount = 0;
    let numericCount = 0;
    let stringCount = 0;
    let boolCount = 0;
    let totalLen = 0;
    const values: any[] = [];
    const numericValues: number[] = [];

    for (const row of sampleRows) {
      const val = row[colName];
      if (val === null || val === undefined || val === '') { nullCount++; continue; }
      values.push(val);
      if (typeof val === 'number') { numericCount++; numericValues.push(val); }
      else if (typeof val === 'boolean') boolCount++;
      else if (typeof val === 'string') { stringCount++; totalLen += val.length; }
    }

    const total = sampleRows.length;
    const uniqueSet = new Set(values.map(v => String(v)));
    const cardinality = uniqueSet.size;

    // Determine type
    let type: ColumnProfile['type'] = 'mixed';
    if (numericCount > stringCount && numericCount > boolCount) type = 'number';
    else if (boolCount > numericCount && boolCount > stringCount) type = 'boolean';
    else if (stringCount > 0) type = 'string';

    // Frequency distribution
    const freq: Record<string, number> = {};
    for (const v of values) {
      const key = String(v).substring(0, 200);
      freq[key] = (freq[key] || 0) + 1;
    }
    const topValues = Object.entries(freq)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([value, count]) => ({ value, count, percent: Math.round((count / values.length) * 100) }));

    // Numeric range
    let numericRange: ColumnProfile['numericRange'];
    if (numericValues.length > 2) {
      numericValues.sort((a, b) => a - b);
      const avg = numericValues.reduce((s, n) => s + n, 0) / numericValues.length;
      const variance = numericValues.reduce((s, n) => s + (n - avg) ** 2, 0) / numericValues.length;
      numericRange = {
        min: numericValues[0],
        max: numericValues[numericValues.length - 1],
        avg: Math.round(avg * 100) / 100,
        stddev: Math.round(Math.sqrt(variance) * 100) / 100,
      };
    }

    const avgLength = stringCount > 0 ? Math.round(totalLen / stringCount) : undefined;

    columns.push({
      name: colName, type, cardinality,
      nullPercent: Math.round((nullCount / total) * 100),
      topValues, numericRange, avgLength,
      isCategorial: type === 'string' && cardinality > 1 && cardinality <= 30,
      isIdentifier: cardinality > total * 0.9,
      isText: type === 'string' && (avgLength || 0) > 50,
      isNumeric: type === 'number',
    });
  }

  // Simple correlation detection: if two categorial columns co-occur predictably
  const correlations: SchemaProfile['correlations'] = [];
  const categorials = columns.filter(c => c.isCategorial);
  for (let i = 0; i < categorials.length; i++) {
    for (let j = i + 1; j < categorials.length; j++) {
      const pairs: Record<string, Set<string>> = {};
      for (const row of sampleRows) {
        const v1 = String(row[categorials[i].name] || '');
        const v2 = String(row[categorials[j].name] || '');
        if (!pairs[v1]) pairs[v1] = new Set();
        pairs[v1].add(v2);
      }
      // If each value of col1 maps to ~1 value of col2, strong correlation
      const avgMappings = Object.values(pairs).reduce((s, set) => s + set.size, 0) / Math.max(Object.keys(pairs).length, 1);
      if (avgMappings < 2) {
        correlations.push({ col1: categorials[i].name, col2: categorials[j].name, strength: 1 / avgMappings });
      }
    }
  }

  return { columns, rowCount: totalRowCount, sampleSize: sampleRows.length, correlations };
}

// ============================================================================
// LABELER GENERATION — Creates labeling functions from schema + purpose
// ============================================================================

export function generateLabelers(
  purpose: { taskType: string; inputTemplate: string; outputFormat: string; systemPrompt: string },
  schema: SchemaProfile,
): Labeler[] {
  const labelers: Labeler[] = [];
  let id = 0;

  // ── 1. TEMPLATE LABELER (always — uses user's templates) ──
  if (purpose.inputTemplate.includes('{') && purpose.outputFormat.includes('{')) {
    labelers.push({
      id: `lf_template_${id++}`,
      type: 'template',
      name: 'User-defined template',
      weight: 1.0,
      apply: (row) => {
        const output = fillTemplate(purpose.outputFormat, row);
        const unfilled = (output.match(/\[[^\]]+\]/g) || []).length;
        const totalPlaceholders = extractPlaceholders(purpose.outputFormat).length;
        if (totalPlaceholders > 0 && unfilled / totalPlaceholders > 0.4) return null;
        if (output.trim().length < 5) return null;
        return { output, confidence: 1.0 - (unfilled / Math.max(totalPlaceholders, 1)) * 0.5, labelerId: `lf_template_${id - 1}` };
      },
    });
  }

  // ── 2. KEYWORD LABELERS (for classification tasks) ──
  if (['classification', 'anomaly-detection'].includes(purpose.taskType)) {
    for (const col of schema.columns.filter(c => c.isCategorial)) {
      for (const tv of col.topValues.slice(0, 5)) {
        labelers.push({
          id: `lf_keyword_${id++}`,
          type: 'keyword',
          name: `If ${col.name} = "${tv.value}" → classify`,
          targetColumn: col.name,
          weight: tv.percent > 20 ? 0.9 : 0.7,
          apply: (row) => {
            if (String(row[col.name]) === tv.value) {
              return {
                output: `${col.name}: ${tv.value}`,
                confidence: 0.85,
                labelerId: `lf_keyword_${id - 1}`,
              };
            }
            return null;
          },
        });
      }
    }
  }

  // ── 3. THRESHOLD LABELERS (for regression / anomaly) ──
  if (['regression', 'anomaly-detection', 'classification'].includes(purpose.taskType)) {
    for (const col of schema.columns.filter(c => c.isNumeric && c.numericRange)) {
      const range = col.numericRange!;
      const thresholds = [
        { label: 'low', threshold: range.avg - range.stddev, op: '<' as const },
        { label: 'high', threshold: range.avg + range.stddev, op: '>' as const },
      ];

      for (const t of thresholds) {
        labelers.push({
          id: `lf_threshold_${id++}`,
          type: 'threshold',
          name: `If ${col.name} ${t.op} ${t.threshold} → ${t.label}`,
          targetColumn: col.name,
          weight: 0.75,
          apply: (row) => {
            const val = Number(row[col.name]);
            if (isNaN(val)) return null;
            const matches = t.op === '<' ? val < t.threshold : val > t.threshold;
            if (!matches) return null;
            return {
              output: `${col.name} is ${t.label} (${val})`,
              confidence: 0.7,
              labelerId: `lf_threshold_${id - 1}`,
            };
          },
        });
      }
    }
  }

  // ── 4. PATTERN LABELERS (for extraction) ──
  if (['extraction', 'classification'].includes(purpose.taskType)) {
    for (const col of schema.columns.filter(c => c.isText)) {
      labelers.push({
        id: `lf_pattern_${id++}`,
        type: 'pattern',
        name: `Extract key content from ${col.name}`,
        targetColumn: col.name,
        weight: 0.65,
        apply: (row) => {
          const val = String(row[col.name] || '');
          if (val.length < 10) return null;
          // Extract first meaningful sentence
          const firstSentence = val.split(/[.!?\n]/).filter(s => s.trim().length > 15)[0];
          if (!firstSentence) return null;
          return {
            output: firstSentence.trim(),
            confidence: 0.6,
            labelerId: `lf_pattern_${id - 1}`,
          };
        },
      });
    }
  }

  // ── 5. DISTRIBUTION LABELERS (segment assignment) ──
  if (['classification', 'recommendation'].includes(purpose.taskType)) {
    for (const col of schema.columns.filter(c => c.isNumeric && c.numericRange)) {
      const range = col.numericRange!;
      const quartiles = [
        { label: 'Q1 (bottom 25%)', max: range.avg - range.stddev * 0.675 },
        { label: 'Q2 (25-50%)', max: range.avg },
        { label: 'Q3 (50-75%)', max: range.avg + range.stddev * 0.675 },
        { label: 'Q4 (top 25%)', max: Infinity },
      ];

      labelers.push({
        id: `lf_dist_${id++}`,
        type: 'distribution',
        name: `Segment by ${col.name} quartile`,
        targetColumn: col.name,
        weight: 0.7,
        apply: (row) => {
          const val = Number(row[col.name]);
          if (isNaN(val)) return null;
          const segment = quartiles.find(q => val <= q.max) || quartiles[quartiles.length - 1];
          return {
            output: `${col.name} segment: ${segment.label}`,
            confidence: 0.75,
            labelerId: `lf_dist_${id - 1}`,
          };
        },
      });
    }
  }

  // ── 6. COMPOSITE LABELERS (combine multiple columns) ──
  if (schema.correlations.length > 0) {
    for (const corr of schema.correlations.slice(0, 3)) {
      labelers.push({
        id: `lf_composite_${id++}`,
        type: 'composite',
        name: `Combine ${corr.col1} × ${corr.col2}`,
        weight: 0.8,
        apply: (row) => {
          const v1 = row[corr.col1];
          const v2 = row[corr.col2];
          if (v1 === null || v2 === null || v1 === undefined || v2 === undefined) return null;
          return {
            output: `${corr.col1}: ${v1}, ${corr.col2}: ${v2}`,
            confidence: 0.8 * corr.strength,
            labelerId: `lf_composite_${id - 1}`,
          };
        },
      });
    }
  }

  return labelers;
}

// ============================================================================
// LABELER APPLICATION — Majority voting
// ============================================================================

export function applyLabelers(
  row: Record<string, any>,
  labelers: Labeler[],
  purpose: { inputTemplate: string; systemPrompt: string },
): VotedResult | null {
  const results: LabelResult[] = [];

  for (const labeler of labelers) {
    try {
      const result = labeler.apply(row);
      if (result) results.push(result);
    } catch { /* skip failed labeler */ }
  }

  if (results.length === 0) return null;

  // Build user content from input template
  const userContent = fillTemplate(purpose.inputTemplate, row);
  if (userContent.trim().length < 10) return null;

  // Majority voting: group outputs, pick most common
  // For template labelers (weight 1.0), they win if present
  const templateResult = results.find(r => r.labelerId.startsWith('lf_template'));
  let bestOutput: string;
  let agreement: number;

  if (templateResult) {
    // Template exists and succeeded — use it, quality boosted by how many others agree
    bestOutput = templateResult.output;
    const agreeing = results.filter(r => {
      // Fuzzy agreement: other labeler's output is contained in template output or vice versa
      return r.output === bestOutput ||
        bestOutput.includes(r.output) ||
        r.output.includes(bestOutput.substring(0, 30));
    });
    agreement = agreeing.length / results.length;
  } else {
    // No template — vote among remaining labelers
    const outputVotes: Record<string, { count: number; totalConf: number; output: string }> = {};
    for (const r of results) {
      const key = r.output.substring(0, 100); // normalize for grouping
      if (!outputVotes[key]) outputVotes[key] = { count: 0, totalConf: 0, output: r.output };
      outputVotes[key].count += 1;
      outputVotes[key].totalConf += r.confidence;
    }

    const sorted = Object.values(outputVotes).sort((a, b) => b.totalConf - a.totalConf);
    bestOutput = sorted[0].output;
    agreement = sorted[0].count / results.length;
  }

  // Quality = weighted agreement + average confidence
  const avgConfidence = results.reduce((s, r) => s + r.confidence, 0) / results.length;
  const quality = Math.min(1, agreement * 0.6 + avgConfidence * 0.4);

  return {
    userContent,
    assistantContent: bestOutput,
    quality: Math.round(quality * 100) / 100,
    agreementRatio: Math.round(agreement * 100) / 100,
    labelerCount: results.length,
    votedLabelers: results.map(r => r.labelerId),
  };
}

// ============================================================================
// HELPERS (shared with pair worker)
// ============================================================================

export function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([^}]+)\}/g);
  if (!matches) return [];
  return matches.map(m => m.slice(1, -1));
}

export function fillTemplate(template: string, row: Record<string, any>): string {
  if (!template) return '';
  const keys = Object.keys(row);
  const lowerMap: Record<string, string> = {};
  for (const k of keys) lowerMap[k.toLowerCase().replace(/[\s_-]/g, '')] = k;

  return template.replace(/\{([^}]+)\}/g, (match, placeholder) => {
    if (row[placeholder] !== undefined && row[placeholder] !== null) return String(row[placeholder]);
    const normalized = placeholder.toLowerCase().replace(/[\s_-]/g, '');
    const realKey = lowerMap[normalized];
    if (realKey && row[realKey] !== undefined && row[realKey] !== null) return String(row[realKey]);
    return `[${placeholder}]`;
  });
}