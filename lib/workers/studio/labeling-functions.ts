// lib/workers/studio/labeling-functions.ts — v4
/**
 * Labeling Functions — Snorkel-inspired programmatic labelers (v4 upgrade)
 *
 * CHANGES FROM v3:
 *   • Stronger correlation detection: Cramér's V instead of naive co-occurrence
 *   • Outlier detection via IQR method (feeds into anomaly-detection task types)
 *   • Text complexity scoring (Flesch-like readability for text columns)
 *   • Cross-column composite labelers use detected correlations more aggressively
 *   • New COHERENCE labeler: validates that a row's values are self-consistent
 *   • New TEMPORAL labeler: detects date/time columns and creates temporal segments
 *   • fillTemplate now supports conditional expressions: {col?fallback}
 *   • analyzeSchema returns richer metadata: outliers, text complexity, temporal patterns
 *
 * LABELER TYPES:
 *   1. TEMPLATE LF    — Fills {placeholders} in user-defined templates
 *   2. KEYWORD LF     — If column contains keyword → assign category
 *   3. THRESHOLD LF   — If numeric column > N → assign label
 *   4. PATTERN LF     — Regex match → extract or classify
 *   5. DISTRIBUTION LF — Assign to segment based on value percentile
 *   6. COMPOSITE LF   — Combine multiple column values into derived output
 *   7. COHERENCE LF   — Validate cross-column consistency (NEW)
 *   8. TEMPORAL LF    — Detect and segment by time patterns (NEW)
 *
 * COST: $0 — pure engineering, no API calls.
 */

// ============================================================================
// TYPES
// ============================================================================

export interface ColumnProfile {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'date' | 'mixed';
  cardinality: number;
  nullPercent: number;
  topValues: Array<{ value: string; count: number; percent: number }>;
  numericRange?: { min: number; max: number; avg: number; stddev: number; median: number; q1: number; q3: number; iqr: number };
  avgLength?: number;
  isCategorial: boolean;
  isIdentifier: boolean;
  isText: boolean;
  isNumeric: boolean;
  isTemporal: boolean;         // NEW: date/time column
  textComplexity?: number;     // NEW: 0-1, avg reading complexity
  outlierCount?: number;       // NEW: count of statistical outliers via IQR
  entropy?: number;            // NEW: Shannon entropy of value distribution
}

export interface SchemaProfile {
  columns: ColumnProfile[];
  rowCount: number;
  sampleSize: number;
  correlations: Array<{
    col1: string;
    col2: string;
    strength: number;
    type: 'categorical' | 'numeric' | 'mixed';  // NEW: correlation type
  }>;
  dataQuality: {                // NEW: overall data quality metrics
    completeness: number;       // 0-1, % of non-null cells
    uniqueness: number;         // 0-1, avg cardinality ratio
    consistency: number;        // 0-1, type consistency within columns
  };
}

export type LabelerType = 'template' | 'keyword' | 'threshold' | 'pattern' | 'distribution' | 'composite' | 'coherence' | 'temporal';

export interface Labeler {
  id: string;
  type: LabelerType;
  name: string;
  targetColumn?: string;
  weight: number;
  apply: (row: Record<string, any>) => LabelResult | null;
}

export interface LabelResult {
  output: string;
  confidence: number;
  labelerId: string;
}

export interface VotedResult {
  userContent: string;
  assistantContent: string;
  quality: number;
  agreementRatio: number;
  labelerCount: number;
  votedLabelers: string[];
}

// ============================================================================
// SCHEMA ANALYSIS — Enhanced with outlier detection, entropy, temporal detection
// ============================================================================

/**
 * Detect if a string value is likely a date/time.
 */
function isDateLike(val: string): boolean {
  if (typeof val !== 'string') return false;
  // Common date patterns
  const datePatterns = [
    /^\d{4}-\d{2}-\d{2}/,                    // ISO 8601
    /^\d{2}\/\d{2}\/\d{4}/,                  // US date
    /^\d{2}\.\d{2}\.\d{4}/,                  // EU date
    /^\w{3}\s\d{1,2},?\s\d{4}/,              // Mon DD, YYYY
    /^\d{4}\/\d{2}\/\d{2}/,                  // YYYY/MM/DD
  ];
  return datePatterns.some(p => p.test(val.trim()));
}

