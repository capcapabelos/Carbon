// app/api/ml/models/[nameOrId]/deploy/[alias]/health/route.ts
//
// GET /api/ml/models/<name>/deploy/<alias>/health → 200 { deployment }
//
// Read-only view of the current deployment state. Useful for:
//   · SDK DeploymentClient.is_ready() / wait_for_readiness() polling
//   · UI badges (ready/starting/degraded/disabled/failed) in
//     LiveDeploymentTab + Studio side-panel
//   · Forensics — operators inspecting why a probe failed
//
// Returns the same ModelAlias shape as the deploy/enable POSTs so
// clients don't need a different parser per call.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  registryErrorResponse,
  resolveAlias,
} from '@/lib/ml/registry';


export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    const db = dbForAuth(ctx);

    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      const deployment = await resolveAlias(db, { modelId: model.id, alias });
      return NextResponse.json({ deployment });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
