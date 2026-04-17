// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/route.ts
// CRUD for `action_types` — first-class ontology entity.
//
// Workspace-scoped via `requirePermission('view'|'write')` + `supabaseRLS`.
// Submission gating (who can *execute* an action) is enforced elsewhere —
// this route only manages creation / editing / visibility of the rows
// themselves.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// TYPES
// ============================================================================

type Kind = 'object' | 'link' | 'connector' | 'function' | 'webhook' | 'interface' | 'notification';

interface CreateBody {
  kind: Kind;
  operation: string;
  targetObjectTypeId?: string | null;
  targetLinkTypeId?: string | null;
  name: string;
  description?: string;
  icon?: string;
  color?: string;
  status?: 'active' | 'draft' | 'archived';
  config?: Record<string, any>;
  submission?: Record<string, any>;
  projectId?: string | null;
  folderId?: string | null;
  metadata?: Record<string, any>;
}

interface UpdateBody extends Partial<CreateBody> {
  id: string;
}

// ============================================================================
// GET — list / single
// ============================================================================
//
// Query params (all optional, combinable):
//   ?id=uuid           → fetch one
//   ?projectId=uuid    → only rows belonging to the project
//   ?objectTypeId=uuid → only rows whose target_object_type_id matches
//   ?linkTypeId=uuid   → only rows whose target_link_type_id matches
//   ?kind=object|link  → filter by kind
//   ?status=active|…   → filter by status (default excludes archived)

