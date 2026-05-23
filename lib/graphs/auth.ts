// lib/graphs/auth.ts
// ═══════════════════════════════════════════════════════════════════
// Centralized authentication + authorization helpers for every
// /api/graphs/** and /api/data-paradigm/** route.
//
// Post-workspaces refactor. Two tiers of context:
//
//   requireSession()      → just Clerk userId. Use when the route
//                           doesn't need workspace scoping (rare).
//   requireWorkspace()    → userId + workspaceId + role. Use on every
//                           route that reads/writes tenant data.
//   requirePermission(x)  → same as requireWorkspace, but also verifies
//                           the role has the `x` permission.
//
// All writes to tenant tables must include `workspace_id` + `created_by`
// from the returned context. RLS will reject otherwise.
//
// Permission model (3 actions × 5 roles):
//
//                │ view │ write │ admin │
//   ─────────────┼──────┼───────┼───────┤
//     owner      │  ✓   │   ✓   │   ✓   │
//     admin      │  ✓   │   ✓   │   ✓   │
//     editor     │  ✓   │   ✓   │       │
//     viewer     │  ✓   │       │       │
//     guest      │  ✓   │       │       │
//
//   view  = SELECT (read any workspace data)
//   write = INSERT/UPDATE/DELETE on data resources
//   admin = manage members, workspace settings, billing
//
// Ownership checks (requireGraph, requireDataset, etc.) are now
// simple visibility checks — they run under RLS (supabaseRLS), so
// "can the current JWT see this row?" is "do they belong to the
// workspace that owns it?". If RLS hides it → 404.
// ═══════════════════════════════════════════════════════════════════

import { auth } from '@clerk/nextjs/server';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import {
  findByPlaintextToken,
  looksLikeApiKey,
  touchLastUsedAt,
  type ApiKey,
} from '@/lib/api-keys';

// ── Types ──────────────────────────────────────────────────────

/**
 * Role vocabulary used by every requirePermission check.
 *
 * The first five are workspace_members.role values (synced from Clerk).
 * `api` is synthetic — assigned to requests authenticated via an
 * `sk_live_*` API key. API-key callers can read + write tenant data
 * but never reach `admin` actions (workspace settings, API key
 * management, billing). The cap is enforced both here (permission
 * matrix below) and at the RLS layer (api_keys table only exposed to
 * owner/admin Clerk users).
 */
export type Role = 'owner' | 'admin' | 'editor' | 'viewer' | 'guest' | 'api';
export type Permission = 'view' | 'write' | 'admin';

type AuthFail = { ok: false; response: NextResponse };
type AuthOkSession = { ok: true; userId: string };
type AuthOkResource = { ok: true };

/**
 * Full workspace-scoped request context. Used by the vast majority
 * of routes — anything that reads or writes tenant data.
 *
 * `authType` discriminates how the caller authenticated:
 *   - `'clerk'` — a logged-in user via Clerk session JWT. `userId` is
 *     the Clerk user id. `clerkOrgId` is populated.
 *   - `'api_key'` — a machine-to-machine call via `Bearer sk_live_…`.
 *     `userId` is the sentinel `api-key:<keyId>` (so audit columns
 *     never hold an empty/null string). `clerkOrgId` is `''`. The
 *     `apiKeyId` field is the UUID of the api_keys row.
 *
 * Routes that need RLS-scoped DB access should call `dbForAuth(ctx)`
 * (in lib/db/supabase-rls.ts) which picks the right client:
 *   - Clerk → supabaseRLS (Clerk JWT injected per query)
 *   - API key → supabaseAdmin (bypass RLS; route MUST filter
 *     explicitly by `workspaceId`)
 */
export interface WorkspaceContext {
  userId: string;      // Clerk user_id (auth.jwt().sub) OR 'api-key:<keyId>'
  workspaceId: string; // Supabase workspaces.id (UUID)
  clerkOrgId: string;  // Clerk org_id (empty string for API key auth)
  role: Role;          // The member's role inside THIS workspace
  authType: 'clerk' | 'api_key';
  apiKeyId: string | null;
}

type AuthOkWorkspace = { ok: true } & WorkspaceContext;

// ── JSON response helpers ──────────────────────────────────────

const JSON_401 = () => NextResponse.json({ error: 'unauthorized' }, { status: 401 });
const JSON_403 = (reason = 'forbidden') => NextResponse.json({ error: reason }, { status: 403 });
const JSON_404 = (resource: string) => NextResponse.json({ error: `${resource}_not_found` }, { status: 404 });
const JSON_400 = (field: string) => NextResponse.json({ error: 'bad_request', message: `${field} is required` }, { status: 400 });

