// app/api/link-types/[id]/rebind-fk/route.ts
//
// POST /api/link-types/{id}/rebind-fk
// Body: { newForeignKeyColumn: string }
// Auth: Clerk session via requirePermission('write').
// → 200 {
//     linkType: { id, sourceTypeId, foreignKeyColumn, sourceDatasetId },
//     previousForeignKeyColumn: string | null,
//     refreshedDeps: boolean,
//   }
//
// Atomic FK rebind via rebind_link_type_foreign_key RPC + canonical
// schema_dependencies refresh. After this returns, the link's deps
// reflect the new FK column; the next reconciliation pass clears
// any stale break-reason if the new column is healthy.
//
// Tenancy: requirePermission resolves workspace; the RPC verifies
// the link belongs to that workspace inside its FOR UPDATE select.

import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { refreshLinkTypeDependencies } from '@/lib/datasets/refreshLinkTypeDependencies';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RebindBody {
  newForeignKeyColumn?: string;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const { id } = await params;
  const linkTypeId = id.trim();
  if (!UUID_RE.test(linkTypeId)) {
    return NextResponse.json(
      { error: 'link type id must be a UUID' },
      { status: 400 },
    );
  }

  let body: RebindBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const newFk = (body.newForeignKeyColumn ?? '').trim();
  if (!newFk) {
    return NextResponse.json(
      { error: 'newForeignKeyColumn required' },
      { status: 400 },
    );
  }
  if (newFk.length > 256) {
    return NextResponse.json(
      { error: 'newForeignKeyColumn too long (max 256 chars)' },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin.rpc(
    'rebind_link_type_foreign_key',
    {
      p_link_type_id: linkTypeId,
      p_workspace_id: workspaceId,
      p_new_foreign_key_column: newFk,
      p_rebound_by: userId ?? null,
    },
  );

  if (error) {
    const msg = error.message ?? '';
    if (msg.includes('LINK_TYPE_NOT_FOUND')) {
      return NextResponse.json({ error: 'link type not found' }, { status: 404 });
    }
    if (msg.includes('WORKSPACE_MISMATCH')) {
      return NextResponse.json(
        { error: 'link type does not belong to this workspace' },
        { status: 403 },
      );
    }
    if (msg.includes('INVALID_INPUT')) {
      return NextResponse.json(
        { error: msg.replace(/^INVALID_INPUT:\s*/i, '') },
        { status: 400 },
      );
    }
    return NextResponse.json(
      { error: `rebind failed: ${msg || 'unknown error'}` },
      { status: 500 },
    );
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row || !row.id) {
    return NextResponse.json(
      { error: 'rebind succeeded but RPC returned no row' },
      { status: 500 },
    );
  }

  let refreshedDeps = false;
  try {
    await refreshLinkTypeDependencies(linkTypeId, workspaceId);
    refreshedDeps = true;
  } catch (err) {
    console.error(
      '[link rebind-fk] post-RPC refreshLinkTypeDependencies failed:',
      err instanceof Error ? err.message : err,
    );
  }

  return NextResponse.json(
    {
      linkType: {
        id: String(row.id),
        sourceTypeId: row.source_type_id ? String(row.source_type_id) : null,
        foreignKeyColumn: String(row.foreign_key_column),
        sourceDatasetId: row.source_dataset_id
          ? String(row.source_dataset_id)
          : null,
      },
      previousForeignKeyColumn: row.previous_foreign_key_column
        ? String(row.previous_foreign_key_column)
        : null,
      refreshedDeps,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  );
}
