// app/api/ml/models/[name]/versions/route.ts
//
// Versions of a registered model — list + register from run.
//
// GET  /api/ml/models/:name/versions?stage=staging&limit=50
//   → { versions: ModelVersion[] }
// POST /api/ml/models/:name/versions
//   body: { runId, description? }
//   → 201 { version }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  MODEL_STAGES,
  getModelByName,
  listVersions,
  registerVersionFromRun,
  registryErrorResponse,
  type ModelStage,
} from '@/lib/ml/registry';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    const stageParam = request.nextUrl.searchParams.get('stage');
    const stage = stageParam && (MODEL_STAGES as readonly string[]).includes(stageParam)
      ? (stageParam as ModelStage)
      : undefined;
    const limitParam = request.nextUrl.searchParams.get('limit');
    const limit = limitParam ? Math.min(Math.max(Number(limitParam), 1), 500) : undefined;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const versions = await listVersions(supabaseRLS, {
        modelId: model.id,
        stage,
        limit,
      });
      return NextResponse.json({ versions });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}

export async function POST(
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

    const runId = typeof body?.runId === 'string' ? body.runId : '';
    if (!runId) return NextResponse.json({ error: 'runId_required' }, { status: 400 });
    const description = typeof body?.description === 'string' ? body.description : undefined;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const version = await registerVersionFromRun(
        { db: supabaseRLS },
        {
          modelId: model.id,
          workspaceId: ctx.workspaceId,
          runId,
          description,
          createdBy: ctx.userId,
        },
      );
      return NextResponse.json({ version }, { status: 201 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
