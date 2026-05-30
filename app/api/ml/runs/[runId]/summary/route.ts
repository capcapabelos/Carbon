// app/api/ml/runs/[runId]/summary/route.ts
//
// GET  /api/ml/runs/:runId/summary
//   → 200 { markdown, generated_at, model, tokens, cached: true }
//   → 404 summary_not_generated (when no artifact yet)
//   Read-only — never calls Claude. Drives the "View summary" button
//   label by telling the UI whether a persisted summary exists.
//
// POST /api/ml/runs/:runId/summary
//   body: {} | { force?: boolean }
//   → 200 { markdown, generated_at, model, tokens, cached }
//   → 404 run_not_found
//   → 409 run_not_succeeded (status != 'succeeded')
//   → 503 anthropic_not_configured / anthropic_failed
//
// "Summarize with AI" — generates a Foundry-style 3-section
// evaluation summary (Model Evaluation Summary / Key Findings /
// Recommended Improvements) by feeding a structured run context
// to Claude Opus 4.7.
//
// Persistence: results are persisted as a singleton artifact row
// (kind='summary', inline_content=markdown). The unique index in
// 20261109 enforces "one summary per run" so regenerate overwrites
// in place. The in-memory cache stays in front of the DB read for
// hot-path latency.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  AnthropicError,
  callAnthropic,
} from '@/lib/ml/llm/anthropic';
import { normalizeColumnType } from '@/lib/ml/runner/python/column-types';
import {
  SUMMARY_SYSTEM_PROMPT,
  buildSummaryUserPrompt,
  computeTargetStats,
  type SummaryContext,
} from '@/lib/ml/summary/build-prompt';
import type { DatasetFeatureView } from '@/lib/ml/summary/wizard-capabilities';


// ──────────────────────────────────────────────────────────────────
// In-memory cache
// ──────────────────────────────────────────────────────────────────


