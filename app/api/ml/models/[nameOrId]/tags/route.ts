// app/api/ml/models/[nameOrId]/tags/route.ts
//
// GET /api/ml/models/:name/tags
//   → { tags: RegisteredModelTag[] }
//
// Upsert + delete live under /tags/[key] for clean REST semantics
// (PUT to write, DELETE to remove). Bulk write is intentionally not
// exposed yet — keep the surface tight.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  listModelTags,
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
      const tags = await listModelTags(supabaseRLS, model.id);
      return NextResponse.json({ tags });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
