// lib/organization/members/types.ts
//
// Public-safe shape of an organization member as served by
// GET /api/organization/members — merges a Clerk membership
// (role, joined date) with its user record (name, avatar, last sign-in).
// camelCase at the app boundary, same convention as lib/api-keys/types.ts.

export interface PlatformMember {
  /** Clerk organization_membership id — stable React key. */
  membershipId: string;
  /** Clerk user id. */
  userId: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  /** Clerk role key, e.g. `org:admin`. */
  role: string;
  /** ISO 8601. */
  joinedAt: string;
  /** ISO 8601, or `null` if the user has never signed in. */
  lastSignInAt: string | null;
}

/** "Jane Doe" → falls back to the email, then a placeholder. Centralised
 *  so the table and the row actions never disagree on what to call someone. */
export function formatMemberName(m: Pick<PlatformMember, 'firstName' | 'lastName' | 'email'>): string {
  const full = [m.firstName, m.lastName].filter(Boolean).join(' ').trim();
  return full || m.email || 'Unknown user';
}

/** Clerk roles come back as `org:<key>` — strip the prefix and title-case
 *  for display. Mirrors InvitationsSection.tsx's `clerkRoleLabel`. */
export function formatRoleLabel(role: string): string {
  if (!role) return '—';
  const bare = role.startsWith('org:') ? role.slice(4) : role;
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}
