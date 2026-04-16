// lib/workspace/tenant-check.ts
/**
 * Middleware-level tenant boundary for `/api/*`.
 *
 * The middleware runs this check on every API request (outside the public
 * whitelist). It enforces that:
 *
 *   (a) the caller is authenticated AND has an active org on their Clerk
 *       session,
 *   (b) the request carries an `x-workspace-slug` header (injected by
 *       WorkspaceFetchProvider on the client), and
 *   (c) that slug resolves — in Supabase — to the same `clerk_org_id` the
 *       session currently holds.
 *
 * The upshot: individual handlers DO NOT need to call `requireWorkspace`
 * themselves. They can read `auth().orgId` directly and trust it — the
 * boundary has already been enforced one layer up. This gives us
 * default-deny tenant isolation with zero touch to the ~80 route files.
 *
 * Performance:
 *   - Every check consults an in-process Map cache (`slug → orgId`) with a
 *     60s TTL. The Supabase lookup happens at most once per slug per cold
 *     serverless instance.
 *   - A stale mapping is benign: slugs only change on rename, and on rename
 *     the *new* slug isn't cached yet, so the worst case is the *old* slug
 *     keeps working for up to TTL after a rename. No correctness issue
 *     because the old slug IS still a valid ID for the same org during that
 *     window.
 *
 * Edge compatibility:
 *   - `supabaseAdmin` uses the Fetch API — works on edge, workerd, and node
 *     runtimes. No Node-specific imports here.
 */

import supabaseAdmin from '@/lib/db/client';

export const WORKSPACE_SLUG_HEADER = 'x-workspace-slug';

/**
 * Routes exempt from tenant enforcement — callers don't have (or shouldn't
 * need) a workspace context. Extend carefully: anything added here is
 * trusting its own identity verification (webhook signatures, OAuth state,
 * etc.).
 *
 * Matched as path prefixes (exact match or followed by `/` or query).
 */
const WHITELIST_PREFIXES: readonly string[] = [
  '/api/clerk-webhook',
  '/api/health',
  '/api/metrics',
  '/api/integrations/microsoft/callback',
  '/api/integrations/microsoft/webhooks/listener',
  '/api/webhook-test',
] as const;

export function isTenantExemptPath(pathname: string): boolean {
  for (const prefix of WHITELIST_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(prefix + '/')) return true;
  }
  return false;
}

// ── Slug → orgId resolver with in-process cache ──────────────────────

interface CacheEntry {
  orgId: string | null; // null means "slug does not exist"
  expiresAt: number;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

async function resolveSlugToOrgIdCached(slug: string): Promise<string | null> {
  const now = Date.now();
  const hit = cache.get(slug);
  if (hit && hit.expiresAt > now) return hit.orgId;

  const { data } = await supabaseAdmin
    .from('workspaces')
    .select('clerk_org_id')
    .eq('slug', slug)
    .is('deleted_at', null)
    .maybeSingle();

  const orgId = data?.clerk_org_id ?? null;
  // Cache "not found" with a shorter TTL so a freshly-created workspace
  // doesn't have to wait a full minute to be reachable.
  const ttl = orgId ? CACHE_TTL_MS : 5_000;
  cache.set(slug, { orgId, expiresAt: now + ttl });
  return orgId;
}

// ── Public API used by the middleware ────────────────────────────────

export type TenantCheckResult =
  | { ok: true }
  | { ok: false; status: number; code: string; message?: string };

/**
 * Validate the request carries a workspace-slug header that matches the
 * authenticated session's active org. Call from middleware on every
 * non-exempt `/api/*` request.
 *
 * The `sessionOrgId` comes from `auth().orgId` on the Clerk session; pass
 * it in rather than reading Clerk a second time so we keep this function
 * runtime-agnostic and easy to test.
 */
export async function checkTenantHeader(
  headers: Headers,
  sessionOrgId: string | null | undefined,
): Promise<TenantCheckResult> {
  if (!sessionOrgId) {
    return { ok: false, status: 400, code: 'no_active_org' };
  }

  const slug = headers.get(WORKSPACE_SLUG_HEADER);
  if (!slug) {
    return {
      ok: false,
      status: 400,
      code: 'missing_workspace_slug',
      message: `Tenant-scoped /api/* requests must send an '${WORKSPACE_SLUG_HEADER}' header.`,
    };
  }

  const expected = await resolveSlugToOrgIdCached(slug);
  if (!expected) {
    return { ok: false, status: 404, code: 'workspace_not_found' };
  }
  if (expected !== sessionOrgId) {
    return {
      ok: false,
      status: 403,
      code: 'slug_org_mismatch',
      message:
        'The workspace in the URL does not match your active session. ' +
        'Refresh or switch workspaces and try again.',
    };
  }

  return { ok: true };
}
