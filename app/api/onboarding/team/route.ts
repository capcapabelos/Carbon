// app/api/onboarding/team/route.ts
/**
 * Team Management API — Invites & Members
 * 
 * POST   /api/onboarding/team/invite   → Send invite(s)
 * POST   /api/onboarding/team/accept   → Accept invite by token
 * GET    /api/onboarding/team           → List members
 * DELETE /api/onboarding/team/:userId   → Remove member
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

// ── GET: List team members ──
export async function GET(request: NextRequest) {
  const userId = request.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Find tenant
  const { data: tenant } = await supabase
    .from('tenants')
    .select('id')
    .eq('owner_user_id', userId)
    .limit(1)
    .single();

  if (!tenant) {
    return NextResponse.json({ error: 'No tenant found' }, { status: 404 });
  }

  // Get members
  const { data: members } = await supabase
    .from('tenant_members')
    .select('*')
    .eq('tenant_id', tenant.id)
    .order('joined_at', { ascending: true });

  // Get pending invites
  const { data: invites } = await supabase
    .from('tenant_invites')
    .select('*')
    .eq('tenant_id', tenant.id)
    .is('accepted_at', null)
    .gt('expires_at', new Date().toISOString());

  return NextResponse.json({
    tenant_id: tenant.id,
    members: members || [],
    pending_invites: invites || [],
  });
}

// ── POST: Invite or accept ──
export async function POST(request: NextRequest) {
  const userId = request.headers.get('X-User-Id');
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await request.json();

  // ── Accept invite by token ──
  if (body.action === 'accept' && body.token) {
    const { data: invite } = await supabase
      .from('tenant_invites')
      .select('*')
      .eq('token', body.token)
      .is('accepted_at', null)
      .gt('expires_at', new Date().toISOString())
      .single();

    if (!invite) {
      return NextResponse.json({ error: 'Invalid or expired invite' }, { status: 404 });
    }

    // Create membership
    const { error: memberError } = await supabase
      .from('tenant_members')
      .upsert({
        tenant_id: invite.tenant_id,
        user_id: userId,
        role: invite.role,
        invited_by: invite.invited_by,
        invited_at: invite.created_at,
        joined_at: new Date().toISOString(),
      }, { onConflict: 'tenant_id,user_id' });

    if (memberError) {
      return NextResponse.json({ error: memberError.message }, { status: 500 });
    }

    // Mark invite as accepted
    await supabase
      .from('tenant_invites')
      .update({ accepted_at: new Date().toISOString() })
      .eq('id', invite.id);

    // Log event
    await supabase.from('onboarding_events').insert({
      tenant_id: invite.tenant_id,
      user_id: userId,
      event_type: 'invite_accepted',
      event_data: { role: invite.role, invited_by: invite.invited_by },
    });

    return NextResponse.json({ success: true, tenant_id: invite.tenant_id, role: invite.role });
  }

  // ── Send invites ──
  if (body.action === 'invite' && body.emails) {
    // Verify caller is owner or admin
    const { data: tenant } = await supabase
      .from('tenants')
      .select('id, name, segment, onboarding_profile')
      .eq('owner_user_id', userId)
      .limit(1)
      .single();

    if (!tenant) {
      // Check if admin
      const { data: membership } = await supabase
        .from('tenant_members')
        .select('tenant_id, role')
        .eq('user_id', userId)
        .in('role', ['owner', 'admin'])
        .limit(1)
        .single();

      if (!membership) {
        return NextResponse.json({ error: 'Not authorized to invite' }, { status: 403 });
      }
    }

    const tenantId = tenant?.id;
    const emails: string[] = body.emails;
    const role: string = body.role || 'editor';

    if (!tenantId || !emails.length) {
      return NextResponse.json({ error: 'Missing tenant or emails' }, { status: 400 });
    }

    const created = [];
    for (const email of emails.slice(0, 50)) { // Max 50 invites at once
      const { data: invite, error } = await supabase
        .from('tenant_invites')
        .insert({
          tenant_id: tenantId,
          email: email.toLowerCase().trim(),
          role,
          invited_by: userId,
        })
        .select()
        .single();

      if (!error && invite) {
        created.push(invite);

        // TODO: Send actual email with invite link
        // For now just create the invite record
      }
    }

    // Log event
    await supabase.from('onboarding_events').insert({
      tenant_id: tenantId,
      user_id: userId,
      event_type: 'invites_sent',
      event_data: { count: created.length, role },
    });

    // Check if we should mark team_invited milestone
    if (created.length > 0 && tenant) {
      const profile = tenant.onboarding_profile;
      if (!profile.milestones.team_invited) {
        const updatedProfile = {
          ...profile,
          milestones: { ...profile.milestones, team_invited: true },
        };
        await supabase
          .from('tenants')
          .update({ onboarding_profile: updatedProfile, updated_at: new Date().toISOString() })
          .eq('id', tenantId);
      }
    }

    return NextResponse.json({ invites: created, count: created.length }, { status: 201 });
  }

  return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
}