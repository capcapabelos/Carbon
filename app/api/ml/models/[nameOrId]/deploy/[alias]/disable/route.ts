// app/api/ml/models/[nameOrId]/deploy/[alias]/disable/route.ts
//
// POST /api/ml/models/<name>/deploy/<alias>/disable → 200 { deployment }
//
// Flip the deployment to 'disabled'. The alias row stays in place (vs
// the legacy DELETE-then-PUT pattern) so the audit trail and resources
// declaration survive an enable. /predict gates 'disabled' as 503.
//
// H1 close-the-loop: after the DB transition, call the runner's
// /undeploy so the cache pin is released — without this the slot
// stays consumed against ``model_cache_max_pinned`` until the next
// runner restart. The runner call is best-effort (fail-open): if
// it errors, the DB state is still correct and the next runner
// restart will reconcile (warmup only re-pins ready/degraded aliases).

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  disableDeployment,
  getModelByName,
  getVersionById,
  registryErrorResponse,
} from '@/lib/ml/registry';
import { unpinViaPython } from '@/lib/ml/runner/python/deploy';


export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    const db = dbForAuth(ctx);

    let deployment;
    let modelId: string;
    let versionNum: number | null = null;
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      modelId = model.id;
      deployment = await disableDeployment(db, {
        workspaceId: ctx.workspaceId,
        modelId: model.id,
        alias,
        actor: ctx.userId,
      });
      // Resolve the version number so we can address the cache pin.
      // External-source deployments don't have a runner-side pin, so
      // we skip the call below for them.
      const version = await getVersionById(db, deployment.versionId);
      if (version.sourceType !== 'external') {
        versionNum = version.version;
      }
    } catch (err) {
      return registryErrorResponse(err);
    }

    // ── Fire-and-log unpin on the runner ──
    if (versionNum !== null) {
      const runnerUrl = process.env.ML_RUNNER_URL;
      const runnerToken = process.env.ML_RUNNER_TOKEN;
      if (runnerUrl && runnerToken) {
        try {
          await unpinViaPython(
            { workspaceId: ctx.workspaceId, modelId, version: versionNum },
            { runnerUrl, token: runnerToken },
          );
        } catch (err) {
          // Fail-open: the DB is authoritative. The pin will be
          // reclaimed on the next runner restart since the warmup
          // sweep filters by deployment_state and a 'disabled' alias
          // is no longer eligible to re-pin.
          console.warn('[disable] unpin failed (continuing)', {
            modelId,
            version: versionNum,
            err: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    return NextResponse.json({ deployment });
  });
}
