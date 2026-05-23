// lib/api-keys/service.ts
//
// CRUD + lookup for api_keys, organised so the auth middleware (Phase 3)
// and the management routes (Phase 2) consume the same primitives.
//
// Auth model:
//   - Management ops (create / list / revoke) MUST be called with the
//     RLS-scoped client (`supabaseRLS`). RLS guarantees only owner/admin
//     of the workspace see anything (see migration 20260524).
//   - `findByPlaintextToken` MUST be called with the service-role
//     client (`supabaseAdmin`). The caller of /api/ml/predict has no
//     Clerk JWT, so the SELECT policy would reject. Documented at the
//     function level.
//
// Naming:
//   - DB columns are snake_case; the public ApiKey type is camelCase;
//     `rowToApiKey` translates. Same convention as lib/ml/registry.

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  ApiKeyError,
  ApiKeyLimitReachedError,
  ApiKeyNameInvalidError,
  ApiKeyNotFoundError,
} from './errors';
import {
  generateApiKey,
  hashToken,
  looksLikeApiKey,
  verifyToken,
} from './crypto';
import type { ApiKey, ApiKeyScope, CreateApiKeyResult } from './types';

// ──────────────────────────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────────────────────────

/** Per-workspace cap on active (non-revoked) keys. Anti-enumeration
 *  + sanity bound. Raised in Phase 6 if a real customer asks. */
export const API_KEYS_PER_WORKSPACE_MAX = 25;

/** Min/max length of the human-readable `name` field (matches the
 *  CHECK constraint `api_keys_name_size` in the migration). */
const NAME_MIN_LENGTH = 1;
const NAME_MAX_LENGTH = 100;

const COLS =
  'id, workspace_id, name, prefix, last4, scopes, created_by, created_at, last_used_at, revoked_at';

// ──────────────────────────────────────────────────────────────────
// Row mapper (snake_case DB → camelCase app)
// ──────────────────────────────────────────────────────────────────

interface ApiKeyRow {
  id: string;
  workspace_id: string;
  name: string;
  prefix: string;
  last4: string;
  scopes: unknown;
  created_by: string | null;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

function rowToApiKey(row: ApiKeyRow): ApiKey {
  const scopes: ApiKeyScope[] = Array.isArray(row.scopes)
    ? row.scopes.filter((s): s is string => typeof s === 'string')
    : ['*'];
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    prefix: row.prefix,
    last4: row.last4,
    scopes,
    createdBy: row.created_by,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  };
}

// ──────────────────────────────────────────────────────────────────
// Validation
// ──────────────────────────────────────────────────────────────────

function assertValidName(name: string): void {
  if (typeof name !== 'string') {
    throw new ApiKeyNameInvalidError('must be a string');
  }
  const trimmed = name.trim();
  if (trimmed.length < NAME_MIN_LENGTH) {
    throw new ApiKeyNameInvalidError('must be non-empty after trim');
  }
  if (trimmed.length > NAME_MAX_LENGTH) {
    throw new ApiKeyNameInvalidError(`must be ≤ ${NAME_MAX_LENGTH} chars`);
  }
}

// ──────────────────────────────────────────────────────────────────
// createApiKey
// ──────────────────────────────────────────────────────────────────

export interface CreateApiKeyInput {
  workspaceId: string;
  name: string;
  createdBy?: string | null;
}

/** Create a new active key for the workspace. The plaintext `token`
 *  in the result is the ONLY moment it leaves the crypto module —
 *  caller surfaces it to the user once and drops it. */
export async function createApiKey(
  db: SupabaseClient,
  input: CreateApiKeyInput,
): Promise<CreateApiKeyResult> {
  assertValidName(input.name);

  // ── Cap check ────────────────────────────────────────────────
  // RLS scopes this SELECT to the caller's workspaces, so the count
  // can't exceed what the caller is allowed to see. We still pass
  // workspaceId explicitly to anchor the check to the requested
  // workspace (defence in depth — a user belonging to multiple
  // workspaces shouldn't bypass the cap on one by being member of
  // another).
  const { data: existing, error: countErr } = await db
    .from('api_keys')
    .select('id, revoked_at')
    .eq('workspace_id', input.workspaceId)
    .returns<Array<{ id: string; revoked_at: string | null }>>();

  if (countErr) {
    throw new ApiKeyError('API_KEY_LIST_FAILED', countErr.message, countErr);
  }
  const activeCount = (existing ?? []).filter((r) => r.revoked_at === null).length;
  if (activeCount >= API_KEYS_PER_WORKSPACE_MAX) {
    throw new ApiKeyLimitReachedError(input.workspaceId, API_KEYS_PER_WORKSPACE_MAX);
  }

  // ── Generate + insert ────────────────────────────────────────
  const generated = generateApiKey();

  const { data, error } = await db
    .from('api_keys')
    .insert({
      workspace_id: input.workspaceId,
      name: input.name.trim(),
      prefix: generated.prefix,
      last4: generated.last4,
      hashed_token: generated.hashedToken,
      created_by: input.createdBy ?? null,
      // scopes defaults to ["*"] in the migration; we let it.
    })
    .select(COLS)
    .single<ApiKeyRow>();

  if (error) {
    throw new ApiKeyError('API_KEY_INSERT_FAILED', error.message, error);
  }
  if (!data) {
    throw new ApiKeyError('API_KEY_INSERT_FAILED', 'no row returned from insert');
  }

  return {
    apiKey: rowToApiKey(data),
    token: generated.token,
  };
}

