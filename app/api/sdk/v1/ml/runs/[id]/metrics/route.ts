// app/api/sdk/v1/ml/runs/[id]/metrics/route.ts
//
// SDK: Log a single metric for a run.
//
// POST /api/sdk/v1/ml/runs/:id/metrics
//   body: { key: "accuracy", value: 0.95, step: 10 }
//   → 200 { ok: true }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveRunInWorkspace } from '@/lib/ml/resolveContext';
import { recordRunMetric } from '@/lib/ml/queries';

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

    const key = body.key;
    const value = body.value;
    const step = body.step;

    if (typeof key !== 'string' || !key) {
      throw new MLError('INVALID_INPUT', '"key" must be a non-empty string');
    }
    if (typeof value !== 'number') {
      throw new MLError('INVALID_INPUT', '"value" must be a number');
    }
    if (typeof step !== 'number') {
      throw new MLError('INVALID_INPUT', '"step" must be a number');
    }

    await recordRunMetric(supabaseAdmin, id, key, value, step);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
