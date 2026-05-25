// app/api/ml/models/[nameOrId]/deploy/[alias]/disable/route.ts
//
// POST /api/ml/models/<name>/deploy/<alias>/disable → 200 { deployment }
//
// Flip the deployment to 'disabled'. The alias row stays in place (vs
// the legacy DELETE-then-PUT pattern) so the audit trail and resources
// declaration survive an enable. /predict gates 'disabled' as 503.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  disableDeployment,
  getModelByName,
  registryErrorResponse,
} from '@/lib/ml/registry';


export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    const db = dbForAuth(ctx);

    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      const deployment = await disableDeployment(db, {
        workspaceId: ctx.workspaceId,
        modelId: model.id,
        alias,
        actor: ctx.userId,
      });
      return NextResponse.json({ deployment });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
