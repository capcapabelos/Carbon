// app/api/projects/access/route.ts
//
// Per-file role grants for Share ▸ Access ▸ Manage roles.
//
//   GET    ?fileId=…                                  → { grants: [...] }
//   POST   { fileId, principalType, principalId,      → { grant }
//            principalName, role }                       (upsert by principal)
//   DELETE { fileId, principalType, principalId }     → { ok }
//
// Stores assignments only (not enforced at RLS yet). The trigger on
// file_access_grants audits each change into file_activity.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const ROLES = ['owner', 'editor', 'viewer'] as const;
// 'role' = a role granted on the file at workspace level (no specific
// principal); 'user'/'group' kept for principal-scoped grants.
const PRINCIPALS = ['user', 'group', 'role'] as const;

const GRANT_COLS = 'id, principal_type, principal_id, principal_name, role, granted_by, created_at';

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const fileId = new URL(request.url).searchParams.get('fileId')?.trim();
    if (!fileId) return NextResponse.json({ error: 'fileId required' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('file_access_grants')
      .select(GRANT_COLS)
      .eq('file_id', fileId)
      .order('created_at', { ascending: true });

    if (error) return NextResponse.json({ error: 'grants_failed', message: error.message }, { status: 500 });
    return NextResponse.json({ grants: data ?? [] });
  });
}

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try { body = await request.json(); } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

    const fileId = typeof body?.fileId === 'string' ? body.fileId.trim() : '';
    const principalType = body?.principalType;
    const principalId = typeof body?.principalId === 'string' ? body.principalId.trim() : '';
    const principalName = typeof body?.principalName === 'string' ? body.principalName : null;
    const role = body?.role;

    if (!fileId || !principalId) return NextResponse.json({ error: 'fileId and principalId required' }, { status: 400 });
    if (!PRINCIPALS.includes(principalType)) return NextResponse.json({ error: 'invalid_principal_type' }, { status: 400 });
    if (!ROLES.includes(role)) return NextResponse.json({ error: 'invalid_role' }, { status: 400 });

    const { data, error } = await supabaseRLS
      .from('file_access_grants')
      .upsert({
        file_id: fileId,
        workspace_id: ctx.workspaceId,
        principal_type: principalType,
        principal_id: principalId,
        principal_name: principalName,
        role,
        granted_by: ctx.userId,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'file_id,principal_type,principal_id' })
      .select(GRANT_COLS)
      .single();

    if (error) return NextResponse.json({ error: 'grant_failed', message: error.message }, { status: 500 });
    return NextResponse.json({ grant: data });
  });
}

export async function DELETE(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try { body = await request.json(); } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

    const fileId = typeof body?.fileId === 'string' ? body.fileId.trim() : '';
    const principalType = body?.principalType;
    const principalId = typeof body?.principalId === 'string' ? body.principalId.trim() : '';
    if (!fileId || !principalId || !PRINCIPALS.includes(principalType)) {
      return NextResponse.json({ error: 'fileId, principalType, principalId required' }, { status: 400 });
    }

    const { error } = await supabaseRLS
      .from('file_access_grants')
      .delete()
      .eq('file_id', fileId)
      .eq('principal_type', principalType)
      .eq('principal_id', principalId);

    if (error) return NextResponse.json({ error: 'revoke_failed', message: error.message }, { status: 500 });
    return NextResponse.json({ ok: true });
  });
}