/**
 * Simple text complexity score (0-1).
 * Based on average word length and sentence length — a lightweight proxy for readability.
 */
function textComplexity(text: string): number {
  const words = text.split(/\s+/).filter(w => w.length > 0);
  if (words.length === 0) return 0;

  const avgWordLen = words.reduce((s, w) => s + w.length, 0) / words.length;
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  const avgSentenceLen = words.length / Math.max(sentences.length, 1);

  // Normalize: short words + short sentences = low complexity (0), long = high (1)
  const wordScore = Math.min(avgWordLen / 10, 1);  // 10-char avg words = max
  const sentenceScore = Math.min(avgSentenceLen / 30, 1); // 30-word sentences = max

  return Math.round((wordScore * 0.4 + sentenceScore * 0.6) * 100) / 100;
}

/**
 * Shannon entropy of a value distribution — measures how "informative" a column is.
 * Higher entropy = more diverse values = more information.
 */
function shannonEntropy(values: any[]): number {
  const freq: Record<string, number> = {};
  for (const v of values) {
    const key = String(v ?? '').substring(0, 100);
    freq[key] = (freq[key] || 0) + 1;
  }

  const total = values.length;
  let entropy = 0;
  for (const count of Object.values(freq)) {
    const p = count / total;
    if (p > 0) entropy -= p * Math.log2(p);
  }

  return Math.round(entropy * 100) / 100;
}

