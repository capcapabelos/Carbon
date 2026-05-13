// app/api/ml/models/[name]/aliases/route.ts
//
// List all aliases for a model.
//
// GET /api/ml/models/:name/aliases
//   → { aliases: ModelAlias[] }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  listAliases,
  registryErrorResponse,
} from '@/lib/ml/registry';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const aliases = await listAliases(supabaseRLS, { modelId: model.id });
      return NextResponse.json({ aliases });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