export async function GET(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(req.url);
  const id            = searchParams.get('id');
  const projectId     = searchParams.get('projectId');
  const objectTypeId  = searchParams.get('objectTypeId');
  const linkTypeId    = searchParams.get('linkTypeId');
  const kind          = searchParams.get('kind') as Kind | null;
  const status        = searchParams.get('status');
  const includeArchived = searchParams.get('includeArchived') === 'true';

  try {
    if (id) {
      const { data, error } = await supabaseRLS
        .from('action_types')
        .select(`
          *,
          target_object_type:object_types!action_types_target_object_type_id_fkey (id, name, color, icon, status),
          target_link_type:link_types!action_types_target_link_type_id_fkey (id, name)
        `)
        .eq('id', id)
        .single();
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      if (!data) return NextResponse.json({ error: 'Not found' }, { status: 404 });
      return NextResponse.json({ actionType: data });
    }

    let q = supabaseRLS
      .from('action_types')
      .select(`
        *,
        target_object_type:object_types!action_types_target_object_type_id_fkey (id, name, color, icon, status),
        target_link_type:link_types!action_types_target_link_type_id_fkey (id, name)
      `)
      .order('created_at', { ascending: false });

    if (projectId)     q = q.eq('project_id', projectId);
    if (objectTypeId)  q = q.eq('target_object_type_id', objectTypeId);
    if (linkTypeId)    q = q.eq('target_link_type_id', linkTypeId);
    if (kind)          q = q.eq('kind', kind);
    if (status)        q = q.eq('status', status);
    else if (!includeArchived) q = q.neq('status', 'archived');

    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ actionTypes: data || [] });

  } catch (err: any) {
    console.error('[ActionTypes API] GET error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// POST — create
// ============================================================================

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  let body: CreateBody;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }

  // ── Validation ──
  if (!body.kind)                                return NextResponse.json({ error: '`kind` required' }, { status: 400 });
  if (!body.operation?.trim())                   return NextResponse.json({ error: '`operation` required' }, { status: 400 });
  if (!body.name?.trim())                        return NextResponse.json({ error: '`name` required' }, { status: 400 });
  if (body.kind === 'object' && !body.targetObjectTypeId) {
    return NextResponse.json({ error: '`targetObjectTypeId` required for kind=object' }, { status: 400 });
  }
  if (body.kind === 'link' && !body.targetLinkTypeId) {
    return NextResponse.json({ error: '`targetLinkTypeId` required for kind=link' }, { status: 400 });
  }
  if (body.kind === 'connector') {
    if (!body.targetObjectTypeId) {
      return NextResponse.json({ error: '`targetObjectTypeId` required for kind=connector' }, { status: 400 });
    }
    const cfg = body.config ?? {};
    if (!cfg.service || !cfg.resource || !cfg.operation) {
      return NextResponse.json({ error: '`config.service`, `config.resource` and `config.operation` are required for kind=connector' }, { status: 400 });
    }
  }

  // Verify the referenced OT actually lives in this workspace (prevents
  // cross-workspace references + gives a clearer error than RLS silence).
  if (body.targetObjectTypeId) {
    const { data: ot, error: otErr } = await supabaseRLS
      .from('object_types')
      .select('id')
      .eq('id', body.targetObjectTypeId)
      .maybeSingle();
    if (otErr) return NextResponse.json({ error: otErr.message }, { status: 500 });
    if (!ot)   return NextResponse.json({ error: 'Target object type not found in this workspace' }, { status: 404 });
  }

  try {
    const targetObjectTypeId =
      (body.kind === 'object' || body.kind === 'connector') ? body.targetObjectTypeId : null;

    const { data: actionType, error } = await supabaseRLS
      .from('action_types')
      .insert({
        workspace_id:            workspaceId,
        kind:                    body.kind,
        operation:               body.operation.trim(),
        target_object_type_id:   targetObjectTypeId,
        target_link_type_id:     body.kind === 'link'   ? body.targetLinkTypeId   : null,
        name:                    body.name.trim(),
        description:             body.description ?? '',
        icon:                    body.icon  || 'take-action',
        color:                   body.color || '#5c7080',
        status:                  body.status || 'active',
        config:                  body.config ?? {},
        submission:              body.submission ?? { mode: 'organization', roles: [], userIds: [] },
        project_id:              body.projectId || null,
        metadata:                body.metadata ?? {},
        created_by:              userId,
        updated_by:              userId,
      })
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    // ── Mirror into project_files (same pattern as object_types) ──
    if (body.projectId) {
      await supabaseRLS.from('project_files').insert({
        workspace_id: workspaceId,
        created_by:   userId,
        project_id:   body.projectId,
        parent_id:    body.folderId || null,
        name:         actionType.name,
        type:         'action_type',
        url:          '',
        source_id:    actionType.id,
        metadata: {
          action_type_id: actionType.id,
          kind:           actionType.kind,
          operation:      actionType.operation,
          icon:           actionType.icon,
          color:          actionType.color,
        },
      });
    }

    return NextResponse.json({ actionType });
  } catch (err: any) {
    console.error('[ActionTypes API] POST error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// PUT — update
// ============================================================================

export async function PUT(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId } = ctx;

  let body: UpdateBody;
  try { body = await req.json(); }
  catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }

  if (!body.id) return NextResponse.json({ error: '`id` required' }, { status: 400 });

  // Only forward fields that were actually provided — partial update.
  const patch: Record<string, any> = { updated_at: new Date().toISOString(), updated_by: userId };
  if (body.name         !== undefined) patch.name        = body.name.trim();
  if (body.description  !== undefined) patch.description = body.description;
  if (body.icon         !== undefined) patch.icon        = body.icon;
  if (body.color        !== undefined) patch.color       = body.color;
  if (body.status       !== undefined) patch.status      = body.status;
  if (body.config       !== undefined) patch.config      = body.config;
  if (body.submission   !== undefined) patch.submission  = body.submission;
  if (body.metadata     !== undefined) patch.metadata    = body.metadata;
  if (body.operation    !== undefined) patch.operation   = body.operation.trim();
  // Re-targeting is legal but respects the CHECK constraint on (kind, target).
  if (body.targetObjectTypeId !== undefined) patch.target_object_type_id = body.targetObjectTypeId;
  if (body.targetLinkTypeId   !== undefined) patch.target_link_type_id   = body.targetLinkTypeId;

  try {
    const { data: actionType, error } = await supabaseRLS
      .from('action_types')
      .update(patch)
      .eq('id', body.id)
      .select()
      .single();

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!actionType) return NextResponse.json({ error: 'Not found' }, { status: 404 });

    // Keep the companion project_files row's display fields in sync.
    if (body.name !== undefined || body.icon !== undefined || body.color !== undefined) {
      await supabaseRLS
        .from('project_files')
        .update({
          ...(body.name !== undefined ? { name: patch.name } : {}),
          metadata: {
            action_type_id: actionType.id,
            kind:           actionType.kind,
            operation:      actionType.operation,
            icon:           actionType.icon,
            color:          actionType.color,
          },
        })
        .eq('source_id', actionType.id)
        .eq('type', 'action_type');
    }

    return NextResponse.json({ actionType });
  } catch (err: any) {
    console.error('[ActionTypes API] PUT error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}

// ============================================================================
// DELETE
// ============================================================================

export async function DELETE(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: '`id` required' }, { status: 400 });

  try {
    // Remove the mirror project_files row first (no FK cascade exists — it's
    // a logical link via source_id + type='action_type').
    await supabaseRLS
      .from('project_files')
      .delete()
      .eq('source_id', id)
      .eq('type', 'action_type');

    const { error } = await supabaseRLS
      .from('action_types')
      .delete()
      .eq('id', id);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[ActionTypes API] DELETE error:', err);
    return NextResponse.json({ error: err?.message || 'Internal error' }, { status: 500 });
  }
}