// ── Permission matrix ──────────────────────────────────────────

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner:  ['view', 'write', 'admin'],
  admin:  ['view', 'write', 'admin'],
  editor: ['view', 'write'],
  viewer: ['view'],
  guest:  ['view'],
  // API keys can read + write tenant data but never reach `admin`:
  // creating/revoking other keys, managing members, billing, etc.
  // stays Clerk-admin-only by design.
  api:    ['view', 'write'],
} as const;

export function roleHasPermission(role: Role, action: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(action) ?? false;
}

// ── requireSession — session-only, no workspace context ────────
// Only for routes that don't touch tenant data (rare). Most routes
// should use requireWorkspace instead.

export async function requireSession(): Promise<AuthOkSession | AuthFail> {
  const { userId } = await auth();
  if (!userId) return { ok: false, response: JSON_401() };
  return { ok: true, userId };
}

// ── API key auth (dual-auth fast path) ─────────────────────────

/**
 * Parse `Authorization: Bearer <token>` from the request. Returns the
 * raw token string or `null` if the header is missing/malformed.
 */
async function readBearerToken(): Promise<string | null> {
  try {
    const hdrs = await headers();
    const value = hdrs.get('authorization');
    if (!value) return null;
    const match = value.match(/^Bearer\s+(.+)$/i);
    return match ? match[1]!.trim() : null;
  } catch {
    // headers() throws outside request scope — never our path here, but
    // be defensive so a misuse falls through to the Clerk path cleanly.
    return null;
  }
}

/**
 * Try to resolve an API-key Authorization header into a workspace
 * context. Returns:
 *   - WorkspaceContext on a valid, non-revoked key
 *   - { unauthorized: true } when the header LOOKS like an API key
 *     (`sk_live_…`) but resolution fails — caller MUST 401, NOT
 *     fall through to Clerk (the caller explicitly chose API key
 *     and a fallback would be confusing semantics).
 *   - null when no API-key header is present — fall through to Clerk.
 */
async function tryApiKeyAuth(): Promise<
  | WorkspaceContext
  | { unauthorized: true }
  | null
> {
  const token = await readBearerToken();
  if (!token || !looksLikeApiKey(token)) return null;

  let key: ApiKey | null;
  try {
    key = await findByPlaintextToken(supabaseAdmin, token);
  } catch {
    // DB hiccup on the lookup — fail closed.
    return { unauthorized: true };
  }
  if (!key) return { unauthorized: true };

  // Fire-and-forget: stamp last_used_at without blocking the request.
  // Service-layer swallows errors internally.
  void touchLastUsedAt(supabaseAdmin, key.id);

  return {
    userId: `api-key:${key.id}`,
    workspaceId: key.workspaceId,
    clerkOrgId: '',
    role: 'api',
    authType: 'api_key',
    apiKeyId: key.id,
  };
}


// ── requireWorkspace — session + active workspace + role ────────

/**
 * Gets the full workspace context for the caller, accepting EITHER:
 *   - An `Authorization: Bearer sk_live_…` header (API key auth), OR
 *   - A Clerk session with an active workspace (org_id claim).
 *
 * API key resolution happens FIRST as a fast path — no Clerk roundtrip
 * for machine-to-machine calls. If the header looks like an API key
 * but resolution fails (unknown / revoked), the caller is 401'd
 * immediately rather than falling through to Clerk; otherwise the
 * error UX is confusing ("Bearer xxx → unauthorized via Clerk?").
 *
 * Clerk path is unchanged from pre-Phase-3: JWT → workspace_members
 * lookup → role via supabaseAdmin (service role).
 */
export async function requireWorkspace(): Promise<AuthOkWorkspace | AuthFail> {
  const apiKeyResult = await tryApiKeyAuth();
  if (apiKeyResult !== null) {
    if ('unauthorized' in apiKeyResult) {
      return { ok: false, response: JSON_401() };
    }
    return { ok: true, ...apiKeyResult };
  }

  // ── Clerk JWT path (unchanged) ───────────────────────────────
  const { userId, orgId } = await auth();

  if (!userId) return { ok: false, response: JSON_401() };
  if (!orgId) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'no_active_workspace', message: 'Select or create a workspace to continue.' },
        { status: 403 },
      ),
    };
  }

  // Single query with join: pull workspace + role in one roundtrip
  const { data, error } = await supabaseAdmin
    .from('workspace_members')
    .select('role, workspaces!inner(id, clerk_org_id)')
    .eq('user_id', userId)
    .eq('workspaces.clerk_org_id', orgId)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'workspace_lookup_failed', message: error.message },
        { status: 500 },
      ),
    };
  }
  if (!data) {
    // Race between Clerk invite-accept and our webhook: Clerk says the
    // user belongs to this org, but workspace_members doesn't yet. Try
    // to self-heal by asking Clerk directly and upserting the row.
    const { syncPendingMembership } = await import('./workspace-sync');
    const healed = await syncPendingMembership(userId, orgId);
    if (healed) {
      return {
        ok: true,
        userId,
        workspaceId: healed.workspaceId,
        clerkOrgId: orgId,
        role: healed.role as Role,
        authType: 'clerk',
        apiKeyId: null,
      };
    }
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'not_a_member', message: 'You are not a member of this workspace.' },
        { status: 403 },
      ),
    };
  }

  const ws = data.workspaces as unknown as { id: string; clerk_org_id: string };
  return {
    ok: true,
    userId,
    workspaceId: ws.id,
    clerkOrgId: orgId,
    role: data.role as Role,
    authType: 'clerk',
    apiKeyId: null,
  };
}