interface CachedSummary {
  markdown: string;
  generated_at: string;
  model: string;
  tokens: { input: number; output: number };
  expires_at: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const summaryCache = new Map<string, CachedSummary>();

function readCache(runId: string): CachedSummary | null {
  const entry = summaryCache.get(runId);
  if (!entry) return null;
  if (entry.expires_at < Date.now()) {
    summaryCache.delete(runId);
    return null;
  }
  return entry;
}

function writeCache(runId: string, value: Omit<CachedSummary, 'expires_at'>): void {
  summaryCache.set(runId, { ...value, expires_at: Date.now() + CACHE_TTL_MS });
}


// ──────────────────────────────────────────────────────────────────
// Model + token budget — tuned for the summary task specifically.
// 1500 output tokens is comfortably above the 3-section response
// (~250 words) without leaving room for runaway hallucination.
// ──────────────────────────────────────────────────────────────────


const SUMMARY_MODEL = 'claude-opus-4-7';
const MAX_OUTPUT_TOKENS = 1500;
const ANTHROPIC_TIMEOUT_MS = 60_000;


// ──────────────────────────────────────────────────────────────────
// Route
// ──────────────────────────────────────────────────────────────────


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) return NextResponse.json({ error: 'runId_required' }, { status: 400 });

    // ── 0. Cache lookup ──────────────────────────────────────────
    // Force-regenerate is opt-in via {force: true} in the body so
    // operators can refresh after a re-run without restarting the
    // server. Empty body or non-JSON falls through to cache-first.
    let force = false;
    try {
      const body = await request.json();
      force = body?.force === true;
    } catch {
      // ignore — empty body
    }

    if (!force) {
      const cached = readCache(runId);
      if (cached) {
        return NextResponse.json({
          markdown: cached.markdown,
          generated_at: cached.generated_at,
          model: cached.model,
          tokens: cached.tokens,
          cached: true,
        });
      }
      // Cache miss: try the persisted artifact before paying for a
      // Claude call. Sticky storage means a deploy/restart doesn't
      // force regeneration.
      const persisted = await readPersistedSummary(runId);
      if (persisted) {
        writeCache(runId, persisted);
        return NextResponse.json({ ...persisted, cached: true });
      }
    }

    // ── 1. Anthropic key ─────────────────────────────────────────
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        {
          error: 'anthropic_not_configured',
          message: 'ANTHROPIC_API_KEY is not set on this deployment',
        },
        { status: 503 },
      );
    }

    // ── 2. Load run + params + metrics + artifacts ──────────────
    const { data: run, error: runErr } = await supabaseRLS
      .from('ml_training_runs')
      .select('id, name, purpose, status, config, duration_ms, dataset_snapshot_id')
      .eq('id', runId)
      .maybeSingle<{
        id: string;
        name: string;
        purpose: 'regression' | 'classification' | 'forecast' | null;
        status: string;
        config: unknown;
        duration_ms: number | null;
        dataset_snapshot_id: string | null;
      }>();

    if (runErr) {
      return NextResponse.json(
        { error: 'run_lookup_failed', message: runErr.message },
        { status: 500 },
      );
    }
    if (!run) {
      return NextResponse.json({ error: 'run_not_found' }, { status: 404 });
    }
    if (run.status !== 'succeeded') {
      return NextResponse.json(
        {
          error: 'run_not_succeeded',
          message: `Summary is only available for succeeded runs (current status: ${run.status}).`,
        },
        { status: 409 },
      );
    }
    if (!run.purpose) {
      return NextResponse.json(
        {
          error: 'run_purpose_missing',
          message: 'Run has no purpose set — cannot summarise without a task type.',
        },
        { status: 409 },
      );
    }

    const [paramsRes, metricsRes, artifactsRes, snapshotRes] = await Promise.all([
      supabaseRLS
        .from('ml_run_params')
        .select('key, value')
        .eq('run_id', runId),
      supabaseRLS
        .from('ml_run_metrics')
        .select('key, value')
        .eq('run_id', runId),
      supabaseRLS
        .from('ml_run_artifacts')
        .select('uri, artifact_kind')
        .eq('run_id', runId),
      // Dataset snapshot — fuels the "Dataset schema" section the
      // recommendations lean on. Missing snapshot (legacy runs) is
      // tolerated; downstream renderers degrade to "schema unavailable".
      run.dataset_snapshot_id
        ? supabaseRLS
            .from('ml_dataset_snapshots')
            .select('columns')
            .eq('id', run.dataset_snapshot_id)
            .maybeSingle<{ columns: Array<{ name: string; type: string; nullable?: boolean }> | null }>()
        : Promise.resolve({ data: null, error: null }),
    ]);

    const paramsMap = new Map<string, string>();
    for (const row of (paramsRes.data ?? []) as Array<{ key: string; value: string }>) {
      paramsMap.set(row.key, row.value);
    }

    const metricsTest: Record<string, number> = {};
    const metricsVal: Record<string, number> = {};
    for (const row of (metricsRes.data ?? []) as Array<{ key: string; value: number }>) {
      // Keys are tagged with scope prefix ("test.r2", "val.score").
      const dot = row.key.indexOf('.');
      if (dot < 0) continue;
      const scope = row.key.slice(0, dot);
      const metricKey = row.key.slice(dot + 1);
      if (scope === 'test') metricsTest[metricKey] = row.value;
      else if (scope === 'val') metricsVal[metricKey] = row.value;
    }

    // ── 3. Fetch artifact JSONs we need for the prompt ───────────
    type ArtifactRow = { uri: string; artifact_kind: string };
    const artifacts = (artifactsRes.data ?? []) as ArtifactRow[];
    const leaderboardUri = artifacts.find((a) => a.artifact_kind === 'leaderboard')?.uri;
    const featureImportanceUri = artifacts.find((a) => a.artifact_kind === 'feature_importance')?.uri;
    const predictionsUri = artifacts.find((a) => a.artifact_kind === 'predictions')?.uri;

    const [leaderboardJson, featureImportanceJson, predictionsJson] = await Promise.all([
      fetchJsonOrNull(leaderboardUri),
      fetchJsonOrNull(featureImportanceUri),
      fetchJsonOrNull(predictionsUri),
    ]);

    // ── 4. Compute target stats from predictions y_true (regression
    //       + forecast only). Classification carries class probs, not
    //       continuous y_true. ─────────────────────────────────────
    let targetStats: SummaryContext['targetStats'] = null;
    if (run.purpose !== 'classification') {
      let yTrue: number[] = [];
      if (Array.isArray((predictionsJson as { y_true?: unknown })?.y_true)) {
        yTrue = ((predictionsJson as { y_true: unknown[] }).y_true)
          .filter((v): v is number => typeof v === 'number');
      } else if (Array.isArray((predictionsJson as { series?: unknown })?.series)) {
        // Forecast variant — flatten all series' y_true.
        for (const s of (predictionsJson as { series: unknown[] }).series) {
          const ys = (s as { y_true?: unknown[] })?.y_true;
          if (Array.isArray(ys)) {
            for (const v of ys) if (typeof v === 'number') yTrue.push(v);
          }
        }
      }
      targetStats = computeTargetStats(yTrue);
    }

    // ── 5. Build the SummaryContext ───────────────────────────────
    const config = (run.config ?? {}) as Record<string, unknown>;
    const targetCol = pickTargetCol(config, paramsMap);
    const datasetFeatures = buildDatasetFeatures(
      snapshotRes.data?.columns ?? [],
      targetCol,
      collectExcludedColumns(config, run.purpose),
    );
    const summaryContext: SummaryContext = {
      modelName: run.name || run.id.slice(0, 8),
      purpose: run.purpose,
      targetCol,
      metrics: { test: metricsTest, val: metricsVal },
      targetStats,
      sampleSizes: {
        nTrain: parsePositiveInt(paramsMap.get('n_train')),
        nVal: parsePositiveInt(paramsMap.get('n_val')),
        nTest: parsePositiveInt(paramsMap.get('n_test')),
        nFeatures: parsePositiveInt(paramsMap.get('n_features')),
      },
      trainingConfig: {
        engine: paramsMap.get('engine') ?? 'unknown',
        engineVersion: paramsMap.get('engine_version') ?? '',
        bestModel: paramsMap.get('best_model') ?? null,
        timeLimit: pickTimeLimit(config),
        preset: pickPreset(config),
        evalMetric: pickEvalMetric(config),
        durationMs: run.duration_ms,
      },
      leaderboardTop5: extractLeaderboardTop5(leaderboardJson),
      featureImportanceTop5: extractFeatureImportanceTop5(featureImportanceJson),
      ensembleWeights: extractEnsembleWeights(leaderboardJson),
      datasetFeatures,
      rawConfig: config,
    };

    // ── 6. Call Claude ────────────────────────────────────────────
    let result;
    try {
      result = await callAnthropic({
        model: SUMMARY_MODEL,
        system: SUMMARY_SYSTEM_PROMPT,
        messages: [{
          role: 'user',
          content: buildSummaryUserPrompt(summaryContext),
        }],
        maxTokens: MAX_OUTPUT_TOKENS,
        // temperature intentionally omitted — Claude Opus 4.7 (and
        // newer reasoning-class models) reject the field as
        // deprecated. The model picks its own sampling profile.
        apiKey,
        timeoutMs: ANTHROPIC_TIMEOUT_MS,
        cacheSystem: true,
      });
    } catch (err) {
      if (err instanceof AnthropicError) {
        const status =
          err.kind === 'TIMEOUT' ? 504
          : err.kind === 'RATE_LIMITED' ? 429
          : err.kind === 'AUTH_FAILED' ? 503
          : 502;
        return NextResponse.json(
          {
            error: 'anthropic_failed',
            kind: err.kind,
            message: err.message,
          },
          { status },
        );
      }
      const msg = err instanceof Error ? err.message : String(err);
      return NextResponse.json(
        { error: 'anthropic_failed', message: msg },
        { status: 502 },
      );
    }

    const generatedAt = new Date().toISOString();
    const tokens = {
      input: result.usage.promptTokens,
      output: result.usage.completionTokens,
    };

    const summaryPayload = {
      markdown: result.text,
      generated_at: generatedAt,
      model: SUMMARY_MODEL,
      tokens,
    };

    writeCache(runId, summaryPayload);
    // Persist as an artifact row (singleton via partial unique index
    // ml_run_artifacts_one_summary_per_run). On regenerate the ON
    // CONFLICT clause overwrites in place — keeps "one summary per
    // run" intact without a separate DELETE.
    await persistSummaryArtifact(runId, summaryPayload);

    return NextResponse.json({ ...summaryPayload, cached: false });
  });
}


