// app/api/ml/models/route.ts
//
// Registered models — list + create.
//
// GET  /api/ml/models?limit=100
//   → { models: RegisteredModel[] }
// POST /api/ml/models
//   body: { name, description? }
//   → 201 { model }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  createModel,
  listModelsWithDetails,
  registryErrorResponse,
} from '@/lib/ml/registry';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const limitParam = request.nextUrl.searchParams.get('limit');
    const limit = limitParam ? Math.min(Math.max(Number(limitParam), 1), 500) : undefined;

    // Optional origin filter. The notebook ML panel passes
    // ?createdFrom=notebook to show only models added through its own
    // "Add" menu; Studio omits it and lists every workspace model.
    const createdFromParam = request.nextUrl.searchParams.get('createdFrom');
    const createdFrom =
      createdFromParam === 'notebook' || createdFromParam === 'studio'
        ? createdFromParam
        : undefined;

    try {
      const rows = await listModelsWithDetails(supabaseRLS, {
        workspaceId: ctx.workspaceId,
        limit,
        createdFrom,
      });
      const models = rows.map((r) => ({
        id: r.id,
        name: r.name,
        displayName: null,
        description: r.description,
        frameworkHint: r.frameworkHint,
        isArchived: false,
        aliases: r.aliases,
        latestVersion: r.latestVersion,
      }));
      return NextResponse.json({ models });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) return NextResponse.json({ error: 'name_required' }, { status: 400 });
    const description = typeof body?.description === 'string' ? body.description : undefined;

    try {
      const model = await createModel(supabaseRLS, {
        workspaceId: ctx.workspaceId,
        name,
        description,
        createdBy: ctx.userId,
        // This route IS the notebook panel's create/import entry point
        // (Studio uses /api/projects; the SDK uses /api/sdk/...). Mark
        // the origin so the panel can filter to its own models.
        createdFrom: 'notebook',
      });
      return NextResponse.json({ model }, { status: 201 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
