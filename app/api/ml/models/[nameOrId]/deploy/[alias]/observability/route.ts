// app/api/ml/models/[nameOrId]/deploy/[alias]/observability/route.ts
//
// GET /api/ml/models/<name>/deploy/<alias>/observability
//   → 200 { runtime, persisted }
//
// Composes:
//   - `persisted`: durable last_health_* columns from ml_model_aliases
//     (set by /deploy probe and /enable probe via ml_record_deployment_health).
//   - `runtime`:   runner-side snapshot (cache residency + last
//     health-loop probe). Optional — when the runner is unreachable or
//     returns 503, this field is null + a `runtime_error` is surfaced
//     instead so the UI can still render persisted state.
//
// Read-only. Used by LiveDeploymentPanel to drive the "Last health" /
// "Cache" / "Latency" rows. Refresh cadence is on the client (React
// Query 30s).

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  getVersionById,
  registryErrorResponse,
  resolveAlias,
} from '@/lib/ml/registry';
import { observabilityViaPython } from '@/lib/ml/runner/python/observability';


export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    const db = dbForAuth(ctx);

    // ── 1. Resolve persisted state (DB) ────────────────────────
    let aliasRow;
    let version;
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      aliasRow = await resolveAlias(db, { modelId: model.id, alias });
      version = await getVersionById(db, aliasRow.versionId);
    } catch (err) {
      return registryErrorResponse(err);
    }

    const persisted = {
      deployment_state: aliasRow.deploymentState,
      last_health_at: aliasRow.lastHealthAt,
      last_health_status: aliasRow.lastHealthStatus,
      last_health_error: aliasRow.lastHealthError,
      version_number: version.version,
      version_id: version.id,
    };

    // ── 2. External-source has no runtime cache ────────────────
    if (version.sourceType === 'external') {
      return NextResponse.json({
        persisted,
        runtime: null,
        runtime_error: 'external_source',
      });
    }

    // ── 3. Best-effort runtime snapshot from the runner ────────
    const runnerUrl = process.env.ML_RUNNER_URL;
    const runnerToken = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl || !runnerToken) {
      return NextResponse.json({
        persisted,
        runtime: null,
        runtime_error: 'runner_not_configured',
      });
    }

    try {
      const runtime = await observabilityViaPython(
        {
          workspaceId: ctx.workspaceId,
          modelId: version.modelId,
          version: version.version,
        },
        { runnerUrl, token: runnerToken },
      );
      return NextResponse.json({ persisted, runtime, runtime_error: null });
    } catch (err) {
      // Fail-open: persisted state is always returned. The UI can
      // show "runtime: unreachable" without breaking the panel.
      const message = err instanceof Error ? err.message : 'unknown';
      return NextResponse.json({
        persisted,
        runtime: null,
        runtime_error: message,
      });
    }
  });
}
