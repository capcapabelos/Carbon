// app/api/sdk/v1/healthz/workspace/route.ts
//
// GET /api/sdk/v1/healthz/workspace
// Auth: Authorization: Bearer <kernel JWT>
// → 200 WorkspaceHealthResponse  (every check passing)
// → 503 WorkspaceHealthResponse  (at least one check failing)
//
// Phase 2.4 of the SDK hardening plan. Companion to /healthz/strict:
//
//   /healthz/strict     deployment-level invariants — RPCs, columns,
//                        tables, buckets, FK absence. The kind of
//                        thing that breaks for the whole platform if
//                        a migration didn't apply.
//
//   /healthz/workspace  workspace-level invariants — orphan txns or
//                        batches stuck open, schema pointers drifted,
//                        recent SDK error rate. The kind of thing
//                        that's specific to the kernel's workspace
//                        and only the workspace owner cares about.
//
// The kernel can call this any time (the SDK exposes a
// ``Dataset.workspace_health()`` helper). It returns the same shape
// as /healthz/strict so the SDK can use one parser; the workspace
// id is echoed for sanity-checking against the JWT claim.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import type {
  WorkspaceHealthCheck,
  WorkspaceHealthResponse,
} from '@/lib/sdk/types';

interface RpcRow {
  check_name: unknown;
  ok: unknown;
  detail: unknown;
  count: unknown;
}

export const GET = withSdkInstrumentation(
  'GET /healthz/workspace',
  async (req: NextRequest) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    const { data, error } = await supabaseAdmin.rpc(
      'sdk_workspace_healthz_check',
      { p_workspace_id: auth.claims.ws },
    );

    if (error) {
      return sdkError(
        'INTERNAL_ERROR',
        `workspace healthz failed to execute: ${error.message}`,
      );
    }

    const checks: WorkspaceHealthCheck[] = ((data ?? []) as RpcRow[]).map(
      (c) => ({
        check: String(c.check_name ?? ''),
        ok: !!c.ok,
        detail: String(c.detail ?? ''),
        count: Number(c.count ?? 0),
      }),
    );

    const failed = checks.filter((c) => !c.ok).map((c) => c.check);
    const allOk = failed.length === 0;

    const body: WorkspaceHealthResponse = {
      ok: allOk,
      workspaceId: auth.claims.ws,
      checks,
      failed,
    };

    return NextResponse.json(body, {
      status: allOk ? 200 : 503,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
