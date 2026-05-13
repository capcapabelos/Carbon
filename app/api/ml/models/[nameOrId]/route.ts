// app/api/ml/models/[name]/route.ts
//
// Model detail — single namespace row plus a useful payload for the UI:
// the latest N versions and all aliases.
//
// GET /api/ml/models/:name?versionsLimit=20
//   → { model, versions: ModelVersion[], aliases: ModelAlias[] }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  listAliases,
  listVersions,
  registryErrorResponse,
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
