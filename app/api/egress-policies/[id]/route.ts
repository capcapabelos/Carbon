// app/api/egress-policies/[id]/route.ts
// ═══════════════════════════════════════════════════════════════════
// Status transitions for a single Network Egress Policy — the
// approve/revoke/pause actions surfaced from the "Pending approval" /
// "Approved" / etc. tabs of the picker modal. admin-tier only (owner/admin),
// same as any other workspace-governance action.
//
//   PATCH { status: 'approved' | 'revoked' | 'paused' }
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

const SELECT_COLUMNS =
  'id, connection_type, description, address_type, address, port_mode, port_start, port_end, advanced_settings, status, created_by, created_at, approved_by, approved_at';

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return withRLSContext(() => handlePATCH(req, params));
}

async function handlePATCH(req: Request, paramsPromise: Promise<{ id: string }>) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId } = ctx;

  const { id } = await paramsPromise;
  if (!id) return NextResponse.json({ error: 'bad_request', message: 'id is required' }, { status: 400 });

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }
  const status = body?.status;
  if (!['approved', 'revoked', 'paused'].includes(status)) {
    return NextResponse.json({ error: 'bad_request', message: "status must be one of: approved, revoked, paused" }, { status: 400 });
  }

  const now = new Date().toISOString();
  const update: Record<string, any> = { status };
  if (status === 'approved') { update.approved_by = userId; update.approved_at = now; }

  const { data, error } = await supabaseRLS
    .from('egress_policies')
    .update(update)
    .eq('id', id)
    .eq('workspace_id', workspaceId)
    .select(SELECT_COLUMNS)
    .maybeSingle();

  if (error) return NextResponse.json({ error: 'egress_policy_update_failed', message: error.message }, { status: 500 });
  if (!data) return NextResponse.json({ error: 'egress_policy_not_found' }, { status: 404 });

  return NextResponse.json({ policy: data });
}
