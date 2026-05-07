// app/api/notebooks/[id]/environment/apply/route.ts
//
// POST /api/notebooks/:id/environment/apply
//   body: {} (empty)
//   → 200 { environment, dispatched, dispatch }
//   → 400 with { error: 'invalid_manifest', validationIssues } if
//     the manifest on disk is malformed
//   → 409 with { error: 'build_already_in_flight' } if a build is
//     already queued/solving/building for this notebook
//   → 429 with { error: 'quota_exceeded', quota, quotas } when a
//     workspace quota would be exceeded
//   → 502 with { error: 'manifest_read_failed', message } if the
//     user-server is down or the contents API rejects the read
//
// Save-as-Apply pipeline. Triggered by the LibrariesPanel when the
// iframe's snippet-bridge emits `file.saved` for `manifest.yaml`.
// One round-trip from the browser does the whole "edit → persist →
// build" cycle:
//
//   1. Read manifest.yaml from the user-server's contents API
//      (server-side via the platform service token — the user's
//      browser can't do this cross-origin without credentials).
//   2. Validate + normalize the YAML.
//   3. PUT to notebook_environments.manifest_yaml.
//   4. Quota gate (concurrent builds, disk, builds-per-hour).
//   5. enqueueBuild → flips status to 'queued'.
//   6. Dispatch to env-builder via HMAC-signed POST.
//
// Designed to be idempotent against duplicate saves: env-builder's
// dedup window matches `(notebook_id, mode, manifest_hash)`, so two
// rapid Cmd+S of the same content produce one job. The frontend
// also debounces 500ms before calling, collapsing rapid sequences
// into a single request anyway.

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
  updateManifest,
} from '@/lib/notebooks/environments/queries';
import { validateManifest } from '@/lib/notebooks/environments/manifest';
import {
  dispatchBuildToEnvBuilder,
  isEnvBuilderConfigured,
} from '@/lib/notebooks/environments/dispatcher';
import { checkBuildQuotas } from '@/lib/notebooks/environments/quotas';
import { readUserNotebookFile } from '@/lib/notebooks/jupyterContents';
import {
  HubError,
  HubNotFoundError,
} from '@/lib/notebooks/jupyterContents.errors';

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

      // Lazy-seed the env row if missing — same defensive pattern as
      // GET /environment.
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

      // ── 1. Read manifest.yaml from the user-server ──
      let rawManifest: string;
      try {
        rawManifest = await readUserNotebookFile({
          clerkUserId: ctx.userId,
          notebookId: notebook.id,
          path: 'manifest.yaml',
        });
      } catch (err) {
        if (err instanceof HubNotFoundError) {
          return NextResponse.json(
            {
              error: 'manifest_read_failed',
              message:
                'manifest.yaml not found in the notebook directory. ' +
                'Spawn the kernel first so the file is materialized.',
            },
            { status: 502 },
          );
        }
        if (err instanceof HubError) {
          return NextResponse.json(
            { error: err.code, message: err.message },
            { status: 502 },
          );
        }
        return notebookErrorResponse(err);
      }

      // ── 2. Validate + normalize ──
      const validation = validateManifest(rawManifest);
      if (!validation.ok || !validation.normalizedYaml) {
        return NextResponse.json(
          {
            error: 'invalid_manifest',
            validationIssues: validation.issues,
          },
          { status: 400 },
        );
      }

      // ── 3. PUT to DB ──
      const updated = await updateManifest({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        normalizedYaml: validation.normalizedYaml,
      });
      if (!updated) {
        return NextResponse.json(
          { error: 'db_update_failed' },
          { status: 500 },
        );
      }

      // ── 4. Quota gate ──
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

      // ── 5. enqueueBuild ──
      const result = await enqueueBuild({
        notebookId: notebook.id,
        workspaceId: notebook.workspaceId,
        triggeredBy: ctx.userId,
      });
      if (!result) {
        return NextResponse.json({ error: 'enqueue_failed' }, { status: 500 });
      }
      if (result.alreadyInFlight) {
        // The user saved while a build was running. The new manifest
        // is now in DB (PUT happened before this check), so the next
        // queued slot will pick it up automatically. Surface 409 so
        // the frontend can show "already building, will rebuild after".
        return NextResponse.json(
          {
            error: 'build_already_in_flight',
            environment: result.env,
          },
          { status: 409 },
        );
      }

      // ── 6. Dispatch to env-builder ──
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
          manifestYaml: validation.normalizedYaml,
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
            '[environment/apply] dispatch failed for',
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
            'env-builder service is not configured (ENV_BUILDER_URL / ' +
            'ENV_BUILDER_SHARED_SECRET missing). Build queued but no ' +
            'worker will pick it up until the service is reachable.',
        };
      }

      return NextResponse.json(
        {
          environment: result.env,
          dispatched: dispatchSummary.ok,
          dispatch: dispatchSummary,
        },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } },
      );
    } catch (err) {
      return notebookErrorResponse(err);
    }
  });
}
