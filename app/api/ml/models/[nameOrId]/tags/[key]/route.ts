// app/api/ml/models/[nameOrId]/tags/[key]/route.ts
//
// PUT    /api/ml/models/:name/tags/:key
//   body: { value: string | null }
//   → 200 { tag }                  ← idempotent upsert
// DELETE /api/ml/models/:name/tags/:key
//   → 204                          ← silent if absent (idempotent)
//
// Mirrors the aliases endpoint shape — same workspace gate, same
// PUT-as-upsert pattern. Tag key arrives URL-encoded.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  deleteModelTag,
  getModelByName,
  registryErrorResponse,
  setModelTag,
} from '@/lib/ml/registry';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; key: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, key } = await params;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    // value: string | null. Anything else rejects up front so a
    // malformed payload doesn't reach the DB CHECK constraint.
    const rawValue = body?.value;
    const value: string | null =
      rawValue === null || rawValue === undefined ? null
      : typeof rawValue === 'string' ? rawValue
      : null;
    if (rawValue !== null && rawValue !== undefined && typeof rawValue !== 'string') {
      return NextResponse.json(
        { error: 'invalid_value', message: 'value must be a string or null' },
        { status: 400 },
      );
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const tag = await setModelTag(supabaseRLS, {
        modelId: model.id,
        key,
        value,
        createdBy: ctx.userId,
      });
      return NextResponse.json({ tag });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; key: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, key } = await params;
    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      await deleteModelTag(supabaseRLS, { modelId: model.id, key });
      return new NextResponse(null, { status: 204 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