// ──────────────────────────────────────────────────────────────────
// GET — read-only existence check for the "View summary" CTA.
// Drives the button label without ever calling Anthropic.
// ──────────────────────────────────────────────────────────────────


export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) return NextResponse.json({ error: 'runId_required' }, { status: 400 });

    // Cache fast-path so a refresh after generate doesn't hit the DB.
    const cached = readCache(runId);
    if (cached) {
      return NextResponse.json({ ...cached, cached: true });
    }

    const persisted = await readPersistedSummary(runId);
    if (!persisted) {
      return NextResponse.json({ error: 'summary_not_generated' }, { status: 404 });
    }
    writeCache(runId, persisted);
    return NextResponse.json({ ...persisted, cached: true });
  });
}


// ──────────────────────────────────────────────────────────────────
// Persistence helpers
// ──────────────────────────────────────────────────────────────────


type SummaryPayload = Omit<CachedSummary, 'expires_at'>;


/** Read the persisted summary artifact for a run. Returns null when
 *  no summary has been generated yet (the typical state for non-
 *  succeeded runs and freshly succeeded ones the user hasn't opened
 *  the modal on yet). */
async function readPersistedSummary(runId: string): Promise<SummaryPayload | null> {
  const { data, error } = await supabaseRLS
    .from('ml_run_artifacts')
    .select('inline_content, content_type, size_bytes, created_at, name')
    .eq('run_id', runId)
    .eq('artifact_kind', 'summary')
    .maybeSingle<{
      inline_content: string | null;
      content_type: string | null;
      size_bytes: number | null;
      created_at: string;
      name: string;
    }>();
  if (error || !data || !data.inline_content) return null;
  // content_type is text/markdown for summaries — name carries model
  // metadata via the convention "summary.md::<model>::<in>::<out>".
  // Parsing here lets the API return the same shape POST does without
  // a second metadata row.
  const meta = parseSummaryMeta(data.name);
  return {
    markdown: data.inline_content,
    generated_at: data.created_at,
    model: meta.model,
    tokens: meta.tokens,
  };
}


