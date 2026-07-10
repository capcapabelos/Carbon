// app/api/egress-policies/route.ts
// ═══════════════════════════════════════════════════════════════════
// Network Egress Policies — governance/traceability layer for the
// new-source wizard's Step 3 "Network connectivity" card (Foundry-style).
// Declares which host:port a source is allowed to reach; there is no
// proxy/agent enforcing this yet — it's audit/governance only.
//
//   GET  ?status=approved|pending|revoked|paused → list policies for the
//        workspace (all statuses if omitted).
//   POST { description, addressType, address, portMode, portStart, portEnd? }
//        → creates a 'direct_connection' policy. Self-approved when the
//        requester is owner/admin (the `admin` permission tier already
//        defined in lib/graphs/auth.ts); everyone else lands 'pending'.
// ═══════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission, roleHasPermission } from '@/lib/graphs/auth';

const SELECT_COLUMNS =
  'id, connection_type, description, address_type, address, port_mode, port_start, port_end, advanced_settings, status, created_by, created_at, approved_by, approved_at';

export async function GET(req: Request) {
  return withRLSContext(() => handleGET(req));
}

async function handleGET(req: Request) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;
  const { workspaceId } = ctx;

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status');

  let query = supabaseRLS
    .from('egress_policies')
    .select(SELECT_COLUMNS)
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false });

  if (status) query = query.eq('status', status);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: 'egress_policies_list_failed', message: error.message }, { status: 500 });

  return NextResponse.json({ policies: data ?? [] });
}

export async function POST(req: Request) {
  return withRLSContext(() => handlePOST(req));
}

async function handlePOST(req: Request) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { workspaceId, userId, role } = ctx;

  let body: any = {};
  try { body = await req.json(); } catch { /* body vacío → validación abajo */ }

  const VALID_CONNECTION_TYPES = new Set(['direct_connection', 'agent_proxy', 'private_link', 'bucket_endpoint']);
  const connectionType = VALID_CONNECTION_TYPES.has(body?.connectionType) ? body.connectionType : 'direct_connection';
  const description = typeof body?.description === 'string' ? body.description.trim() : '';
  const addressType = body?.addressType === 'ip' ? 'ip' : 'dns';
  const address = typeof body?.address === 'string' ? body.address.trim() : '';
  const portMode = body?.portMode === 'range' ? 'range' : 'single';
  const portStart = Number.isFinite(Number(body?.portStart)) ? Math.trunc(Number(body.portStart)) : NaN;
  const portEndRaw = body?.portEnd;
  const portEnd = portMode === 'range' && Number.isFinite(Number(portEndRaw)) ? Math.trunc(Number(portEndRaw)) : null;
  const advancedSettings = body?.advancedSettings && typeof body.advancedSettings === 'object' ? body.advancedSettings : {};

  if (!description) return NextResponse.json({ error: 'bad_request', message: 'description is required' }, { status: 400 });
  if (!address) return NextResponse.json({ error: 'bad_request', message: 'address is required' }, { status: 400 });
  if (!Number.isFinite(portStart) || portStart < 1 || portStart > 65535) {
    return NextResponse.json({ error: 'bad_request', message: 'portStart must be a valid port (1-65535)' }, { status: 400 });
  }
  if (portMode === 'range' && (!portEnd || portEnd < portStart || portEnd > 65535)) {
    return NextResponse.json({ error: 'bad_request', message: 'portEnd must be >= portStart and a valid port' }, { status: 400 });
  }
  if (connectionType === 'agent_proxy' && !String(advancedSettings?.agentName || '').trim()) {
    return NextResponse.json({ error: 'bad_request', message: 'advancedSettings.agentName is required for agent_proxy' }, { status: 400 });
  }

  // Self-approve: owner/admin already hold the `admin` tier, so their own
  // request doesn't need a second reviewer. Everyone else lands 'pending'.
  const selfApprove = roleHasPermission(role, 'admin');
  const now = new Date().toISOString();

  const { data, error } = await supabaseRLS
    .from('egress_policies')
    .insert({
      workspace_id: workspaceId,
      connection_type: connectionType,
      description,
      address_type: addressType,
      address,
      port_mode: portMode,
      port_start: portStart,
      port_end: portMode === 'range' ? portEnd : null,
      advanced_settings: advancedSettings,
      status: selfApprove ? 'approved' : 'pending',
      created_by: userId,
      approved_by: selfApprove ? userId : null,
      approved_at: selfApprove ? now : null,
    })
    .select(SELECT_COLUMNS)
    .single();

  if (error) return NextResponse.json({ error: 'egress_policy_create_failed', message: error.message }, { status: 500 });

  return NextResponse.json({ policy: data }, { status: 201 });
}
