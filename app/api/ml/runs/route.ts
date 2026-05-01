// app/api/ml/runs/route.ts
//
// ML training runs — submission + listing.
//
// POST /api/ml/runs
//   Body: { name, description?, datasetId, config: TrainingRunConfig, idempotencyKey? }
//   → 202 Accepted with { run, reused }
//   Reused=true means an earlier submission with the same idempotencyKey
//   (or the auto-derived dataset+config hash) already exists.
//
// GET /api/ml/runs?limit=50&status=running
//   → { runs: TrainingRun[] }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { createTrainingRun } from '@/lib/ml/runs/create';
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

    const validated = validateConfig(body?.config);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });

    try {
      const result = await createTrainingRun(supabaseRLS, {
        workspaceId,
        userId,
        name,
        description: typeof body?.description === 'string' ? body.description : undefined,
        datasetId,
        config: validated.config,
        idempotencyKey: typeof body?.idempotencyKey === 'string' ? body.idempotencyKey : undefined,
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

    let q = supabaseRLS
      .from('ml_training_runs')
      .select('id, name, description, status, config, dataset_snapshot_id, started_at, finished_at, duration_ms, error, created_at, updated_at')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (status) q = q.eq('status', status);

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: 'list_failed', message: error.message }, { status: 500 });

    return NextResponse.json({ runs: data ?? [] });
  });
}
