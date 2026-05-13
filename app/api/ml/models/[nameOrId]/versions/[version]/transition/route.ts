// app/api/ml/models/[name]/versions/[version]/transition/route.ts
//
// Stage transition for a version. The service-layer RBAC matrix decides
// whether the caller's role is allowed; this route just forwards `role`
// from the workspace context.
//
// POST /api/ml/models/:name/versions/:version/transition
//   body: { toStage: ModelStage, comment? }
//   → 200 { fromStage, toStage, transition }

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  MODEL_STAGES,
  getModelByName,
  getVersionByNumber,
  registryErrorResponse,
  transitionStage,
  type ModelStage,
} from '@/lib/ml/registry';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; version: string }> },
) {
  return withRLSContext(async () => {
    // Caller needs at least 'view' to read; the service throws
    // INSUFFICIENT_ROLE (→ 403) if the role can't perform the actual
    // transition. This avoids double-enforcing the matrix here.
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

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const toStage = body?.toStage;
    if (typeof toStage !== 'string' || !(MODEL_STAGES as readonly string[]).includes(toStage)) {
      return NextResponse.json(
        {
          error: 'invalid_to_stage',
          message: `toStage must be one of ${MODEL_STAGES.join(', ')}`,
        },
        { status: 400 },
      );
    }
    const comment = typeof body?.comment === 'string' ? body.comment : undefined;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const versionRow = await getVersionByNumber(supabaseRLS, model.id, versionNum);

      const result = await transitionStage(supabaseRLS, {
        versionId: versionRow.id,
        toStage: toStage as ModelStage,
        role: ctx.role,
        comment,
        performedBy: ctx.userId,
      });
      return NextResponse.json(result);
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
