// app/api/organization/invitations/[invitationId]/link/route.ts
/**
 * GET /api/organization/invitations/:invitationId/link
 *
 * Returns the signed sign-up URL for a pending invitation, so the admin
 * can copy/share it out-of-band when Clerk's email pipeline fails to
 * deliver (a well-known dev-instance quirk + frequent corporate SMTP
 * filter behaviour).
 *
 * Semantics:
 *   · The returned URL is EXACTLY what Clerk would have emailed — same
 *     JWT ticket, same email binding, same role. Sharing it is not a
 *     new security surface; the ticket verifies the recipient's email
 *     when they sign up, so Alice can't use Bob's link.
 *   · Works only for invitations in the admin's own workspace (Clerk
 *     org_id from requirePermission is scoped to the ticket lookup).
 *   · Only admins can read invitation links — `requirePermission('admin')`
 *     enforces this.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { getOrganizationInvitation, type ClerkApiError } from '@/lib/clerk/backend-api';

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ invitationId: string }> },
) {
  const ctx = await requirePermission('admin');
  if (!ctx.ok) return ctx.response;

  const { invitationId } = await params;
  if (!invitationId) {
    return NextResponse.json({ error: 'invitationId required' }, { status: 400 });
  }

  try {
    const invitation = await getOrganizationInvitation(ctx.clerkOrgId, invitationId);

    if (invitation.status !== 'pending') {
      return NextResponse.json(
        { error: `invitation is ${invitation.status}, link is no longer valid` },
        { status: 409 },
      );
    }

    if (!invitation.url) {
      // Should never happen for a pending invitation — Clerk always returns
      // the url. Surface defensively rather than crashing the UI.
      return NextResponse.json(
        { error: 'Clerk did not return an invite URL for this invitation' },
        { status: 500 },
      );
    }

    return NextResponse.json(
      {
        url: invitation.url,
        emailAddress: invitation.email_address,
        role: invitation.role,
        expiresHint: '30 days from creation (Clerk default)',
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const e = err as ClerkApiError;
    return NextResponse.json(
      { error: e.message || 'Failed to load invitation link', status: e.status ?? 500 },
      { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500 },
    );
  }
}
