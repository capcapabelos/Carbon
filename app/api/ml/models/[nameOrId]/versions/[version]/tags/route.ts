// app/api/ml/models/[nameOrId]/versions/[version]/tags/route.ts
//
// GET /api/ml/models/:name/versions/:version/tags
//   → { tags: ModelVersionTag[] }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  getVersionByNumber,
  listVersionTags,
  registryErrorResponse,
} from '@/lib/ml/registry';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; version: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, version } = await params;
    const versionNum = Number(version);
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      return NextResponse.json(
        { error: 'invalid_version', message: 'version must be a positive integer' },
        { status: 400 },
      );
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const v = await getVersionByNumber(supabaseRLS, model.id, versionNum);
      const tags = await listVersionTags(supabaseRLS, v.id);
      return NextResponse.json({ tags });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
