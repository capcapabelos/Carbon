// app/api/ml/models/[name]/aliases/[alias]/route.ts
//
// Per-alias operations: resolve / set / delete.
//
// GET    /api/ml/models/:name/aliases/:alias
//   → { alias, version }                resolved version row attached
// PUT    /api/ml/models/:name/aliases/:alias
//   body: { version: number }
//   → 200 { alias }                     points alias at that version
// DELETE /api/ml/models/:name/aliases/:alias
//   → 204
//
// `:alias` in the URL path includes the leading `@` (e.g. `/aliases/@production`).
// Next decodes URL-encoded `%40` to `@` automatically.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  deleteAlias,
  getModelByName,
  getVersionById,
  getVersionByNumber,
  registryErrorResponse,
  resolveAlias,
  setAlias,
} from '@/lib/ml/registry';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const aliasRow = await resolveAlias(supabaseRLS, { modelId: model.id, alias });
      const version = await getVersionById(supabaseRLS, aliasRow.versionId);
      return NextResponse.json({ alias: aliasRow, version });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    // Service-layer RBAC decides if the role can mutate this alias.
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;

    let body: any;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const versionNum = Number(body?.version);
    if (!Number.isInteger(versionNum) || versionNum < 1) {
      return NextResponse.json(
        { error: 'invalid_version', message: 'version must be a positive integer' },
        { status: 400 },
      );
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const versionRow = await getVersionByNumber(supabaseRLS, model.id, versionNum);
      const aliasRow = await setAlias(supabaseRLS, {
        modelId: model.id,
        alias,
        versionId: versionRow.id,
        role: ctx.role,
        createdBy: ctx.userId,
      });
      return NextResponse.json({ alias: aliasRow });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      await deleteAlias(supabaseRLS, {
        modelId: model.id,
        alias,
        role: ctx.role,
      });
      return new NextResponse(null, { status: 204 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
