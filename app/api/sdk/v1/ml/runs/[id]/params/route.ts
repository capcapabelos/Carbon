// app/api/sdk/v1/ml/runs/[id]/params/route.ts
//
// SDK: Log hyperparameters for a run.
//
// POST /api/sdk/v1/ml/runs/:id/params
//   body: { params: { learning_rate: "0.01", epochs: "100" } }
//   → 200 { ok: true }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveRunInWorkspace } from '@/lib/ml/resolveContext';
import { setRunParams } from '@/lib/ml/queries';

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

    const p = body.params;
    if (!p || typeof p !== 'object' || Array.isArray(p)) {
      throw new MLError('INVALID_INPUT', '"params" must be a { key: value } object');
    }

    await setRunParams(supabaseAdmin, id, p as Record<string, string>);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
