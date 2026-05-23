// app/api/ml/models/[nameOrId]/versions/[version]/tags/[key]/route.ts
//
// PUT    /api/ml/models/:name/versions/:version/tags/:key
//   body: { value: string | null }
//   → 200 { tag }
// DELETE /api/ml/models/:name/versions/:version/tags/:key
//   → 204
//
// Same shape as the model-level tag endpoint; just scoped to a
// resolved version row.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  deleteVersionTag,
  getModelByName,
  getVersionByNumber,
  registryErrorResponse,
  setVersionTag,
} from '@/lib/ml/registry';

function parseVersion(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; version: string; key: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, version, key } = await params;
    const versionNum = parseVersion(version);
    if (versionNum === null) {
      return NextResponse.json(
        { error: 'invalid_version', message: 'version must be a positive integer' },
        { status: 400 },
      );
    }

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const rawValue = body?.value;
    if (rawValue !== null && rawValue !== undefined && typeof rawValue !== 'string') {
      return NextResponse.json(
        { error: 'invalid_value', message: 'value must be a string or null' },
        { status: 400 },
      );
    }
    const value: string | null = typeof rawValue === 'string' ? rawValue : null;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const v = await getVersionByNumber(supabaseRLS, model.id, versionNum);
      const tag = await setVersionTag(supabaseRLS, {
        versionId: v.id,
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
  { params }: { params: Promise<{ nameOrId: string; version: string; key: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, version, key } = await params;
    const versionNum = parseVersion(version);
    if (versionNum === null) {
      return NextResponse.json(
        { error: 'invalid_version', message: 'version must be a positive integer' },
        { status: 400 },
      );
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const v = await getVersionByNumber(supabaseRLS, model.id, versionNum);
      await deleteVersionTag(supabaseRLS, { versionId: v.id, key });
      return new NextResponse(null, { status: 204 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