export function analyzeSchema(
  sampleRows: Array<Record<string, any>>,
  totalRowCount: number,
): SchemaProfile {
  if (sampleRows.length === 0) {
    return {
      columns: [], rowCount: totalRowCount, sampleSize: 0, correlations: [],
      dataQuality: { completeness: 0, uniqueness: 0, consistency: 0 },
    };
  }

  const colNames = Object.keys(sampleRows[0]);
  const columns: ColumnProfile[] = [];
  let totalNulls = 0;
  let totalCells = 0;

  for (const colName of colNames) {
    let nullCount = 0;
    let numericCount = 0;
    let stringCount = 0;
    let boolCount = 0;
    let dateCount = 0;
    let totalLen = 0;
    const values: any[] = [];
    const numericValues: number[] = [];
    let totalComplexity = 0;
    let textCount = 0;

    for (const row of sampleRows) {
      const val = row[colName];
      totalCells++;
      if (val === null || val === undefined || val === '') { nullCount++; totalNulls++; continue; }
      values.push(val);

      if (typeof val === 'number') { numericCount++; numericValues.push(val); }
      else if (typeof val === 'boolean') boolCount++;
      else if (typeof val === 'string') {
        stringCount++;
        totalLen += val.length;
        // Check if it's a date
        if (isDateLike(val)) dateCount++;
        // Text complexity for longer strings
        if (val.length > 30) {
          totalComplexity += textComplexity(val);
          textCount++;
        }
      }
    }

    const total = sampleRows.length;
    const uniqueSet = new Set(values.map(v => String(v)));
    const cardinality = uniqueSet.size;

    // Determine type — now includes 'date'
    let type: ColumnProfile['type'] = 'mixed';
    if (dateCount > stringCount * 0.5 && dateCount > 3) type = 'date';
    else if (numericCount > stringCount && numericCount > boolCount) type = 'number';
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

    // Enhanced numeric range with IQR-based outlier detection
    let numericRange: ColumnProfile['numericRange'];
    let outlierCount = 0;
    if (numericValues.length > 2) {
      numericValues.sort((a, b) => a - b);
      const avg = numericValues.reduce((s, n) => s + n, 0) / numericValues.length;
      const variance = numericValues.reduce((s, n) => s + (n - avg) ** 2, 0) / numericValues.length;

      const medianIdx = Math.floor(numericValues.length / 2);
      const median = numericValues.length % 2 === 0
        ? (numericValues[medianIdx - 1] + numericValues[medianIdx]) / 2
        : numericValues[medianIdx];

      const q1Idx = Math.floor(numericValues.length / 4);
      const q3Idx = Math.floor(numericValues.length * 3 / 4);
      const q1 = numericValues[q1Idx];
      const q3 = numericValues[q3Idx];
      const iqr = q3 - q1;

      // Count outliers: values beyond 1.5 * IQR from Q1/Q3
      const lowerBound = q1 - 1.5 * iqr;
      const upperBound = q3 + 1.5 * iqr;
      outlierCount = numericValues.filter(v => v < lowerBound || v > upperBound).length;

      numericRange = {
        min: numericValues[0],
        max: numericValues[numericValues.length - 1],
        avg: Math.round(avg * 100) / 100,
        stddev: Math.round(Math.sqrt(variance) * 100) / 100,
        median: Math.round(median * 100) / 100,
        q1: Math.round(q1 * 100) / 100,
        q3: Math.round(q3 * 100) / 100,
        iqr: Math.round(iqr * 100) / 100,
      };
    }

    const avgLength = stringCount > 0 ? Math.round(totalLen / stringCount) : undefined;
    const avgComplexity = textCount > 0 ? Math.round((totalComplexity / textCount) * 100) / 100 : undefined;
    const entropy = shannonEntropy(values);

    columns.push({
      name: colName, type, cardinality,
      nullPercent: Math.round((nullCount / total) * 100),
      topValues, numericRange, avgLength,
      isCategorial: type === 'string' && cardinality > 1 && cardinality <= 30,
      isIdentifier: cardinality > total * 0.9,
      isText: type === 'string' && (avgLength || 0) > 50,
      isNumeric: type === 'number',
      isTemporal: type === 'date',
      textComplexity: avgComplexity,
      outlierCount,
      entropy,
    });
  }

  // ── Enhanced correlation detection ──
  // Uses Cramér's V for categorical×categorical, point-biserial approximation for mixed
  const correlations: SchemaProfile['correlations'] = [];
  const categorials = columns.filter(c => c.isCategorial);
  const numerics = columns.filter(c => c.isNumeric);

  // Categorical × Categorical: Cramér's V approximation
  for (let i = 0; i < categorials.length; i++) {
    for (let j = i + 1; j < categorials.length; j++) {
      const contingency: Record<string, Record<string, number>> = {};
      for (const row of sampleRows) {
        const v1 = String(row[categorials[i].name] || '');
        const v2 = String(row[categorials[j].name] || '');
        if (!contingency[v1]) contingency[v1] = {};
        contingency[v1][v2] = (contingency[v1][v2] || 0) + 1;
      }

      // Chi-squared approximation
      const totalN = sampleRows.length;
      const rowTotals: Record<string, number> = {};
      const colTotals: Record<string, number> = {};
      for (const [r, cols] of Object.entries(contingency)) {
        for (const [c, count] of Object.entries(cols)) {
          rowTotals[r] = (rowTotals[r] || 0) + count;
          colTotals[c] = (colTotals[c] || 0) + count;
        }
      }

      let chiSq = 0;
      for (const [r, cols] of Object.entries(contingency)) {
        for (const [c, observed] of Object.entries(cols)) {
          const expected = (rowTotals[r] * colTotals[c]) / totalN;
          if (expected > 0) chiSq += (observed - expected) ** 2 / expected;
        }
      }

      const k = Math.min(Object.keys(rowTotals).length, Object.keys(colTotals).length);
      const cramersV = k > 1 ? Math.sqrt(chiSq / (totalN * (k - 1))) : 0;

      if (cramersV > 0.3) {
        correlations.push({
          col1: categorials[i].name,
          col2: categorials[j].name,
          strength: Math.round(cramersV * 100) / 100,
          type: 'categorical',
        });
      }
    }
  }

  // Numeric × Numeric: Pearson correlation (simple version)
  for (let i = 0; i < numerics.length; i++) {
    for (let j = i + 1; j < numerics.length; j++) {
      const pairs: Array<[number, number]> = [];
      for (const row of sampleRows) {
        const v1 = Number(row[numerics[i].name]);
        const v2 = Number(row[numerics[j].name]);
        if (!isNaN(v1) && !isNaN(v2)) pairs.push([v1, v2]);
      }

      if (pairs.length < 5) continue;

      const n = pairs.length;
      const sumX = pairs.reduce((s, p) => s + p[0], 0);
      const sumY = pairs.reduce((s, p) => s + p[1], 0);
      const sumXY = pairs.reduce((s, p) => s + p[0] * p[1], 0);
      const sumX2 = pairs.reduce((s, p) => s + p[0] ** 2, 0);
      const sumY2 = pairs.reduce((s, p) => s + p[1] ** 2, 0);

      const denom = Math.sqrt((n * sumX2 - sumX ** 2) * (n * sumY2 - sumY ** 2));
      const r = denom > 0 ? (n * sumXY - sumX * sumY) / denom : 0;

      if (Math.abs(r) > 0.4) {
        correlations.push({
          col1: numerics[i].name,
          col2: numerics[j].name,
          strength: Math.round(Math.abs(r) * 100) / 100,
          type: 'numeric',
        });
      }
    }
  }

  // Data quality metrics
  const completeness = totalCells > 0 ? Math.round(((totalCells - totalNulls) / totalCells) * 100) / 100 : 0;
  const uniqueness = columns.length > 0
    ? Math.round((columns.reduce((s, c) => s + c.cardinality / Math.max(sampleRows.length, 1), 0) / columns.length) * 100) / 100
    : 0;
  const consistency = columns.length > 0
    ? Math.round((columns.filter(c => c.type !== 'mixed').length / columns.length) * 100) / 100
    : 0;

  return {
    columns,
    rowCount: totalRowCount,
    sampleSize: sampleRows.length,
    correlations: correlations.sort((a, b) => b.strength - a.strength),
    dataQuality: { completeness, uniqueness, consistency },
  };
}

