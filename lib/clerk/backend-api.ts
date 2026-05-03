// lib/clerk/backend-api.ts
/**
 * Thin wrapper over the Clerk Backend REST API for resources that aren't
 * exposed by the `@clerk/backend` SDK — notably instance-level
 * organization roles and permissions.
 *
 * Auth: every call sends `Authorization: Bearer ${CLERK_SECRET_KEY}`.
 * The secret MUST remain server-side — never call these helpers from
 * client components.
 *
 * Docs: https://clerk.com/docs/reference/backend-api
 */

const CLERK_API_BASE = process.env.CLERK_API_URL ?? 'https://api.clerk.com/v1';

function authHeaders(): Record<string, string> {
  const key = process.env.CLERK_SECRET_KEY;
  if (!key) throw new Error('CLERK_SECRET_KEY is not set');
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
}

export interface ClerkApiError {
  status: number;
  message: string;
  errors?: unknown;
}

async function clerkFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${CLERK_API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...(init.headers ?? {}) },
    cache: 'no-store',
  });
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }

  if (!res.ok) {
    const err: ClerkApiError = {
      status: res.status,
      message: body?.errors?.[0]?.long_message
        || body?.errors?.[0]?.message
        || body?.message
        || `Clerk API ${res.status}`,
      errors: body?.errors,
    };
    throw err;
  }
  return body as T;
}

// ── Organization roles ──────────────────────────────────────────────

export interface ClerkRole {
  id: string;
  key: string;
  name: string;
  description: string | null;
  is_creator_eligible: boolean;
  permissions: ClerkPermission[];
  created_at?: number;
  updated_at?: number;
}

export interface ClerkPermission {
  id: string;
  key: string;
  name: string;
  description: string | null;
  type: 'system' | 'user';
}

interface Paginated<T> { data: T[]; total_count: number; }

export async function listRoles(): Promise<ClerkRole[]> {
  const res = await clerkFetch<Paginated<ClerkRole>>('/organization_roles?limit=100');
  return res.data ?? [];
}

export async function createRole(input: {
  name: string;
  key: string;
  description?: string;
  permissions: string[]; // array of permission keys
}): Promise<ClerkRole> {
  return clerkFetch<ClerkRole>('/organization_roles', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateRole(roleId: string, input: {
  name?: string;
  description?: string;
  permissions?: string[];
}): Promise<ClerkRole> {
  return clerkFetch<ClerkRole>(`/organization_roles/${encodeURIComponent(roleId)}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteRole(roleId: string): Promise<void> {
  await clerkFetch(`/organization_roles/${encodeURIComponent(roleId)}`, {
    method: 'DELETE',
  });
}

// ── Organization permissions ────────────────────────────────────────

export async function listPermissions(): Promise<ClerkPermission[]> {
  const res = await clerkFetch<Paginated<ClerkPermission>>('/organization_permissions?limit=200');
  return res.data ?? [];
}

// ── Organization invitations ────────────────────────────────────────
//
// Clerk signs every invitation with a JWT ticket and returns a full URL
// ready to be sent to the invitee. The sign-in / sign-up widget reads
// `__clerk_ticket` from the URL and binds the resulting membership to
// the role encoded in the ticket. Same semantics whether the URL was
// delivered by Clerk's email pipeline or by the admin copy-pasting it
// into Slack/WhatsApp — the ticket enforces email + role + org.

export interface ClerkOrganizationInvitation {
  id: string;
  organization_id: string;
  email_address: string;
  role: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  public_metadata?: Record<string, unknown>;
  /** Full sign-up URL with the __clerk_ticket query param — share this. */
  url?: string;
  created_at: number;
  updated_at: number;
}

export async function getOrganizationInvitation(
  organizationId: string,
  invitationId: string,
): Promise<ClerkOrganizationInvitation> {
  return clerkFetch<ClerkOrganizationInvitation>(
    `/organizations/${encodeURIComponent(organizationId)}/invitations/${encodeURIComponent(invitationId)}`,
  );
}

/**
 * List invitations for an organization with status filters. Used by the
 * webhook to cross-reference a newly-created membership against the
 * pending/accepted invitation for that email.
 */
export async function listOrganizationInvitations(
  organizationId: string,
  statuses: Array<ClerkOrganizationInvitation['status']> = ['pending', 'accepted'],
): Promise<ClerkOrganizationInvitation[]> {
  const query = statuses.map((s) => `status=${encodeURIComponent(s)}`).join('&');
  const res = await clerkFetch<Paginated<ClerkOrganizationInvitation>>(
    `/organizations/${encodeURIComponent(organizationId)}/invitations?limit=100&${query}`,
  );
  return res.data ?? [];
}

// ── User lookups ────────────────────────────────────────────────────

export interface ClerkUserEmail {
  id: string;
  email_address: string;
  verification?: { status: string } | null;
}

export interface ClerkUser {
  id: string;
  primary_email_address_id: string | null;
  email_addresses: ClerkUserEmail[];
}

export async function getUser(userId: string): Promise<ClerkUser> {
  return clerkFetch<ClerkUser>(`/users/${encodeURIComponent(userId)}`);
}

/** Convenience: the user's verified primary email (lowercased). */
export async function getPrimaryEmail(userId: string): Promise<string | null> {
  const u = await getUser(userId);
  const primary = u.email_addresses.find((e) => e.id === u.primary_email_address_id)
    ?? u.email_addresses[0];
  return primary?.email_address?.toLowerCase() ?? null;
}

export async function revokeOrganizationMembership(
  organizationId: string,
  userId: string,
): Promise<void> {
  await clerkFetch(
    `/organizations/${encodeURIComponent(organizationId)}/memberships/${encodeURIComponent(userId)}`,
    { method: 'DELETE' },
  );
}

export interface ClerkOrganizationMembership {
  id: string;
  role: string;
  public_user_data: { user_id: string };
  organization: { id: string };
  created_at: number;
  updated_at: number;
}

/**
 * PATCH a member's role. Used by backend endpoints that update roles with
 * server auth instead of the browser SDK — the browser SDK's
 * `membership.update()` has been observed to resolve "success" without
 * emitting the underlying PATCH in some Dev-instance configurations.
 */
export async function updateOrganizationMembership(
  organizationId: string,
  userId: string,
  input: { role: string },
): Promise<ClerkOrganizationMembership> {
  return clerkFetch<ClerkOrganizationMembership>(
    `/organizations/${encodeURIComponent(organizationId)}/memberships/${encodeURIComponent(userId)}`,
    { method: 'PATCH', body: JSON.stringify(input) },
  );
}

// ── Organization mutation ───────────────────────────────────────────

export interface ClerkOrganization {
  id: string;
  name: string;
  slug: string;
  created_by: string;
  public_metadata?: Record<string, unknown>;
}

/**
 * PATCH an organization. Used by the webhook to normalize auto-generated
 * slugs (strip Snowflake suffix) so per-workspace subdomains stay short
 * and human-readable.
 *
 * Throws `ClerkApiError` on failure. Callers that care about slug
 * collisions should match on `status === 422` with a message mentioning
 * `slug` + `taken/exist`.
 */
export async function updateOrganization(
  organizationId: string,
  input: { slug?: string; name?: string; public_metadata?: Record<string, unknown> },
): Promise<ClerkOrganization> {
  return clerkFetch<ClerkOrganization>(
    `/organizations/${encodeURIComponent(organizationId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
  );
}