/** Persist (or overwrite) the summary artifact row for this run.
 *
 *  Implementation: DELETE-then-INSERT. We can't use `.upsert({...},
 *  {onConflict: 'run_id'})` because the unique index is partial
 *  (`WHERE artifact_kind = 'summary'`) and PostgREST's onConflict
 *  parameter only accepts plain column names — it can't carry the
 *  WHERE clause needed to match a partial index. The DELETE is
 *  scoped tightly (run_id + artifact_kind) so we never touch any
 *  other artifact rows.
 *
 *  Not transactional. If the INSERT races with itself (two parallel
 *  regenerates), the partial unique index in 20261109 is the
 *  backstop: the loser fails with a constraint violation, the row
 *  stays consistent.
 *
 *  Errors are logged loudly but don't fail the request: the caller
 *  still gets the markdown back. The only loss is sticky state on
 *  the next page load — the in-memory cache in front still covers
 *  the next 30 minutes. */
async function persistSummaryArtifact(
  runId: string,
  payload: SummaryPayload,
): Promise<void> {
  const name = formatSummaryMeta(payload.model, payload.tokens);
  const byteLen = Buffer.byteLength(payload.markdown, 'utf8');

  const { error: deleteError } = await supabaseRLS
    .from('ml_run_artifacts')
    .delete()
    .eq('run_id', runId)
    .eq('artifact_kind', 'summary');
  if (deleteError) {
    console.error('[ml/runs/summary] persist delete failed:', deleteError.message);
    // Continue to INSERT anyway — the unique index is the backstop.
  }

  const { error: insertError } = await supabaseRLS
    .from('ml_run_artifacts')
    .insert({
      run_id: runId,
      name,
      // uri is NOT NULL — use a sentinel pointing at the row itself
      // so callers that don't know the inline convention still see a
      // syntactically valid pointer.
      uri: `inline:summary/${runId}`,
      artifact_kind: 'summary',
      inline_content: payload.markdown,
      content_type: 'text/markdown',
      size_bytes: byteLen,
    });
  if (insertError) {
    console.error('[ml/runs/summary] persist insert failed:', insertError.message);
    console.error(
      '[ml/runs/summary] If the error mentions "inline_content" or "artifact_kind", the 20261109 migration has not been applied yet.',
    );
  }
}


