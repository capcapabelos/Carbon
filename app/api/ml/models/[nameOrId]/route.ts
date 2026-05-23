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
      const [versions, aliases] = await Promise.all([
        listVersions(supabaseRLS, { modelId: model.id, limit: versionsLimit }),
        listAliases(supabaseRLS, { modelId: model.id }),
      ]);
      return NextResponse.json({ model, versions, aliases });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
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
