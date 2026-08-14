// app/api/files/route.ts
// CRUD for `file_items` — the new Files (Carbon) persistence.
// Ref: supabase/migrations/20261272_file_items.sql, components/workspace-carbon/files/FilesTab.tsx
//
// Independent of the legacy `/api/projects` (project_files/user_projects)
// route, but follows the same mature conventions on purpose:
//   - `withRLSContext` + `requirePermission` on every handler (Next.js 16
//     needs the JWT pre-resolved before any `supabaseRLS` query runs).
//   - Tenancy is enforced by Postgres RLS (workspace_id); role/action is
//     enforced here via `requirePermission`. Two layers, not conflated.
//   - Raw rows out (`select('*')`) — no camelCase translation here; that's
//     the UI wiring layer's job, same as /api/projects.
//   - 23505 (unique_violation) → 409 `name_in_use`, not a generic 500.
//
// Where this deliberately does MORE than the legacy route:
//   - `kind` validation has exactly one source of truth (the DB CHECK
//     constraint) — no hand-kept duplicate array here. A 23514 from that
//     CHECK is translated to a friendly 400.
//   - Moving a folder into its own descendant is rejected explicitly
//     (movingWouldCreateCycle) — the DB only guards direct self-parenting,
//     not multi-level cycles, and legacy project_files never checked this
//     at either layer.
//
//   GET    /api/files                        — list root items (parent_id IS NULL)
//   GET    /api/files?parentId=X              — list items inside folder X
//   GET    /api/files?id=X                     — a single item
//   GET    /api/files?scope=trashed            — every trashed item in the workspace
//   GET    /api/files?scope=pinned             — every pinned, active item
//   GET    /api/files?scope=search&q=foo        — name search, active items only
//   GET    /api/files?scope=path&id=X           — breadcrumb, root → X (inclusive)
//   GET    /api/files?scope=source_by_credential&credentialId=X — the 'source' item for a credential
//   GET    /api/files?scope=syncs_by_credential&credentialId=X  — every 'sync' item for a credential
//   POST   /api/files                          — body: { name, kind, parentId? }
//   PUT    /api/files                          — body: { id, updates: { name?, parentId?, pinned?, metadata?, trashStatus? } }
//   DELETE /api/files?id=X[&permanent=true]     — trash (default) or hard-delete

