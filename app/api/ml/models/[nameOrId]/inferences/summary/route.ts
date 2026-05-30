// app/api/ml/models/[nameOrId]/inferences/summary/route.ts
//
// GET /api/ml/models/<nameOrId>/inferences/summary
//   ?alias=production           (optional)
//   &since=2026-05-29T00:00:00Z (optional ISO-8601)
//   &before=2026-05-29T12:00:00Z (optional ISO-8601)
//   &top_error_codes=10         (optional, clamped to [1, 50])
//
//   → 200 InferenceSummary
//   → 400 invalid_query
//   → 404 model_not_found
//
// EH-3.3 dashboard surface. Built on top of EH-1.3's `ml_inference_log`.
// Driven by:
//   • LiveDeploymentPanel time-bucketed charts
//   • EndpointActivityPanel (per-alias view)
//   • Workspace-level overview
//
// Aggregations live in `lib/ml/inference-log/aggregations.ts` — see
// the SAMPLE_CAP constant for the volume ceiling and the
// `approximate` flag the response surfaces when the window exceeds it.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  registryErrorResponse,
} from '@/lib/ml/registry';
import { getInferenceSummary } from '@/lib/ml/inference-log';


export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    const url = new URL(request.url);

    const alias  = url.searchParams.get('alias')  ?? undefined;
    const since  = url.searchParams.get('since')  ?? undefined;
    const before = url.searchParams.get('before') ?? undefined;

    const topRaw = url.searchParams.get('top_error_codes');
    const topErrorCodes =
      topRaw !== null ? Number.parseInt(topRaw, 10) : undefined;

    for (const [name, value] of [['since', since], ['before', before]] as const) {
      if (value !== undefined && Number.isNaN(Date.parse(value))) {
        return NextResponse.json(
          {
            error: 'invalid_query',
            message: `${name} must be an ISO-8601 timestamp`,
          },
          { status: 400 },
        );
      }
    }
    if (topErrorCodes !== undefined && (!Number.isFinite(topErrorCodes) || topErrorCodes < 1)) {
      return NextResponse.json(
        {
          error: 'invalid_query',
          message: 'top_error_codes must be a positive integer',
        },
        { status: 400 },
      );
    }

    const db = dbForAuth(ctx);
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      const summary = await getInferenceSummary(db, {
        modelId: model.id,
        alias,
        since,
        before,
        topErrorCodes,
      });
      return NextResponse.json(summary);
    } catch (err) {
      const registryResponse = registryErrorResponse(err);
      if (registryResponse) return registryResponse;
      return NextResponse.json(
        {
          error: 'summary_failed',
          message: err instanceof Error ? err.message : 'unknown error',
        },
        { status: 500 },
      );
    }
  });
}
