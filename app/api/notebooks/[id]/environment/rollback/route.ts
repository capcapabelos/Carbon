// app/api/notebooks/[id]/environment/rollback/route.ts
//
// POST /api/notebooks/:id/environment/rollback
//   body: { versionId: string }
//   → 200 { environment, dispatch }
//   → 404 if the versionId doesn't exist or belongs to a different
//     workspace
//   → 409 if a build is already in flight (rolling back into a
//     mid-build would race the env-builder against itself)
//
// Phase 6 — restores a historical (manifest, lock) pair to the
// active row + dispatches an `install_from_lock` build so the env
// on disk is reproduced byte-identical (skip-solve). This is the
// "I broke my env yesterday, take me back to last week's build"
// flow the user expects from a Foundry-clean lock lifecycle.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import {
  applyVersionToCurrent,
  getEnvironmentVersionById,
} from '@/lib/notebooks/environments/queries';
import {
  dispatchBuildToEnvBuilder,
  isEnvBuilderConfigured,
} from '@/lib/notebooks/environments/dispatcher';
import { checkBuildQuotas } from '@/lib/notebooks/environments/quotas';

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: { versionId?: unknown };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    const versionId =
      typeof body.versionId === 'string' ? body.versionId.trim() : '';
    if (!versionId) {
      return NextResponse.json(
        { error: 'version_id_required' },
        { status: 400 },
      );
    }

    try {
      const notebook = await getNotebookById(supabaseRLS, id);

      // Look up the version, scoped to this caller's workspace —
      // the queries layer rejects cross-workspace lookups even
      // when the versionId would otherwise resolve.
      const version = await getEnvironmentVersionById({
        versionId,
        workspaceId: notebook.workspaceId,
      });
      if (!version || version.notebookId !== notebook.id) {
        return NextResponse.json(
          { error: 'version_not_found' },
          { status: 404 },
        );
      }

      // Phase 7.4 — quota gate. Rollback consumes the same workspace
      // budget as a fresh build (it triggers an install_from_lock
      // dispatch), so the same checks apply.
      const quota = await checkBuildQuotas({ workspaceId: notebook.workspaceId });
      if (!quota.ok && quota.violation) {
        return NextResponse.json(
          {
            error: 'quota_exceeded',
            quota: quota.violation,
            quotas: quota.resolved,
          },
          { status: 429 },
        );
      }

      const result = await applyVersionToCurrent({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        manifestYaml: version.manifestYaml,
        lockYaml: version.lockYaml,
        triggeredBy: ctx.userId ?? null,
      });
      if (!result) {
        return NextResponse.json(
          { error: 'apply_version_failed' },
          { status: 500 },
        );
      }
      if (result.alreadyInFlight) {
        return NextResponse.json(
          {
            error: 'build_already_in_flight',
            environment: result.env,
          },
          { status: 409 },
        );
      }

      // Dispatch with mode='install_from_lock' so the env-builder
      // skips the solver and installs the historical lock byte-for-
      // byte. That's the ENTIRE point of rollback: reproducibility
      // beats freshness. If the env-builder service is unconfigured
      // (rare; only on dev clones) the row sits queued and the user
      // sees the dispatch reason in the response.
      let dispatchSummary: {
        attempted: boolean;
        ok: boolean;
        reason?: string;
        detail?: string;
        jobId?: string;
        queueDepth?: number;
      } = { attempted: false, ok: false };

      if (isEnvBuilderConfigured()) {
        const dispatch = await dispatchBuildToEnvBuilder({
          notebookId: notebook.id,
          workspaceId: notebook.workspaceId,
          manifestYaml: version.manifestYaml,
          lockYaml: version.lockYaml,
          mode: 'install_from_lock',
          triggeredBy: ctx.userId ?? null,
        });
        if (dispatch.ok) {
          dispatchSummary = {
            attempted: true,
            ok: true,
            jobId: dispatch.jobId,
            queueDepth: dispatch.queueDepth,
          };
        } else {
          console.error(
            '[environment/rollback] dispatch failed for',
            notebook.id,
            ':',
            dispatch.reason,
            dispatch.detail,
          );
          dispatchSummary = {
            attempted: true,
            ok: false,
            reason: dispatch.reason,
            detail: dispatch.detail,
          };
        }
      } else {
        dispatchSummary = {
          attempted: false,
          ok: false,
          reason: 'env_builder_not_configured',
          detail:
            'env-builder service is not configured (ENV_BUILDER_URL / ENV_BUILDER_SHARED_SECRET missing). Rollback queued but no worker will pick it up until the service is reachable.',
        };
      }

      return NextResponse.json(
        { environment: result.env, dispatch: dispatchSummary },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
