// app/api/ml/models/[name]/route.ts
//
// Model detail + partial update.
//
// GET   /api/ml/models/:name?versionsLimit=20
//   → { model, versions: ModelVersion[], aliases: ModelAlias[] }
// PATCH /api/ml/models/:name
//   body: { description?: string | null }
//   → 200 { model }
//
// Today PATCH only supports `description` (markdown body shown in the
// detail sidebar). Name rename is intentionally not exposed — would
// break callers that reference the model by name.

import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  listAliases,
  listVersions,
  registryErrorResponse,
  updateModel,
} from '@/lib/ml/registry';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    if (!nameOrId) return NextResponse.json({ error: 'name_required' }, { status: 400 });

    const limitParam = request.nextUrl.searchParams.get('versionsLimit');
    const versionsLimit = limitParam
      ? Math.min(Math.max(Number(limitParam), 1), 500)
      : 20;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const [versions, aliases, latestRunInputs] = await Promise.all([
        listVersions(supabaseRLS, { modelId: model.id, limit: versionsLimit }),
        listAliases(supabaseRLS, { modelId: model.id }),
        getLatestRunInputs(supabaseRLS, model.id),
      ]);
      // `latestRunInputs` — the model's effective INPUT schema derived from
      // the latest SUCCEEDED training run's dataset snapshot (columns minus
      // target). Lets the Pipelines model node map upstream columns to a
      // trained model even before a version is published (3B).
      return NextResponse.json({ model, versions, aliases, latestRunInputs });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}


// ─────────────────────────────────────────────────────────────────
// Effective input schema from the latest succeeded run (3B)
// ─────────────────────────────────────────────────────────────────

function readTargetCol(config: unknown): string | null {
  const c = config as Record<string, any> | null;
  const t = c?.tabularColumnMapping?.target_col ?? c?.forecastColumnMapping?.target_col;
  return typeof t === 'string' ? t : null;
}

async function getLatestRunInputs(
  db: SupabaseClient,
  modelId: string,
): Promise<Array<{ name: string; type: string }>> {
  const { data: run } = await db
    .from('ml_training_runs')
    .select('config, dataset_snapshot_id')
    .eq('model_id', modelId)
    .eq('status', 'succeeded')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<{ config: unknown; dataset_snapshot_id: string | null }>();
  if (!run?.dataset_snapshot_id) return [];

  const { data: snapshot } = await db
    .from('ml_dataset_snapshots')
    .select('columns')
    .eq('id', run.dataset_snapshot_id)
    .maybeSingle<{ columns: Array<{ name: string; type: string }> | null }>();

  const rawCols = snapshot?.columns;
  const cols = Array.isArray(rawCols) ? rawCols : [];
  const targetCol = readTargetCol(run.config);
  return cols
    .filter((c) => c && typeof c.name === 'string' && c.name !== targetCol)
    .map((c) => ({ name: c.name, type: typeof c.type === 'string' ? c.type : 'unknown' }));
}


export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    // description: string | null. Anything else rejects up front so a
    // malformed payload doesn't reach the DB.
    const rawDesc = body?.description;
    if (rawDesc !== undefined && rawDesc !== null && typeof rawDesc !== 'string') {
      return NextResponse.json(
        { error: 'invalid_description', message: 'description must be a string or null' },
        { status: 400 },
      );
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const updated = await updateModel(supabaseRLS, {
        modelId: model.id,
        description: rawDesc === undefined ? undefined : (rawDesc as string | null),
      });
      return NextResponse.json({ model: updated });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