import { NextRequest, NextResponse } from 'next/server';
import { withRLSContext, supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const TABLE = 'file_items';

// ── Postgres error → friendly response ─────────────────────────────

function friendlyDbError(error: { code?: string; message: string }): NextResponse {
  // 23505 = unique_violation → the (workspace_id, parent_id, lower(name)) index.
  if (error.code === '23505') {
    return NextResponse.json(
      { error: 'name_in_use', message: 'An item with that name already exists in this folder.' },
      { status: 409 },
    );
  }
  // 23514 = check_violation → invalid `kind`, empty name, or parent_id = id.
  if (error.code === '23514') {
    return NextResponse.json(
      { error: 'invalid_input', message: error.message },
      { status: 400 },
    );
  }
  // 23503 = foreign_key_violation → parentId doesn't exist (or isn't visible under RLS).
  if (error.code === '23503') {
    return NextResponse.json(
      { error: 'parent_not_found', message: 'The destination folder was not found.' },
      { status: 404 },
    );
  }
  return NextResponse.json({ error: error.message }, { status: 500 });
}

// Resolves a credential's Warehouse destination (catalog.schema) — falls
// back to the workspace's canonical main.default coordinate when the
// credential has no explicit one set. Intentionally duplicated from
// app/api/projects/route.ts (a private, unexported helper there) rather
// than importing across route.ts files — same call, independent of which
// Files backend is asking. Fully independent of file_items/project_files;
// only touches user_credentials + the warehouse catalog/schema tables.
async function resolveWarehouseDestination(credentialId: string): Promise<{
  schemaId: string | null;
  schemaName: string | null;
  catalogName: string | null;
}> {
  const { data: cred } = await supabaseRLS
    .from('user_credentials')
    .select('workspace_id, metadata')
    .eq('id', credentialId)
    .maybeSingle();
  if (!cred) return { schemaId: null, schemaName: null, catalogName: null };

  const wsId = (cred as any).workspace_id as string | null;
  const dest = (cred as any).metadata?.warehouse_destination ?? null;
  let schemaId: string | null = dest?.schemaId ?? null;
  let schemaName: string | null = dest?.schemaName ?? null;
  let catalogName: string | null = dest?.catalogName ?? null;

  // No explicit destination → the workspace's canonical main.default coordinate.
  if (!schemaId && wsId) {
    const { data: mainCat } = await supabaseRLS
      .from('catalogs').select('id, name').eq('workspace_id', wsId).eq('name', 'main').maybeSingle();
    if (mainCat?.id) {
      catalogName = catalogName ?? (mainCat.name as string) ?? 'main';
      const { data: defSchema } = await supabaseRLS
        .from('schemas').select('id, name').eq('catalog_id', mainCat.id as string).eq('name', 'default').maybeSingle();
      schemaId = (defSchema?.id as string) ?? null;
      schemaName = (defSchema?.name as string) ?? schemaName;
    }
  }

  // Backfill any missing names from the resolved schemaId.
  if (schemaId && (!schemaName || !catalogName)) {
    const { data: s } = await supabaseRLS
      .from('schemas').select('name, catalog_id').eq('id', schemaId).maybeSingle();
    schemaName = schemaName ?? ((s?.name as string) ?? null);
    if (!catalogName && s?.catalog_id) {
      const { data: cat } = await supabaseRLS
        .from('catalogs').select('name').eq('id', s.catalog_id as string).maybeSingle();
      catalogName = (cat?.name as string) ?? null;
    }
  }

  return { schemaId, schemaName, catalogName };
}

// ── Cycle guard — walk UP from the candidate new parent; if `itemId`
//    appears anywhere in that ancestor chain (or IS the new parent),
//    the move would fold the tree in on itself. ──
async function movingWouldCreateCycle(itemId: string, newParentId: string): Promise<boolean> {
  if (itemId === newParentId) return true;
  let current: string | null = newParentId;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current)) return true; // defensive: pre-existing corrupt chain
    seen.add(current);
    if (current === itemId) return true;
    const result: any = await supabaseRLS.from(TABLE).select('parent_id').eq('id', current).maybeSingle();
    if (result.error) throw result.error;
    current = (result.data?.parent_id as string | null) ?? null;
  }
  return false;
}

// ── Descendant collection, level by level (BFS). Returns the levels
//    in top-down order (immediate children first, deepest last) —
//    exactly the order soft-delete wants, and the reverse of what
//    permanent delete needs (children must go before their parent). ──
async function collectDescendantLevels(rootId: string): Promise<string[][]> {
  const levels: string[][] = [];
  let frontier = [rootId];
  while (frontier.length > 0) {
    const { data, error } = await supabaseRLS.from(TABLE).select('id').in('parent_id', frontier);
    if (error) throw error;
    const ids = (data ?? []).map((r: any) => r.id as string);
    if (ids.length === 0) break;
    levels.push(ids);
    frontier = ids;
  }
  return levels;
}

// ── GET — list / single / scoped views ──────────────────────────────

export async function GET(req: NextRequest) {
  return withRLSContext(() => handleGET(req));
}

