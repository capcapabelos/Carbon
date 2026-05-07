// app/api/notebooks/[id]/environment/import/route.ts
//
// POST /api/notebooks/:id/environment/import
//   body: { manifest: string, lock: string }
//     OR  { format: 'node-env-bundle', version: 1, manifest, lock, ... }
//   → 200 { environment, dispatch }
//   → 400 if the bundle is malformed
//   → 409 if a build is already in flight
//
// Phase 6 — the receiving end of the export flow. Accepts either a
// raw `{ manifest, lock }` pair OR the full `node-env-bundle` JSON
// the export endpoint emits (auto-extracts the relevant fields).
// Validates the manifest structurally before applying — a
// malformed import shouldn't queue a build that's guaranteed to
// fail at the env-builder.
//
// Just like rollback, this dispatches with mode='install_from_lock'
// so the user gets byte-identical reproducibility against the
// source env. If the user wanted "fresh solve from imported
// manifest", they can hit the regular Build button afterwards.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getNotebookById,
  notebookErrorResponse,
} from '@/lib/notebooks';
import { applyVersionToCurrent } from '@/lib/notebooks/environments/queries';
import { validateManifest } from '@/lib/notebooks/environments/manifest';
import {
  dispatchBuildToEnvBuilder,
  isEnvBuilderConfigured,
} from '@/lib/notebooks/environments/dispatcher';
import { checkBuildQuotas } from '@/lib/notebooks/environments/quotas';

interface BundleInput {
  manifest?: unknown;
  lock?: unknown;
  format?: unknown;
  version?: unknown;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) return NextResponse.json({ error: 'id_required' }, { status: 400 });

    let body: BundleInput;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const manifestYaml =
      typeof body.manifest === 'string' ? body.manifest : null;
    const lockYaml = typeof body.lock === 'string' ? body.lock : null;

    if (!manifestYaml || !lockYaml) {
      return NextResponse.json(
        {
          error: 'invalid_bundle',
          message:
            'Body must include both `manifest` and `lock` (strings). The export endpoint produces a compatible bundle.',
        },
        { status: 400 },
      );
    }
    if (manifestYaml.length > 64 * 1024 || lockYaml.length > 512 * 1024) {
      return NextResponse.json(
        { error: 'bundle_too_large' },
        { status: 400 },
      );
    }
    if (
      body.format !== undefined &&
      body.format !== 'node-env-bundle'
    ) {
      return NextResponse.json(
        {
          error: 'unsupported_format',
          message: `Unknown bundle format: ${String(body.format)}`,
        },
        { status: 400 },
      );
    }

    // Structural manifest validation — same shape we run on a normal
    // PUT manifest. A broken manifest gets a 400 with the exact
    // issues so the user can fix the export before retrying.
    const validation = validateManifest(manifestYaml);
    if (!validation.ok || !validation.normalizedYaml) {
      return NextResponse.json(
        {
          error: 'invalid_manifest',
          validationIssues: validation.issues,
        },
        { status: 400 },
      );
    }

    try {
      const notebook = await getNotebookById(supabaseRLS, id);

      // Phase 7.4 — quota gate. Import dispatches an install_from_lock
      // build, identical to rollback, so the same workspace budget
      // applies.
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
        manifestYaml: validation.normalizedYaml,
        lockYaml,
        triggeredBy: ctx.userId ?? null,
      });
      if (!result) {
        return NextResponse.json(
          { error: 'apply_import_failed' },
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
          lockYaml,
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
            '[environment/import] dispatch failed:',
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