// ── requirePermission — workspace context + role guard ────────

/**
 * Shorthand for "get workspace context AND verify the role has this
 * permission". If the role doesn't match, 403.
 *
 *   const ctx = await requirePermission('write');
 *   if (!ctx.ok) return ctx.response;
 *   const { userId, workspaceId } = ctx;
 *
 *   // Now the caller is guaranteed to be a writer+ in this workspace.
 *   await supabaseRLS.from('datasets').insert({
 *     workspace_id: ctx.workspaceId,
 *     created_by:   ctx.userId,
 *     ...
 *   });
 */
export async function requirePermission(action: Permission): Promise<AuthOkWorkspace | AuthFail> {
  const ctx = await requireWorkspace();
  if (!ctx.ok) return ctx;
  if (!roleHasPermission(ctx.role, action)) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: 'insufficient_role',
          message: `Role '${ctx.role}' cannot '${action}' in this workspace.`,
          role: ctx.role,
          requiredAction: action,
        },
        { status: 403 },
      ),
    };
  }
  return ctx;
}

// ── Resource visibility checks — "does RLS let me see this?" ────
// Under workspace-based RLS, "ownership" collapses into "can I see it?"
// If the row belongs to a workspace the caller is a member of, RLS
// returns it. If not, RLS hides it → we return 404.

interface VisibilitySpec {
  table: string;
  idColumn: string;
  resourceName: string;
}

async function verifyVisibility(
  resourceId: string | null | undefined,
  spec: VisibilitySpec,
): Promise<AuthOkResource | AuthFail> {
  if (!resourceId || typeof resourceId !== 'string') {
    return { ok: false, response: JSON_400(spec.resourceName) };
  }
  const { data, error } = await supabaseRLS
    .from(spec.table)
    .select('id')
    .eq(spec.idColumn, resourceId)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'visibility_check_failed', message: error.message },
        { status: 500 },
      ),
    };
  }
  if (!data) return { ok: false, response: JSON_404(spec.resourceName) };
  return { ok: true };
}

// ── Public ownership helpers — signatures unchanged for compat ──

export async function requireGraph(
  _userId: string,
  graphId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  return verifyVisibility(graphId, {
    table: 'graph_explorer',
    idColumn: 'graph_id',
    resourceName: 'graph',
  });
}

export async function requireDataset(
  _userId: string,
  datasetId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  return verifyVisibility(datasetId, {
    table: 'datasets',
    idColumn: 'id',
    resourceName: 'dataset',
  });
}

export async function requireCatalog(
  _userId: string,
  catalogId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  return verifyVisibility(catalogId, {
    table: 'graph_catalogs',
    idColumn: 'id',
    resourceName: 'catalog',
  });
}

export async function requireCredential(
  _userId: string,
  credentialId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  return verifyVisibility(credentialId, {
    table: 'user_credentials',
    idColumn: 'id',
    resourceName: 'credential',
  });
}

export async function requireProjectFile(
  _userId: string,
  fileId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  return verifyVisibility(fileId, {
    table: 'project_files',
    idColumn: 'id',
    resourceName: 'project_file',
  });
}

export async function requireApiConnection(
  _userId: string,
  connectionId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  return verifyVisibility(connectionId, {
    table: 'api_connections',
    idColumn: 'id',
    resourceName: 'api_connection',
  });
}

// ── Composed helper (legacy signature, kept for backwards compat) ──

export async function requireGraphSession(
  graphId: string | null | undefined,
): Promise<AuthOkResource | AuthFail> {
  const ctx = await requireWorkspace();
  if (!ctx.ok) return { ok: false, response: ctx.response };
  return requireGraph(ctx.userId, graphId);
}