async function handleGET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = req.nextUrl;
  const id = searchParams.get('id');
  const parentId = searchParams.get('parentId');
  const scope = searchParams.get('scope');

  try {
    if (scope === 'path') {
      if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });
      const path: any[] = [];
      let current: string | null = id;
      const seen = new Set<string>();
      while (current) {
        if (seen.has(current)) break; // defensive
        seen.add(current);
        const result: any = await supabaseRLS.from(TABLE).select('*').eq('id', current).maybeSingle();
        if (result.error) throw result.error;
        if (!result.data) break;
        path.unshift(result.data);
        current = (result.data.parent_id as string | null) ?? null;
      }
      return NextResponse.json({ path });
    }

    if (scope === 'source_by_credential') {
      const credentialId = searchParams.get('credentialId');
      if (!credentialId) return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
      const { data, error } = await supabaseRLS
        .from(TABLE).select('*')
        .eq('kind', 'source')
        .eq('metadata->>credentialId', credentialId)
        .eq('trash_status', 'active')
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();
      if (error) { console.error('[API files] source_by_credential error:', error); return NextResponse.json({ source: null }); }
      const warehouseDestination = await resolveWarehouseDestination(credentialId);
      return NextResponse.json({ source: data ?? null, warehouseDestination });
    }

    if (scope === 'syncs_by_credential') {
      const credentialId = searchParams.get('credentialId');
      if (!credentialId) return NextResponse.json({ error: 'credentialId required' }, { status: 400 });
      const { data, error } = await supabaseRLS
        .from(TABLE).select('*')
        .eq('kind', 'sync')
        .eq('metadata->>credentialId', credentialId)
        .eq('trash_status', 'active')
        .order('created_at', { ascending: false });
      if (error) { console.error('[API files] syncs_by_credential error:', error); return NextResponse.json({ syncs: [] }); }
      return NextResponse.json({ syncs: data ?? [] });
    }

    if (scope === 'trashed') {
      const { data, error } = await supabaseRLS
        .from(TABLE).select('*')
        .eq('trash_status', 'trashed')
        .order('trashed_at', { ascending: false });
      if (error) throw error;
      return NextResponse.json({ items: data ?? [] });
    }

    if (scope === 'pinned') {
      const { data, error } = await supabaseRLS
        .from(TABLE).select('*')
        .eq('pinned', true).eq('trash_status', 'active')
        .order('name', { ascending: true });
      if (error) throw error;
      return NextResponse.json({ items: data ?? [] });
    }

    if (scope === 'search') {
      const q = (searchParams.get('q') || '').trim();
      if (!q) return NextResponse.json({ items: [] });
      const { data, error } = await supabaseRLS
        .from(TABLE).select('*')
        .eq('trash_status', 'active')
        .ilike('name', `%${q}%`)
        .order('name', { ascending: true })
        .limit(100);
      if (error) throw error;
      return NextResponse.json({ items: data ?? [] });
    }

    if (id) {
      const { data, error } = await supabaseRLS.from(TABLE).select('*').eq('id', id).maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
      return NextResponse.json({ item: data });
    }

    // Default: list a folder's direct children (parentId omitted → root).
    let query = supabaseRLS.from(TABLE).select('*').eq('trash_status', 'active');
    query = parentId ? query.eq('parent_id', parentId) : query.is('parent_id', null);
    const { data, error } = await query.order('kind', { ascending: true }).order('name', { ascending: true });
    if (error) throw error;
    return NextResponse.json({ items: data ?? [] });
  } catch (err: any) {
    console.error('[API files GET]', err);
    return NextResponse.json({ error: err.message || 'Failed to load' }, { status: 500 });
  }
}

// ── POST — create a folder/item ─────────────────────────────────────

export async function POST(req: NextRequest) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  let body: any;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const kind = typeof body?.kind === 'string' ? body.kind : '';
  const parentId = typeof body?.parentId === 'string' && body.parentId ? body.parentId : null;
  // Optional free-form payload (e.g. a description) — omitted entirely for
  // existing callers, who never set this and rely on the column's
  // `DEFAULT '{}'::jsonb`. Only accepted when it's actually a plain object,
  // so a malformed body degrades to "no metadata" instead of a 500.
  const metadata = body?.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
    ? body.metadata
    : undefined;

  if (!name) return NextResponse.json({ error: 'name required' }, { status: 400 });
  if (!kind) return NextResponse.json({ error: 'kind required' }, { status: 400 });

  try {
    const { data, error } = await supabaseRLS
      .from(TABLE)
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        parent_id: parentId,
        name,
        kind,
        ...(metadata ? { metadata } : {}),
      })
      .select()
      .single();

    if (error) return friendlyDbError(error);
    return NextResponse.json({ item: data }, { status: 201 });
  } catch (err: any) {
    console.error('[API files POST]', err);
    return NextResponse.json({ error: err.message || 'Failed to create' }, { status: 500 });
  }
}