// ──────────────────────────────────────────────────────────────────
// listApiKeys
// ──────────────────────────────────────────────────────────────────

export interface ListApiKeysOptions {
  /** When true, includes revoked keys in the result (UI may want to
   *  show them greyed-out for audit). Default false. */
  includeRevoked?: boolean;
}

export async function listApiKeys(
  db: SupabaseClient,
  workspaceId: string,
  opts: ListApiKeysOptions = {},
): Promise<ApiKey[]> {
  const { data, error } = await db
    .from('api_keys')
    .select(COLS)
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .returns<ApiKeyRow[]>();

  if (error) {
    throw new ApiKeyError('API_KEY_LIST_FAILED', error.message, error);
  }
  const rows = (data ?? []).map(rowToApiKey);
  if (opts.includeRevoked) return rows;
  return rows.filter((r) => r.revokedAt === null);
}

// ──────────────────────────────────────────────────────────────────
// getApiKeyById
// ──────────────────────────────────────────────────────────────────

/** Single-row fetch by id. Throws ApiKeyNotFoundError if absent OR if
 *  RLS hides it (same outcome from the caller's POV). */
export async function getApiKeyById(
  db: SupabaseClient,
  id: string,
): Promise<ApiKey> {
  const { data, error } = await db
    .from('api_keys')
    .select(COLS)
    .eq('id', id)
    .maybeSingle<ApiKeyRow>();

  if (error) {
    throw new ApiKeyError('API_KEY_LOOKUP_FAILED', error.message, error);
  }
  if (!data) {
    throw new ApiKeyNotFoundError(`id=${id}`);
  }
  return rowToApiKey(data);
}

// ──────────────────────────────────────────────────────────────────
// revokeApiKey  (soft-delete: set revoked_at = now)
// ──────────────────────────────────────────────────────────────────

/** Soft-revoke the key. After this returns, the auth middleware
 *  rejects any presentation of the token. The row stays so audit
 *  trails referencing api_key_id still resolve.
 *
 *  Idempotent: revoking an already-revoked key is a no-op that
 *  returns the row unchanged (no error). Revoking a missing id
 *  throws ApiKeyNotFoundError. */
export async function revokeApiKey(
  db: SupabaseClient,
  id: string,
): Promise<ApiKey> {
  // Pre-check: is it there at all?
  const current = await getApiKeyById(db, id);
  if (current.revokedAt !== null) {
    return current; // idempotent — already revoked
  }

  const now = new Date().toISOString();
  const { error } = await db
    .from('api_keys')
    .update({ revoked_at: now })
    .eq('id', id);

  if (error) {
    throw new ApiKeyError('API_KEY_UPDATE_FAILED', error.message, error);
  }

  // Re-read so the caller sees the new revoked_at. Cheap, and avoids
  // needing UPDATE...SELECT chaining (which the test fake doesn't model).
  return getApiKeyById(db, id);
}

// ──────────────────────────────────────────────────────────────────
// findByPlaintextToken — middleware hot path
// ──────────────────────────────────────────────────────────────────

/** Resolve a presented bearer token to an active ApiKey, or null.
 *
 *  CALLER REQUIREMENT: pass `supabaseAdmin` (service-role client).
 *  The caller is an unauthenticated HTTP request (just a Bearer
 *  header), so RLS would reject — we deliberately bypass.
 *
 *  Security shape:
 *    1. Shape check (looksLikeApiKey) — cheap reject of garbage /
 *       JWTs before any DB I/O.
 *    2. HMAC the plaintext; equality lookup against the indexed
 *       `hashed_token` column (active rows only).
 *    3. Constant-time verifyToken as defence in depth: an HMAC
 *       collision is mathematically impossible, but if a future
 *       refactor changes the lookup path (e.g. partial prefix
 *       search), this catches the regression.
 *    4. revoked_at filter is enforced by the SQL (partial-index path),
 *       so a row returned here is always serveable. */
export async function findByPlaintextToken(
  db: SupabaseClient,
  plaintext: string,
): Promise<ApiKey | null> {
  if (!looksLikeApiKey(plaintext)) return null;

  let hashed: string;
  try {
    hashed = hashToken(plaintext);
  } catch {
    return null;
  }

  const { data, error } = await db
    .from('api_keys')
    .select(COLS + ', hashed_token')
    .eq('hashed_token', hashed)
    .eq('revoked_at', null)
    .maybeSingle<ApiKeyRow & { hashed_token: string }>();

  if (error) {
    throw new ApiKeyError('API_KEY_LOOKUP_FAILED', error.message, error);
  }
  if (!data) return null;

  // Defence in depth — see docstring.
  if (!verifyToken(plaintext, data.hashed_token)) return null;

  const { hashed_token: _hashed, ...rest } = data;
  return rowToApiKey(rest);
}

// ──────────────────────────────────────────────────────────────────
// touchLastUsedAt — fire-and-forget from middleware
// ──────────────────────────────────────────────────────────────────

/** Stamp `last_used_at = now()` for a key. Designed to be called
 *  WITHOUT await from the auth middleware; swallows all errors
 *  internally so a write hiccup never fails the user's predict
 *  request. Phase 3 will debounce this so high-throughput callers
 *  don't generate one write per request. */
export async function touchLastUsedAt(
  db: SupabaseClient,
  id: string,
): Promise<void> {
  try {
    const now = new Date().toISOString();
    await db.from('api_keys').update({ last_used_at: now }).eq('id', id);
  } catch {
    // Intentional swallow — see docstring. Caller is fire-and-forget.
  }
}