// Encode (model, input_tokens, output_tokens) into the artifact's
// `name` column so reads can hydrate the same shape without a
// dedicated metadata row. The pipe-separated triple is parsed back in
// parseSummaryMeta below.
function formatSummaryMeta(model: string, tokens: { input: number; output: number }): string {
  return `summary.md::${model}::${tokens.input}::${tokens.output}`;
}


function parseSummaryMeta(name: string): { model: string; tokens: { input: number; output: number } } {
  const parts = name.split('::');
  if (parts.length === 4) {
    const inp = Number.parseInt(parts[2], 10);
    const out = Number.parseInt(parts[3], 10);
    return {
      model: parts[1] || SUMMARY_MODEL,
      tokens: {
        input: Number.isFinite(inp) ? inp : 0,
        output: Number.isFinite(out) ? out : 0,
      },
    };
  }
  // Legacy / unparseable name — fall back to defaults so the GET
  // still returns a usable payload.
  return { model: SUMMARY_MODEL, tokens: { input: 0, output: 0 } };
}


// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────


/** Fetch a JSON artifact by URI. Returns null on any failure (network,
 *  non-JSON, missing URI) so the loader can build the context with
 *  whatever artifacts ARE available without throwing. */
async function fetchJsonOrNull(uri: string | undefined): Promise<unknown | null> {
  if (!uri) return null;
  try {
    const res = await fetch(uri);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}


function parsePositiveInt(raw: string | undefined): number {
  if (!raw) return 0;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}


function pickTargetCol(
  config: Record<string, unknown>,
  paramsMap: Map<string, string>,
): string {
  // Trainer v2 stores it under a few possible paths depending on
  // purpose; fall through them in priority order, then fall back to
  // a params-side key, then to a sentinel string. Never throws — we
  // want a best-effort summary even on legacy rows.
  const tabularMapping = config['tabular_column_mapping'];
  if (tabularMapping && typeof tabularMapping === 'object') {
    const t = (tabularMapping as Record<string, unknown>)['target'];
    if (typeof t === 'string' && t) return t;
  }
  const forecastMapping = config['forecast_column_mapping'];
  if (forecastMapping && typeof forecastMapping === 'object') {
    const t = (forecastMapping as Record<string, unknown>)['target'];
    if (typeof t === 'string' && t) return t;
  }
  const fromParams = paramsMap.get('target_col');
  if (fromParams) return fromParams;
  return 'target';
}


function pickTimeLimit(config: Record<string, unknown>): number | null {
  // V2 config: training_config.{regression,classification,forecast}_training_config.time_limit_seconds
  for (const k of [
    'regression_training_config',
    'classification_training_config',
    'forecast_training_config',
  ]) {
    const block = config[k];
    if (block && typeof block === 'object') {
      const v = (block as Record<string, unknown>)['time_limit_seconds'];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
  }
  return null;
}


function pickPreset(config: Record<string, unknown>): string | null {
  for (const k of [
    'regression_training_config',
    'classification_training_config',
    'forecast_training_config',
  ]) {
    const block = config[k];
    if (block && typeof block === 'object') {
      const v = (block as Record<string, unknown>)['preset'];
      if (typeof v === 'string' && v) return v;
    }
  }
  return null;
}


function pickEvalMetric(config: Record<string, unknown>): string | null {
  for (const k of [
    'regression_training_config',
    'classification_training_config',
    'forecast_training_config',
  ]) {
    const block = config[k];
    if (block && typeof block === 'object') {
      const v = (block as Record<string, unknown>)['eval_metric'];
      if (typeof v === 'string' && v) return v;
    }
  }
  return null;
}


function extractLeaderboardTop5(
  raw: unknown,
): SummaryContext['leaderboardTop5'] {
  if (!Array.isArray(raw)) return [];
  const rows = raw.slice(0, 5);
  return rows.map((r) => {
    const row = r as Record<string, unknown>;
    return {
      model: typeof row.model === 'string' ? row.model : 'unknown',
      score_val: typeof row.score_val === 'number' ? row.score_val : null,
      score_test: typeof row.score_test === 'number' ? row.score_test : null,
      fit_time: typeof row.fit_time === 'number' ? row.fit_time : null,
    };
  });
}


function extractFeatureImportanceTop5(
  raw: unknown,
): SummaryContext['featureImportanceTop5'] {
  if (!raw || typeof raw !== 'object') return [];
  const entries: Array<{ feature: string; importance: number }> = [];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v)) entries.push({ feature: k, importance: v });
  }
  entries.sort((a, b) => Math.abs(b.importance) - Math.abs(a.importance));
  return entries.slice(0, 5);
}