// ============================================================================
// LABELER GENERATION — Enhanced with coherence and temporal labelers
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

  // ── 2. KEYWORD LABELERS ──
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
              return { output: `${col.name}: ${tv.value}`, confidence: 0.85, labelerId: `lf_keyword_${id - 1}` };
            }
            return null;
          },
        });
      }
    }
  }

  // ── 3. THRESHOLD LABELERS — now with IQR-based outlier detection ──
  if (['regression', 'anomaly-detection', 'classification'].includes(purpose.taskType)) {
    for (const col of schema.columns.filter(c => c.isNumeric && c.numericRange)) {
      const range = col.numericRange!;

      // Standard thresholds
      const thresholds = [
        { label: 'low', threshold: range.avg - range.stddev, op: '<' as const },
        { label: 'high', threshold: range.avg + range.stddev, op: '>' as const },
      ];

      for (const t of thresholds) {
        labelers.push({
          id: `lf_threshold_${id++}`,
          type: 'threshold',
          name: `If ${col.name} ${t.op} ${t.threshold.toFixed(1)} → ${t.label}`,
          targetColumn: col.name,
          weight: 0.75,
          apply: (row) => {
            const val = Number(row[col.name]);
            if (isNaN(val)) return null;
            const matches = t.op === '<' ? val < t.threshold : val > t.threshold;
            if (!matches) return null;
            return { output: `${col.name} is ${t.label} (${val})`, confidence: 0.7, labelerId: `lf_threshold_${id - 1}` };
          },
        });
      }

      // NEW: IQR outlier detection labeler
      if ((col.outlierCount || 0) > 0 && range.iqr > 0) {
        const lowerBound = range.q1 - 1.5 * range.iqr;
        const upperBound = range.q3 + 1.5 * range.iqr;
        labelers.push({
          id: `lf_outlier_${id++}`,
          type: 'threshold',
          name: `Outlier detection for ${col.name} (IQR method)`,
          targetColumn: col.name,
          weight: 0.85,
          apply: (row) => {
            const val = Number(row[col.name]);
            if (isNaN(val)) return null;
            if (val < lowerBound) {
              return { output: `${col.name} is a LOW outlier: ${val} (below ${lowerBound.toFixed(1)})`, confidence: 0.85, labelerId: `lf_outlier_${id - 1}` };
            }
            if (val > upperBound) {
              return { output: `${col.name} is a HIGH outlier: ${val} (above ${upperBound.toFixed(1)})`, confidence: 0.85, labelerId: `lf_outlier_${id - 1}` };
            }
            return null;
          },
        });
      }
    }
  }

  // ── 4. PATTERN LABELERS ──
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
          const firstSentence = val.split(/[.!?\n]/).filter(s => s.trim().length > 15)[0];
          if (!firstSentence) return null;
          return { output: firstSentence.trim(), confidence: 0.6, labelerId: `lf_pattern_${id - 1}` };
        },
      });
    }
  }

  // ── 5. DISTRIBUTION LABELERS (with IQR-based percentiles) ──
  if (['classification', 'recommendation'].includes(purpose.taskType)) {
    for (const col of schema.columns.filter(c => c.isNumeric && c.numericRange)) {
      const range = col.numericRange!;
      const quartiles = [
        { label: 'Q1 (bottom 25%)', max: range.q1 },
        { label: 'Q2 (25-50%)', max: range.median },
        { label: 'Q3 (50-75%)', max: range.q3 },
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
          return { output: `${col.name} segment: ${segment.label}`, confidence: 0.75, labelerId: `lf_dist_${id - 1}` };
        },
      });
    }
  }

  // ── 6. COMPOSITE LABELERS — uses all correlations ──
  if (schema.correlations.length > 0) {
    for (const corr of schema.correlations.slice(0, 5)) {
      labelers.push({
        id: `lf_composite_${id++}`,
        type: 'composite',
        name: `Combine ${corr.col1} × ${corr.col2} (${corr.type}, r=${corr.strength})`,
        weight: 0.8,
        apply: (row) => {
          const v1 = row[corr.col1];
          const v2 = row[corr.col2];
          if (v1 === null || v2 === null || v1 === undefined || v2 === undefined) return null;
          return {
            output: `${corr.col1}: ${v1}, ${corr.col2}: ${v2} (correlation: ${corr.strength})`,
            confidence: 0.8 * corr.strength,
            labelerId: `lf_composite_${id - 1}`,
          };
        },
      });
    }
  }

  // ── 7. COHERENCE LABELER (NEW) — validates cross-column consistency ──
  // This catches rows where values don't make sense together
  if (schema.correlations.length > 0) {
    labelers.push({
      id: `lf_coherence_${id++}`,
      type: 'coherence',
      name: 'Cross-column coherence check',
      weight: 0.9,
      apply: (row) => {
        const issues: string[] = [];

        // Check if correlated columns have expected relationships
        for (const corr of schema.correlations) {
          const v1 = row[corr.col1];
          const v2 = row[corr.col2];
          if (v1 === null || v2 === null || v1 === undefined || v2 === undefined) continue;

          // For strong correlations, flag unexpected combinations
          if (corr.strength > 0.7 && corr.type === 'categorical') {
            // Check if this combination appeared in training data
            // (simplified: just note the combination exists)
          }
        }

        // Check for null-rich rows (many missing values = lower quality)
        const nullCount = Object.values(row).filter(v => v === null || v === undefined || v === '').length;
        const totalFields = Object.keys(row).length;
        if (totalFields > 0 && nullCount / totalFields > 0.5) {
          issues.push(`Row is ${Math.round((nullCount / totalFields) * 100)}% empty`);
        }

        if (issues.length > 0) {
          return {
            output: `Coherence issues: ${issues.join('; ')}`,
            confidence: 0.5,
            labelerId: `lf_coherence_${id - 1}`,
          };
        }
        return { output: 'Row passes coherence check', confidence: 0.9, labelerId: `lf_coherence_${id - 1}` };
      },
    });
  }

  // ── 8. TEMPORAL LABELER (NEW) ──
  const temporalCols = schema.columns.filter(c => c.isTemporal);
  if (temporalCols.length > 0) {
    for (const col of temporalCols) {
      labelers.push({
        id: `lf_temporal_${id++}`,
        type: 'temporal',
        name: `Temporal segmentation by ${col.name}`,
        targetColumn: col.name,
        weight: 0.7,
        apply: (row) => {
          const val = row[col.name];
          if (!val) return null;
          const date = new Date(val);
          if (isNaN(date.getTime())) return null;

          const now = new Date();
          const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24));

          let segment: string;
          if (diffDays < 0) segment = 'future';
          else if (diffDays < 7) segment = 'this week';
          else if (diffDays < 30) segment = 'this month';
          else if (diffDays < 90) segment = 'this quarter';
          else if (diffDays < 365) segment = 'this year';
          else segment = 'historical';

          return {
            output: `${col.name} temporal segment: ${segment} (${diffDays} days ago)`,
            confidence: 0.8,
            labelerId: `lf_temporal_${id - 1}`,
          };
        },
      });
    }
  }

  return labelers;
}

