// app/api/ml/models/[name]/versions/[version]/route.ts
//
// Single model version + its transition history.
//
// GET /api/ml/models/:name/versions/:version
//   → { version, transitions }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  getVersionByNumber,
  listTransitions,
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
      const transitions = await listTransitions(supabaseRLS, { versionId: v.id });
      return NextResponse.json({ version: v, transitions });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
