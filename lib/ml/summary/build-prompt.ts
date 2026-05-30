// lib/ml/summary/build-prompt.ts
//
// Pure prompt builder for the "Summarize with AI" feature. Takes a
// structured run-context payload (metrics + leaderboard + target stats
// + training config + dataset schema + wizard capabilities) and
// returns the (system, user) messages to send to Claude.
//
// Why a separate module:
//   - The prompt is the WHOLE quality of the feature. Bad prompt →
//     generic "your model is OK" output. Good prompt → contextualised
//     analysis that names real columns and real wizard knobs.
//   - The endpoint that calls this just orchestrates I/O. The
//     interesting craft lives here.
//
// Design — what the prompt achieves WITHOUT canned examples:
//   1. The system prompt sets the structure (three section headers),
//      the style (bold numbers, no hedging), and the discipline
//      (recommendations must reference a real knob from the wizard
//      capabilities list, or a real column from the dataset schema).
//   2. The user prompt carries the structured context: dataset schema
//      with typed columns + current wizard config snapshot + headline
//      metrics + leaderboard. Specific phrasings ("from X to Y",
//      "16 samples is limited for 20 features") emerge because the
//      raw signals are right there to read off; no template strings.

import {
  renderDatasetSchema,
  renderWizardKnobs,
  renderWizardUnavailable,
  type DatasetFeatureView,
  type RawConfigBlob,
} from './wizard-capabilities';

export type Purpose = 'regression' | 'classification' | 'forecast';


export interface SummaryContext {
  /** Display name for the model — shown in modal header + referenced
   *  inline in the summary so it reads as "this model" not generic. */
  modelName: string;
  purpose: Purpose;
  /** Name of the target column (e.g. "capacity") — drives the unit
   *  Claude appends to metrics ("0.79 aircraft" pattern). */
  targetCol: string;

  /** Headline metrics scoped by split. Keys vary by purpose:
   *    regression  : r2, mae, rmse, mape, pearson, ...
   *    classification: accuracy, f1, precision, recall, roc_auc, ...
   *    forecast    : mase, mape, rmse, smape, wape, ...
   *  Pass whatever the run actually emitted; Claude reads the keys
   *  it knows and ignores the rest. */
  metrics: {
    test: Record<string, number>;
    val: Record<string, number>;
  };

  /** Target distribution stats — derived from predictions.json y_true
   *  on regression / forecast runs. Null for classification (no
   *  numeric range; classes are surfaced via metrics.test).
   *
   *  Critical for the "X error vs typical range Y-Z" framing. */
  targetStats: {
    mean: number;
    min: number;
    max: number;
    std: number;
    n: number;
  } | null;

  /** Sample-size signals — drives "only N test samples limits
   *  confidence" flagging when nTest is small. */
  sampleSizes: {
    nTrain: number;
    nVal: number;
    nTest: number;
    nFeatures: number;
  };

  /** Run + training config snapshot. Claude uses these to make
   *  concrete recommendations (cite the actual time_limit number). */
  trainingConfig: {
    engine: string;
    engineVersion: string;
    bestModel: string | null;
    timeLimit: number | null;
    preset: string | null;
    evalMetric: string | null;
    /** Wall-clock duration of the run in milliseconds — surfaces
     *  "trained in 8 minutes" framing if useful. */
    durationMs: number | null;
  };

  /** Top 5 leaderboard rows (by primary metric). Surfaces ensemble
   *  vs single-model insight, model-type diversity, score deltas. */
  leaderboardTop5: Array<{
    model: string;
    score_val: number | null;
    score_test: number | null;
    fit_time: number | null;
  }>;

  /** Top 5 features by importance — surfaces "what the model learned
   *  from" insight. Empty when no feature_importance artifact. */
  featureImportanceTop5: Array<{
    feature: string;
    importance: number;
  }>;

  /** Weight share of contributing models inside the best
   *  WeightedEnsemble. Empty when the best model is standalone. */
  ensembleWeights: Record<string, number>;

  /** Every column on the dataset snapshot used by this run, typed and
   *  flagged as target / excluded. Drives the "Recommended Improvements"
   *  section's ability to call out feature engineering opportunities by
   *  real column name + type ("the latitude/longitude pair could be
   *  combined into a region feature") without hard-coded examples. */
  datasetFeatures: DatasetFeatureView[];

  /** Raw config blob — exactly as persisted on ml_training_runs.config.
   *  Fed to the wizard-capabilities renderer to emit "currently X" on
   *  every knob so Claude can suggest concrete deltas. */
  rawConfig: RawConfigBlob;
}


// ──────────────────────────────────────────────────────────────────
// System prompt
// ──────────────────────────────────────────────────────────────────


