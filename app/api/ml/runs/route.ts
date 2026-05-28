// app/api/ml/runs/route.ts
//
// ML training runs — submission + listing.
//
// POST /api/ml/runs
//   v1 body (legacy):
//     { name, description?, datasetId,
//       config: TrainingRunConfig,  // { algorithm, ml_task, ... }
//       idempotencyKey? }
//   v2 body (Node Trainer — wizard):
//     { name, description?, datasetId, config_version: 2,
//       config: TrainV2Config,      // { purpose, mappings, configs, resourceConfig }
//       idempotencyKey? }
//
//   The handler branches on `body.config_version`:
//     - missing or `1` → createTrainingRun  (legacy 12-algorithm path)
//     - `2`            → createTrainingRunV2 (Node Trainer / AutoGluon)
//
//   → 202 Accepted with { run, reused, snapshotReused }
//   Reused=true means an earlier submission with the same
//   idempotencyKey (or auto-derived dataset+config hash) already
//   exists.
//
//   → 409 WORKSPACE_TRAINING_BUSY when the workspace already has an
//   active run (Phase 0 partial-UNIQUE-index concurrency cap = 1).
//
// GET /api/ml/runs?limit=50&status=running
//   → { runs: TrainingRun[] }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { createTrainingRun } from '@/lib/ml/runs/create';
import {
  createTrainingRunV2,
  CreateRunV2ValidationError,
  WorkspaceTrainingBusyError,
} from '@/lib/ml/runs/create-v2';
import type { TrainingRunConfig, RunStatus } from '@/lib/ml/types';

const VALID_STATUSES: RunStatus[] = ['pending', 'running', 'succeeded', 'failed', 'cancelled'];
const VALID_TASKS = ['classification', 'regression', 'forecasting', 'clustering', 'anomaly-detection'];

function validateConfig(raw: any): { ok: true; config: TrainingRunConfig } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'config must be an object' };
  if (typeof raw.algorithm !== 'string' || !raw.algorithm) return { ok: false, error: 'config.algorithm is required' };
  if (typeof raw.ml_task !== 'string' || !VALID_TASKS.includes(raw.ml_task)) {
    return { ok: false, error: `config.ml_task must be one of ${VALID_TASKS.join(', ')}` };
  }
  return {
    ok: true,
    config: {
      algorithm: raw.algorithm,
      ml_task: raw.ml_task,
      target_column: raw.target_column,
      feature_columns: Array.isArray(raw.feature_columns) ? raw.feature_columns : undefined,
      hyperparams: raw.hyperparams && typeof raw.hyperparams === 'object' ? raw.hyperparams : undefined,
      time_column: raw.time_column,
      forecast_horizon: typeof raw.forecast_horizon === 'number' ? raw.forecast_horizon : undefined,
      forecast_frequency: raw.forecast_frequency,
    },
  };
}

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name_required' }, { status: 400 });

    const datasetId = typeof body?.datasetId === 'string' ? body.datasetId : '';
    if (!datasetId) return NextResponse.json({ error: 'datasetId_required' }, { status: 400 });

    const configVersion = Number(body?.config_version ?? 1);
    const description = typeof body?.description === 'string' ? body.description : undefined;
    const idempotencyKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined;

    // ── v2 — Node Trainer (purpose-shaped wizard payload) ──────
    if (configVersion === 2) {
      try {
        const modelId = typeof body?.modelId === 'string' && body.modelId.length > 0
          ? body.modelId
          : null;
        const configurationId = typeof body?.configurationId === 'string' && body.configurationId.length > 0
          ? body.configurationId
          : null;
        const result = await createTrainingRunV2(supabaseRLS, {
          workspaceId, userId, name, description, datasetId,
          config: body?.config,
          idempotencyKey,
          modelId,
          configurationId,
        });
        return NextResponse.json(result, { status: result.reused ? 200 : 202 });
      } catch (err: any) {
        if (err instanceof WorkspaceTrainingBusyError) {
          return NextResponse.json(
            { error: err.code, message: err.message },
            { status: 409 },
          );
        }
        if (err instanceof CreateRunV2ValidationError) {
          return NextResponse.json(
            { error: 'invalid_config', message: err.message, issues: err.issues },
            { status: 400 },
          );
        }
        const message = err?.message ?? 'unknown';
        if (message === 'dataset_not_found') return NextResponse.json({ error: message }, { status: 404 });
        if (message === 'dataset_schema_empty') return NextResponse.json({ error: message }, { status: 400 });
        console.error('[ml/runs v2] POST error:', message);
        return NextResponse.json({ error: 'submission_failed', message }, { status: 500 });
      }
    }

    // ── v1 — legacy 12-algorithm contract (unchanged) ──────────
    const validated = validateConfig(body?.config);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

    try {
      const result = await createTrainingRun(supabaseRLS, {
        workspaceId, userId, name, description, datasetId,
        config: validated.config,
        idempotencyKey,
      });

      return NextResponse.json(result, { status: result.reused ? 200 : 202 });
    } catch (err: any) {
      const message = err?.message ?? 'unknown';
      if (message === 'dataset_not_found') return NextResponse.json({ error: message }, { status: 404 });
      if (message === 'dataset_schema_empty') return NextResponse.json({ error: message }, { status: 400 });
      console.error('[ml/runs] POST error:', message);
      return NextResponse.json({ error: 'submission_failed', message }, { status: 500 });
    }
  });
}

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const sp = request.nextUrl.searchParams;
    const limit = Math.min(Math.max(Number(sp.get('limit') ?? 50), 1), 200);
    const statusParam = sp.get('status');
    const status = statusParam && (VALID_STATUSES as string[]).includes(statusParam) ? statusParam : null;
    // Phase 7.4 — workspace-global by default; if model_id is passed,
    // filter to runs spawned from that specific model. Empty string
    // is treated as "no filter" so callers don't have to branch.
    const modelIdParam = sp.get('model_id');
    const modelId = modelIdParam && modelIdParam.length > 0 ? modelIdParam : null;

    let q = supabaseRLS
      .from('ml_training_runs')
      .select('id, name, description, status, config, purpose, config_version, configuration_id, dataset_snapshot_id, model_id, bullmq_job_id, started_at, finished_at, duration_ms, error, created_at, updated_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (status) q = q.eq('status', status);
    if (modelId) q = q.eq('model_id', modelId);

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: 'list_failed', message: error.message }, { status: 500 });

    return NextResponse.json({ runs: data ?? [] });
  });
}
