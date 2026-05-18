// app/api/sdk/v1/ml/runs/route.ts
//
// SDK: Start a new training run.
//
// POST /api/sdk/v1/ml/runs
//   body: { name, description?, experimentName?, tags? }
//   → 201 { run }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { startRun, listRuns } from '@/lib/ml/queries';

export async function POST(req: NextRequest) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    let body: Record<string, unknown>;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'Request body must be valid JSON');
    }

    const run = await startRun(supabaseAdmin, {
      workspaceId: auth.claims.ws,
      name: typeof body.name === 'string' ? body.name : `run-${Date.now()}`,
      description: typeof body.description === 'string' ? body.description : undefined,
      experimentName: typeof body.experimentName === 'string' ? body.experimentName : undefined,
      tags: body.tags as Record<string, string> | undefined,
      actor: auth.claims.sub,
    });

    return NextResponse.json({ run }, { status: 201 });
  } catch (err) {
    return mlErrorResponse(err);
  }
}

export async function GET(req: NextRequest) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const sp = req.nextUrl.searchParams;
    const limit = sp.get('limit') ? Number(sp.get('limit')) : undefined;
    const offset = sp.get('offset') ? Number(sp.get('offset')) : undefined;

    const result = await listRuns(supabaseAdmin, {
      workspaceId: auth.claims.ws,
      limit,
      offset,
    });

    return NextResponse.json({
      runs: result.runs,
      hasMore: result.hasMore,
      pagination: { limit: limit ?? 100, offset: offset ?? 0 },
    });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