// ── PUT — rename / move / pin / restore ─────────────────────────────

const EDITABLE_FIELDS = ['name', 'pinned', 'metadata', 'trashStatus'] as const;

export async function PUT(req: NextRequest) {
  return withRLSContext(() => handlePUT(req));
}

async function handlePUT(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

  const id = typeof body?.id === 'string' ? body.id : '';
  const updates = body?.updates ?? {};
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  try {
    const patch: Record<string, any> = {};
    if (typeof updates.name === 'string') {
      const trimmed = updates.name.trim();
      if (!trimmed) return NextResponse.json({ error: 'name cannot be empty' }, { status: 400 });
      patch.name = trimmed;
    }
    if (typeof updates.pinned === 'boolean') patch.pinned = updates.pinned;
    if (typeof updates.trashStatus === 'string') patch.trash_status = updates.trashStatus;

    // Partial jsonb merge — a bare `.update({ metadata })` would clobber
    // sibling keys the caller didn't mean to touch.
    if (updates.metadata && typeof updates.metadata === 'object') {
      const { data: current, error: readErr } = await supabaseRLS
        .from(TABLE).select('metadata').eq('id', id).maybeSingle();
      if (readErr) throw readErr;
      if (!current) return NextResponse.json({ error: 'not_found' }, { status: 404 });
      patch.metadata = { ...(current.metadata ?? {}), ...updates.metadata };
    }

    // Move — validated against creating a cycle before it ever reaches
    // the DB (the CHECK constraint only catches direct self-parenting).
    if ('parentId' in updates) {
      const nextParentId = typeof updates.parentId === 'string' && updates.parentId ? updates.parentId : null;
      if (nextParentId) {
        const cycle = await movingWouldCreateCycle(id, nextParentId);
        if (cycle) {
          return NextResponse.json(
            { error: 'invalid_move', message: 'Cannot move a folder into itself or one of its own subfolders.' },
            { status: 400 },
          );
        }
      }
      patch.parent_id = nextParentId;
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'no valid fields in updates' }, { status: 400 });
    }

    const { data, error } = await supabaseRLS
      .from(TABLE).update(patch).eq('id', id).select().maybeSingle();

    if (error) return friendlyDbError(error);
    if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 });
    return NextResponse.json({ item: data });
  } catch (err: any) {
    console.error('[API files PUT]', err);
    return NextResponse.json({ error: err.message || 'Failed to update' }, { status: 500 });
  }
}

// ── DELETE — trash (default) or permanent ───────────────────────────

export async function DELETE(req: NextRequest) {
  return withRLSContext(() => handleDELETE(req));
}

async function handleDELETE(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const id = req.nextUrl.searchParams.get('id');
  const permanent = req.nextUrl.searchParams.get('permanent') === 'true';
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  try {
    const levels = await collectDescendantLevels(id);

    if (permanent) {
      // Children before parents — parent_id has no ON DELETE CASCADE by
      // design (see the migration's rationale), so a hard delete out of
      // order hits a foreign_key_violation instead of silently orphaning
      // rows. Deepest level first, then work back up to the target.
      for (const level of [...levels].reverse()) {
        const { error } = await supabaseRLS.from(TABLE).delete().in('id', level);
        if (error) return friendlyDbError(error);
      }
      const { error } = await supabaseRLS.from(TABLE).delete().eq('id', id);
      if (error) return friendlyDbError(error);
      return NextResponse.json({ success: true, permanent: true });
    }

    // Soft delete — trash the target and every descendant together;
    // order doesn't matter for an UPDATE.
    const allIds = [id, ...levels.flat()];
    const { error } = await supabaseRLS
      .from(TABLE)
      .update({ trash_status: 'trashed', trashed_at: new Date().toISOString() })
      .in('id', allIds);
    if (error) throw error;
    return NextResponse.json({ success: true, trashedCount: allIds.length });
  } catch (err: any) {
    console.error('[API files DELETE]', err);
    return NextResponse.json({ error: err.message || 'Failed to delete' }, { status: 500 });
  }
}