/** Normalise every dataset-snapshot column into the typed feature
 *  view the prompt renderer consumes. The `nullable` field defaults
 *  to true when the snapshot row omits it — matches the Zod default
 *  on DatasetColumnSchema (lib/ml/contracts/train-v2.ts). */
function buildDatasetFeatures(
  rawColumns: Array<{ name: string; type: string; nullable?: boolean }>,
  targetCol: string,
  excluded: Set<string>,
): DatasetFeatureView[] {
  return rawColumns.map((c) => ({
    name: c.name,
    type: normalizeColumnType(c.type),
    nullable: c.nullable ?? true,
    isTarget: c.name === targetCol,
    isExcluded: excluded.has(c.name),
  }));
}


/** Walk the run's config blob and pull every column the user
 *  excluded — explicitly via `excluded_from_training` (tabular) and
 *  implicitly via `column_selection_mode='exclude'` + the
 *  corresponding selection list. The set is empty for forecast
 *  because that purpose's mapping doesn't carry an excluded list. */
function collectExcludedColumns(
  config: Record<string, unknown>,
  purpose: 'regression' | 'classification' | 'forecast',
): Set<string> {
  const out = new Set<string>();
  const mappingKey = purpose === 'forecast' ? 'forecastColumnMapping' : 'tabularColumnMapping';
  const mapping = config[mappingKey];
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping)) return out;
  const m = mapping as Record<string, unknown>;
  if (Array.isArray(m.excluded_from_training)) {
    for (const v of m.excluded_from_training) {
      if (typeof v === 'string') out.add(v);
    }
  }
  if (m.column_selection_mode === 'exclude' && Array.isArray(m.column_selection)) {
    for (const v of m.column_selection) {
      if (typeof v === 'string') out.add(v);
    }
  }
  return out;
}


function extractEnsembleWeights(raw: unknown): Record<string, number> {
  if (!Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const r of raw) {
    const row = r as Record<string, unknown>;
    if (
      typeof row.model === 'string'
      && typeof row.ensemble_weight === 'number'
      && row.ensemble_weight > 0
    ) {
      out[row.model] = row.ensemble_weight;
    }
  }
  return out;
}