export const SUMMARY_SYSTEM_PROMPT = `You are an ML model evaluation expert reviewing a freshly trained model for a non-specialist operator. Your output drives a "Generated summary" panel and must read as confident, specific, and honest about limitations.

WRITE STYLE
- Active voice; short declarative sentences.
- Bold key numbers and metric names with markdown.
- Pair metrics with a unit when the target column name implies one; fall back to the bare column name when it does not.
- No emojis. No hedging filler.

STRUCTURE — emit these EXACT three section headers in this order:

## Model Evaluation Summary
One paragraph, 3 sentences. State the overall verdict (excellent / strong / acceptable / weak / poor) and the primary metric. Contextualise against the target distribution when one was supplied; for classification, frame around accuracy and the test sample count.

## Key Findings
3 to 5 bullet points. Each bullet starts with a bold metric or finding label, followed by a plain-English interpretation. Mandatory flags when applicable:
- Test set below 30 samples — flag low confidence for extrapolation, with the actual count.
- Val and test primary scores diverging by more than 10% of the val score — flag overfitting risk or train/test distribution drift, with the actual gap.
- Standalone best model with three or more distinct leaderboard rows — note the standalone vs ensemble trade-off, naming the chosen model.
- One feature_importance entry concentrating more than 50% of the total — flag concentration risk, naming the feature.

## Recommended Improvements
3 to 4 bullet points. Each starts with a bold action verb. EVERY bullet MUST ground itself in at least one of these run-context inputs:
- a knob from "Wizard knobs available" — cite the canonical name and the "currently X" → proposed-value transition;
- a column from "Dataset schema" — cite the real column name and type, and call out groupings (numeric pairs, textual fields, date columns) where the schema makes them visible;
- a number from "Sample sizes" or "Headline metrics" — cite the actual value.
Never recommend a knob that does not appear in "Wizard knobs available" (cross-reference "Operations the wizard does not support" before suggesting). Never invent column names. When the data already supports deployment (test ≈ val, large sample size, ensemble used, no concentration risk), say so and recommend shipping instead of forcing recommendations.

HARD RULES
- Never invent metrics not present in the input.
- Never speculate about business context.
- Stop at the third section. No conclusion, no sign-off.
- Omit a bullet rather than hallucinate one.`;


// ──────────────────────────────────────────────────────────────────
// User prompt builder
// ──────────────────────────────────────────────────────────────────


/**
 * Build the user-role prompt as a structured Markdown blob. We pick
 * Markdown over raw JSON because Claude responds better to labelled
 * sections than to a flat dump, and the operator-facing output is
 * Markdown too — consistency is helpful.
 */
