// app/api/organization/members/route.ts
/**
 * GET  /api/organization/members — the current organization's roster,
 * merging Clerk's membership list (role, joined date) with a bulk user
 * lookup (name, avatar, last sign-in) so the Users & Roles screen doesn't
 * do N follow-up requests. `view` permission — every workspace member can
 * see who else is in the workspace.
 *
 * POST /api/organization/members — "Create user": creates a Clerk user
 * directly with a generated password and adds it to the organization with
 * an immediate (non-pending) membership. Distinct from the invite flow
 * (organization.inviteMember, browser SDK, email-first, InviteUserModal.tsx)
 * — this one never sends an email; the caller is handed the temporary
 * password once, to deliver out of band. `admin` permission, same tier as
 * role-change/remove in [userId]/route.ts.
 */

import { randomBytes } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import supabaseAdmin from '@/lib/db/client';
import { apiLogger } from '@/lib/logger';
import {
  listOrganizationMemberships,
  getUsersByIds,
  createUser,
  createOrganizationMembership,
  type ClerkApiError,
} from '@/lib/clerk/backend-api';
import type { PlatformMember } from '@/lib/organization/members/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Mirrors [userId]/route.ts's VALID_CLERK_ROLES / clerkRoleToAppRole —
// intentionally duplicated (see that file's comment): both call sites must
// stay aligned, and a shared extraction would be a single-line import for
// two small pieces of logic.
const VALID_CLERK_ROLES = new Set(['org:admin', 'org:member', 'org:editor', 'org:viewer', 'org:guest']);

type AppRole = 'admin' | 'editor' | 'viewer' | 'guest';

function clerkRoleToAppRole(clerkRole: string): AppRole {
  const bare = clerkRole.startsWith('org:') ? clerkRole.slice(4) : clerkRole;
  switch (bare) {
    case 'admin':  return 'admin';
    case 'editor': return 'editor';
    case 'viewer': return 'viewer';
    case 'guest':  return 'guest';
    case 'member': return 'viewer';
    default:       return 'viewer';
  }
}

// 20 chars from a mixed alphabet (no ambiguous 0/O/1/l/I) — random-generated,
// so complexity/breach-list checks are moot; length carries the entropy
// (~119 bits). Shown to the admin exactly once, same show-once discipline
// as lib/api-keys/crypto.ts's plaintext token.
const PASSWORD_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%^&*';

function generateTemporaryPassword(): string {
  const bytes = randomBytes(20);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += PASSWORD_ALPHABET[bytes[i]! % PASSWORD_ALPHABET.length];
  }
  return out;
}

export async function GET() {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  // API-key auth has no Clerk org attached — nothing to list.
  if (!ctx.clerkOrgId) {
    return NextResponse.json({ members: [] satisfies PlatformMember[] });
  }

  try {
    const memberships = await listOrganizationMemberships(ctx.clerkOrgId);
    const users = await getUsersByIds(memberships.map((m) => m.public_user_data.user_id));
    const userById = new Map(users.map((u) => [u.id, u]));

    const members: PlatformMember[] = memberships.map((m) => {
      const user = userById.get(m.public_user_data.user_id);
      return {
        membershipId: m.id,
        userId: m.public_user_data.user_id,
        email: m.public_user_data.identifier ?? null,
        firstName: m.public_user_data.first_name ?? user?.first_name ?? null,
        lastName: m.public_user_data.last_name ?? user?.last_name ?? null,
        imageUrl: m.public_user_data.image_url ?? user?.image_url ?? null,
        role: m.role,
        joinedAt: new Date(m.created_at).toISOString(),
        lastSignInAt: user?.last_sign_in_at ? new Date(user.last_sign_in_at).toISOString() : null,
      };
    });

    return NextResponse.json({ members }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to load members', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}

interface CreateBody {
  email?: string;
  firstName?: string;
  lastName?: string;
  role?: string;
}

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;
  if (!ctx.clerkOrgId) {
    return NextResponse.json({ error: 'no_active_organization' }, { status: 400 });
  }

  let body: CreateBody;
  try { body = (await req.json()) as CreateBody; }
  catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || !email.includes('@')) {
    return NextResponse.json({ error: 'invalid_email', message: 'A valid email address is required.' }, { status: 400 });
  }
  const role = typeof body.role === 'string' ? body.role : '';
  if (!VALID_CLERK_ROLES.has(role)) {
    return NextResponse.json(
      { error: 'invalid_role', message: `role must be one of ${[...VALID_CLERK_ROLES].join(', ')}` },
      { status: 400 },
    );
  }
  const firstName = typeof body.firstName === 'string' ? body.firstName.trim() : '';
  const lastName = typeof body.lastName === 'string' ? body.lastName.trim() : '';

  const temporaryPassword = generateTemporaryPassword();

  let user: Awaited<ReturnType<typeof createUser>>;
  try {
    user = await createUser({ emailAddress: email, password: temporaryPassword, firstName, lastName });
  } catch (err) {
    const e = err as ClerkApiError;
    apiLogger.warn({ orgId: ctx.clerkOrgId, callerId: ctx.userId, email, err: e.message, status: e.status }, '[api/organization/members] create user failed');
    return NextResponse.json(
      { error: 'clerk_create_user_failed', message: e.message || 'Failed to create user' },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }

  let membership: Awaited<ReturnType<typeof createOrganizationMembership>>;
  try {
    membership = await createOrganizationMembership(ctx.clerkOrgId, user.id, role);
  } catch (err) {
    const e = err as ClerkApiError;
    apiLogger.warn({ orgId: ctx.clerkOrgId, callerId: ctx.userId, userId: user.id, err: e.message, status: e.status }, '[api/organization/members] create membership failed');
    // The Clerk user now exists without a membership here — orphaned but
    // harmless (not a member of any workspace we manage); surface the
    // failure rather than silently leaving the caller without a role.
    return NextResponse.json(
      { error: 'clerk_create_membership_failed', message: e.message || 'User was created but could not be added to this workspace' },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }

  const appRole = clerkRoleToAppRole(role);
  const { error: dbErr } = await supabaseAdmin.from('workspace_members').insert({
    workspace_id: ctx.workspaceId,
    user_id: user.id,
    role: appRole,
    invited_by: ctx.userId,
    invited_at: new Date().toISOString(),
    joined_at: new Date().toISOString(),
  });
  if (dbErr) {
    apiLogger.warn({ orgId: ctx.clerkOrgId, callerId: ctx.userId, userId: user.id, err: dbErr.message }, '[api/organization/members] clerk created but supabase write-through failed — webhook will reconcile');
  }

  apiLogger.info({ orgId: ctx.clerkOrgId, callerId: ctx.userId, userId: user.id, role }, '[api/organization/members] user created');

  const member: PlatformMember = {
    membershipId: membership.id,
    userId: user.id,
    email,
    firstName: firstName || null,
    lastName: lastName || null,
    imageUrl: user.image_url ?? null,
    role,
    joinedAt: new Date(membership.created_at).toISOString(),
    lastSignInAt: null,
  };

  return NextResponse.json({ member, temporaryPassword }, { status: 201 });
}
