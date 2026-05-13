// app/api/sdk/v1/ml/runs/[id]/metrics/batch/route.ts
//
// SDK: Log multiple metrics at once (flush buffer).
//
// POST /api/sdk/v1/ml/runs/:id/metrics/batch
//   body: { metrics: [{ key, value, step? }, ...] }
//   → 200 { ok: true, count: N }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveRunInWorkspace } from '@/lib/ml/resolveContext';
import { recordRunMetricsBatch } from '@/lib/ml/queries';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };
    await resolveRunInWorkspace(supabaseAdmin, id, ctx);

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'Request body must be valid JSON');
    }

    const metrics = body.metrics;
    if (!Array.isArray(metrics)) {
      throw new MLError('INVALID_INPUT', '"metrics" must be an array');
    }

    // Validate each metric
    for (const m of metrics) {
      if (typeof m.key !== 'string' || !m.key) {
        throw new MLError('INVALID_INPUT', 'each metric must have a non-empty "key" string');
      }
      if (typeof m.value !== 'number') {
        throw new MLError('INVALID_INPUT', `metric "${m.key}": "value" must be a number`);
      }
    }

    await recordRunMetricsBatch(supabaseAdmin, id, metrics);
    return NextResponse.json({ ok: true, count: metrics.length });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
