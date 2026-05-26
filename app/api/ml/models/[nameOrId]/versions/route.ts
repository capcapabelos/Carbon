// app/api/ml/models/[nameOrId]/versions/route.ts
//
// GET /api/ml/models/:nameOrId/versions?stage=staging&limit=50
//   → { versions: ModelVersion[] }
//
// The legacy POST (registerVersionFromRun) and the external-source
// counterpart at /versions/external were retired together with the
// artifact-from-training-run paradigm. New versions are created
// exclusively via the notebook-publish flow at
// POST /api/sdk/v1/ml/models/:nameOrId/versions (multipart upload).

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  MODEL_STAGES,
  getModelByName,
  listVersions,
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
      // requireAdapterClass=true filters out residue rows from the
      // retired artifact-from-training-run paradigm. Rows without an
      // adapter class can't be executed by the new serving stack
      // anyway, so showing them in the UI is just noise.
      const versions = await listVersions(supabaseRLS, {
        modelId: model.id,
        stage,
        limit,
        requireAdapterClass: true,
      });
      return NextResponse.json({ versions });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