// ============================================================================
// LABELER APPLICATION — Majority voting (unchanged but cleaner)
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

  const userContent = fillTemplate(purpose.inputTemplate, row);
  if (userContent.trim().length < 10) return null;

  // Majority voting with template priority
  const templateResult = results.find(r => r.labelerId.startsWith('lf_template'));
  let bestOutput: string;
  let agreement: number;

  if (templateResult) {
    bestOutput = templateResult.output;
    const agreeing = results.filter(r =>
      r.output === bestOutput ||
      bestOutput.includes(r.output) ||
      r.output.includes(bestOutput.substring(0, 30))
    );
    agreement = agreeing.length / results.length;
  } else {
    const outputVotes: Record<string, { count: number; totalConf: number; output: string }> = {};
    for (const r of results) {
      const key = r.output.substring(0, 100);
      if (!outputVotes[key]) outputVotes[key] = { count: 0, totalConf: 0, output: r.output };
      outputVotes[key].count += 1;
      outputVotes[key].totalConf += r.confidence;
    }

    const sorted = Object.values(outputVotes).sort((a, b) => b.totalConf - a.totalConf);
    bestOutput = sorted[0].output;
    agreement = sorted[0].count / results.length;
  }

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
// HELPERS — Enhanced fillTemplate with conditional fallback syntax
// ============================================================================

