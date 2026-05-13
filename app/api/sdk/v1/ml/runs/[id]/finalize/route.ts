// app/api/sdk/v1/ml/runs/[id]/finalize/route.ts
//
// SDK: Finalize (complete) a training run.
//
// POST /api/sdk/v1/ml/runs/:id/finalize
//   body: { status: 'succeeded'|'failed'|'cancelled', error?: string }
//   → 200 { ok: true }

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveRunInWorkspace } from '@/lib/ml/resolveContext';
import { finalizeRun } from '@/lib/ml/queries';

interface RouteContext {
  params: Promise<{ id: string }>;
}

const VALID_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };

    // Workspace guard
    await resolveRunInWorkspace(supabaseAdmin, id, ctx);

    let body: Record<string, unknown>;
    try { body = await req.json(); } catch {
      throw new MLError('INVALID_INPUT', 'Request body must be valid JSON');
    }

    const status = body.status as string;
    if (!VALID_STATUSES.has(status)) {
      throw new MLError('INVALID_INPUT', `status must be one of: ${[...VALID_STATUSES].join(', ')}`);
    }

    await finalizeRun(
      supabaseAdmin,
      id,
      status as 'succeeded' | 'failed' | 'cancelled',
      typeof body.error === 'string' ? body.error : undefined,
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
