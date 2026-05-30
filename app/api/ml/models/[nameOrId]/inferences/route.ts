// app/api/ml/models/[nameOrId]/inferences/route.ts
//
// GET /api/ml/models/<nameOrId>/inferences
//   ?alias=production           (optional)
//   &since=2026-05-29T00:00:00Z (optional ISO-8601)
//   &before=2026-05-29T12:00:00Z (optional ISO-8601, cursor)
//   &limit=50                   (optional, clamped to [1, 200])
//
//   → 200 { inferences: InferenceLogEntry[], limit: number }
//   → 404 model_not_found
//
// EH-1.3 read surface over `ml_inference_log`. Consumed by:
//   • EndpointActivityPanel (per-alias view, currently a placeholder
//     pending this endpoint)
//   • Future workspace observability dashboard
//   • Forensics / compliance tooling

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  registryErrorResponse,
} from '@/lib/ml/registry';
import {
  clampInferenceLimit,
  listInferences,
} from '@/lib/ml/inference-log';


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
    const rawLimit = url.searchParams.get('limit');
    const limit = clampInferenceLimit(
      rawLimit !== null ? Number.parseInt(rawLimit, 10) : undefined,
    );

    // Validate ISO-8601 timestamps cheaply — Date.parse returns NaN on
    // garbage, which surfaces a 400 instead of a confusing empty list.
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

    const db = dbForAuth(ctx);
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      const inferences = await listInferences(db, {
        modelId: model.id,
        alias,
        since,
        before,
        limit,
      });
      return NextResponse.json({ inferences, limit });
    } catch (err) {
      // Registry errors (model not found) get the standard envelope.
      const registryResponse = registryErrorResponse(err);
      if (registryResponse) return registryResponse;
      // Reader threw — surface as 500 with the message.
      return NextResponse.json(
        {
          error: 'list_failed',
          message: err instanceof Error ? err.message : 'unknown error',
        },
        { status: 500 },
      );
    }
  });
}