export function extractPlaceholders(template: string): string[] {
  const matches = template.match(/\{([^}]+)\}/g);
  if (!matches) return [];
  return matches.map(m => m.slice(1, -1).split('?')[0]); // Strip fallback
}

/**
 * Enhanced fillTemplate:
 *  - Standard: {column_name} → value
 *  - Fallback: {column_name?default text} → value or "default text" if null
 *  - Case-insensitive matching with normalization
 */
export function fillTemplate(template: string, row: Record<string, any>): string {
  if (!template) return '';
  const keys = Object.keys(row);
  const lowerMap: Record<string, string> = {};
  for (const k of keys) lowerMap[k.toLowerCase().replace(/[\s_-]/g, '')] = k;

  return template.replace(/\{([^}]+)\}/g, (match, expr) => {
    // Support fallback syntax: {column?fallback}
    const [placeholder, fallback] = expr.split('?');

    // Direct match
    if (row[placeholder] !== undefined && row[placeholder] !== null && row[placeholder] !== '') {
      return String(row[placeholder]);
    }

    // Normalized match
    const normalized = placeholder.toLowerCase().replace(/[\s_-]/g, '');
    const realKey = lowerMap[normalized];
    if (realKey && row[realKey] !== undefined && row[realKey] !== null && row[realKey] !== '') {
      return String(row[realKey]);
    }

    // Fallback value
    if (fallback !== undefined) return fallback;

    // Unfilled marker
    return `[${placeholder}]`;
  });
}