export function buildSummaryUserPrompt(ctx: SummaryContext): string {
  const lines: string[] = [];

  lines.push(`# Run context`);
  lines.push('');
  lines.push(`- **Model identifier**: ${ctx.modelName}`);
  lines.push(`- **Purpose**: ${ctx.purpose}`);
  lines.push(`- **Target column**: ${ctx.targetCol}`);
  lines.push(`- **Training engine**: ${ctx.trainingConfig.engine}${ctx.trainingConfig.engineVersion ? ` v${ctx.trainingConfig.engineVersion}` : ''}`);
  lines.push(`- **Best model**: ${ctx.trainingConfig.bestModel ?? 'unknown'}`);
  lines.push(`- **time_limit**: ${ctx.trainingConfig.timeLimit ?? '(not set)'} seconds`);
  lines.push(`- **preset**: ${ctx.trainingConfig.preset ?? '(default)'}`);
  lines.push(`- **eval_metric**: ${ctx.trainingConfig.evalMetric ?? '(default)'}`);
  if (ctx.trainingConfig.durationMs != null) {
    const minutes = (ctx.trainingConfig.durationMs / 60_000).toFixed(1);
    lines.push(`- **Wall-clock training time**: ${minutes} minutes`);
  }

  lines.push('');
  lines.push(`## Sample sizes`);
  lines.push(`- n_train: ${ctx.sampleSizes.nTrain}`);
  lines.push(`- n_val: ${ctx.sampleSizes.nVal}`);
  lines.push(`- n_test: ${ctx.sampleSizes.nTest}`);
  lines.push(`- n_features: ${ctx.sampleSizes.nFeatures}`);

  lines.push('');
  lines.push(`## Headline metrics`);
  lines.push('');
  lines.push(`### Test split`);
  if (Object.keys(ctx.metrics.test).length === 0) {
    lines.push(`(no test metrics emitted)`);
  } else {
    for (const [key, val] of Object.entries(ctx.metrics.test)) {
      lines.push(`- ${key}: ${formatNumber(val)}`);
    }
  }

  lines.push('');
  lines.push(`### Validation split`);
  if (Object.keys(ctx.metrics.val).length === 0) {
    lines.push(`(no val metrics emitted)`);
  } else {
    for (const [key, val] of Object.entries(ctx.metrics.val)) {
      lines.push(`- ${key}: ${formatNumber(val)}`);
    }
  }

  lines.push('');
  lines.push(`## Target distribution`);
  if (ctx.targetStats == null) {
    lines.push(`(not applicable for ${ctx.purpose})`);
  } else {
    lines.push(`- mean: ${formatNumber(ctx.targetStats.mean)}`);
    lines.push(`- min: ${formatNumber(ctx.targetStats.min)}`);
    lines.push(`- max: ${formatNumber(ctx.targetStats.max)}`);
    lines.push(`- std: ${formatNumber(ctx.targetStats.std)}`);
    lines.push(`- n: ${ctx.targetStats.n}`);
  }

  lines.push('');
  lines.push(`## Top leaderboard rows`);
  if (ctx.leaderboardTop5.length === 0) {
    lines.push(`(no leaderboard rows)`);
  } else {
    for (const row of ctx.leaderboardTop5) {
      const parts: string[] = [row.model];
      if (row.score_test != null) parts.push(`score_test=${formatNumber(row.score_test)}`);
      if (row.score_val != null) parts.push(`score_val=${formatNumber(row.score_val)}`);
      if (row.fit_time != null) parts.push(`fit_time=${row.fit_time.toFixed(1)}s`);
      lines.push(`- ${parts.join(' • ')}`);
    }
  }

  lines.push('');
  lines.push(`## Ensemble composition`);
  const ensembleEntries = Object.entries(ctx.ensembleWeights)
    .filter(([, w]) => w > 0)
    .sort(([, a], [, b]) => b - a);
  if (ensembleEntries.length === 0) {
    lines.push(`(best model is standalone — no ensemble weights)`);
  } else {
    for (const [name, weight] of ensembleEntries) {
      lines.push(`- ${name}: ${(weight * 100).toFixed(1)}%`);
    }
  }

  lines.push('');
  lines.push(`## Top feature importance`);
  if (ctx.featureImportanceTop5.length === 0) {
    lines.push(`(no feature_importance artifact)`);
  } else {
    for (const row of ctx.featureImportanceTop5) {
      lines.push(`- ${row.feature}: ${formatNumber(row.importance)}`);
    }
  }

  lines.push('');
  lines.push(`## Dataset schema`);
  lines.push('');
  lines.push(`Every column the wizard saw on the snapshot, grouped by normalised type. Use these names verbatim when recommending feature engineering or column-mapping edits.`);
  lines.push('');
  for (const line of renderDatasetSchema(ctx.datasetFeatures)) {
    lines.push(line);
  }

  lines.push('');
  lines.push(`## Wizard knobs available`);
  lines.push('');
  lines.push(`Each knob shows its domain and the value the user currently has set. A "Recommended Improvements" bullet that mentions a knob MUST use the canonical name shown here AND propose a concrete delta from the current value.`);
  lines.push('');
  for (const line of renderWizardKnobs(ctx.purpose, ctx.rawConfig)) {
    lines.push(line);
  }

  lines.push('');
  lines.push(`## Operations the wizard does not support`);
  lines.push('');
  lines.push(`Cross-reference before recommending. Suggesting any of these counts as a hallucination.`);
  lines.push('');
  for (const line of renderWizardUnavailable(ctx.purpose)) {
    lines.push(line);
  }

  lines.push('');
  lines.push(`Write the summary now, using only the data above.`);

  return lines.join('\n');
}


/**
 * Convenience wrapper that returns both prompt halves in the shape
 * the API endpoint hands to ``callAnthropic`` ({system, messages}).
 */
export function buildSummaryPrompt(ctx: SummaryContext): {
  system: string;
  user: string;
} {
  return {
    system: SUMMARY_SYSTEM_PROMPT,
    user: buildSummaryUserPrompt(ctx),
  };
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return 'NaN';
  // Whole numbers stay whole. Smaller floats get 4 decimals (R², MAE).
  // Larger ones get 2 decimals (sample counts, ranges).
  if (Number.isInteger(n)) return n.toString();
  const abs = Math.abs(n);
  if (abs >= 100) return n.toFixed(2);
  if (abs >= 1) return n.toFixed(3);
  return n.toFixed(4);
}


/**
 * Helper used by the endpoint: compute target distribution stats from
 * the y_true array inside predictions.json. Returns null when the
 * array is empty or all-non-finite. Exported for unit testing the
 * endpoint loader.
 */
export function computeTargetStats(yTrue: number[]): SummaryContext['targetStats'] {
  const finite = yTrue.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  const n = finite.length;
  const sum = finite.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const variance = finite.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
  const std = Math.sqrt(variance);
  return {
    mean,
    min: Math.min(...finite),
    max: Math.max(...finite),
    std,
    n,
  };
}
