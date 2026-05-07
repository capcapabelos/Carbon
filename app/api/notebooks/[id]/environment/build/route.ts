// app/api/notebooks/[id]/environment/build/route.ts
//
// POST /api/notebooks/:id/environment/build
//   body: {} (empty)
//   → 200 { environment: NotebookEnvironment, dispatch: DispatchSummary }
//   → 409 when a build is already in flight for this notebook
//
// Two-step contract:
//   1. enqueueBuild flips the DB row to status='queued' (or rejects
//      with 409 if already in flight).
//   2. dispatchBuildToEnvBuilder POSTs the manifest to the env-builder
//      service over Railway's internal network with an HMAC signature.
//      The env-builder advances the state machine from there
//      (solving → ready / failed) by PATCH-ing the row directly.
//
// If the env-builder is unconfigured or unreachable, the row stays
// at 'queued' and we surface the dispatch reason in the response so
// the operator can fix infra before the user clicks Retry.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import {
  enqueueBuild,
  seedDefaultEnvironment,
  getEnvironmentByNotebookId,
} from '@/lib/notebooks/environments/queries';
import {
  dispatchBuildToEnvBuilder,
  isEnvBuilderConfigured,
} from '@/lib/notebooks/environments/dispatcher';
import { checkBuildQuotas } from '@/lib/notebooks/environments/quotas';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    try {
      const notebook = await getNotebookById(supabaseRLS, id);

      // Lazy-seed (defensive — same pattern as GET / PUT manifest).
      const existing = await getEnvironmentByNotebookId(notebook.id);
      if (!existing) {
        const seeded = await seedDefaultEnvironment({
          notebookId: notebook.id,
          workspaceId: notebook.workspaceId,
        });
        if (!seeded) {
          return NextResponse.json(
            { error: 'environment_seed_failed' },
            { status: 500 },
          );
        }
      }

      // Phase 7.4 — workspace quota gate. Runs BEFORE enqueueBuild
      // so a quota violation never flips the parent row state. The
      // existing in-flight check inside enqueueBuild covers the
      // single-notebook case; this covers the workspace case (e.g.
      // a different notebook's build already eats the concurrency
      // budget).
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

      const result = await enqueueBuild({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        triggeredBy: ctx.userId,
      });

      if (!result) {
        return NextResponse.json(
          { error: 'enqueue_failed' },
          { status: 500 },
        );
      }
      if (result.alreadyInFlight) {
        return NextResponse.json(
          {
            error: 'build_already_in_flight',
            message:
              'A build for this notebook is already running. Wait for it to finish before triggering another.',
            environment: result.env,
          },
          { status: 409 },
        );
      }

      // Dispatch to the env-builder service. Best-effort: if the
      // service is unreachable or unconfigured, the DB row stays
      // at status='queued' so the user can see the wait state.
      // Reasons surface in the response for the frontend to render.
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
          manifestYaml: result.env.manifestYaml,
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
            '[environment/build] dispatch failed for',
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
        // Service not configured (env vars missing). Row stays
        // queued; surface the situation so the operator can wire
        // ENV_BUILDER_URL + ENV_BUILDER_SHARED_SECRET.
        dispatchSummary = {
          attempted: false,
          ok: false,
          reason: 'env_builder_not_configured',
          detail:
            'env-builder service is not configured (ENV_BUILDER_URL / ENV_BUILDER_SHARED_SECRET missing). The build is queued but no worker will pick it up until the service is reachable.',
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
