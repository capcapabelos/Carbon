// app/api/sdk/v1/ml/runs/[id]/tags/route.ts
//
// SDK: Log tags for a run.
//
// POST /api/sdk/v1/ml/runs/:id/tags
//   body: { tags: { framework: "sklearn", flag_only: null } }
//   → 200 { ok: true }
//
// Tags are key/value labels attached to a run for filtering and
// grouping. Null/undefined values are coerced to "" so the SDK can
// emit presence-only tags (e.g. `run.log_tag("urgent")`).

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveRunInWorkspace } from '@/lib/ml/resolveContext';
import { setRunTags } from '@/lib/ml/queries';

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

    const raw = body.tags;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new MLError('INVALID_INPUT', '"tags" must be a { key: value } object');
    }

    const tags: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      tags[k] = v == null ? '' : String(v);
    }

    await setRunTags(supabaseAdmin, id, tags);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return mlErrorResponse(err);
  }
}
