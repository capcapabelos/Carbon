// lib/api-keys/types.ts
//
// Shared types for the API keys feature. snake_case at the DB boundary,
// camelCase inside the app — service-layer helpers (Phase 1) translate
// via `rowToApiKey`.
//
// The row type is intentionally narrower than the DB schema: we never
// surface `hashed_token` outside of crypto + service modules, so it
// doesn't appear in `ApiKey` at all. This makes accidental leakage
// through API responses or React props a type error.

/** Scope vocabulary parked for Phase 6. Default `["*"]` = no scope
 *  enforcement; a future middleware will check requested action
 *  against this list. Keep strings, not enums, so v1 callers don't
 *  break when we add new scopes. */
export type ApiKeyScope = '*' | string;

/** Public-safe representation of an api_keys row. NEVER includes
 *  `hashedToken` (HMAC, server-only) or the plaintext `token` (only
 *  visible at creation, via `CreateApiKeyResult`). */
export interface ApiKey {
  id: string;
  workspaceId: string;
  name: string;
  /** sk_live_ + first 4 chars. Safe to display, useful for "which
   *  key is this?" in lists. */
  prefix: string;
  /** Last 4 chars of the secret portion. UI renders as
   *  "sk_live_abc1…xyz9" by concatenating prefix + "…" + last4. */
  last4: string;
  scopes: ApiKeyScope[];
  createdBy: string | null;
  createdAt: string;
  /** Set by the auth middleware (Phase 3) on every successful
   *  authentication. Null until the key is first used. */
  lastUsedAt: string | null;
  /** Soft-delete marker. Once non-null, the auth middleware rejects
   *  the key. Row remains for audit. */
  revokedAt: string | null;
}

/** Result of `createApiKey()`. The `token` field is the ONLY place
 *  the plaintext leaves the crypto module — surface it to the user
 *  in the create modal then drop it from React state immediately.
 *  Never persist, never log, never include in subsequent responses. */
export interface CreateApiKeyResult {
  apiKey: ApiKey;
  /** Plaintext token. Shown once at creation. */
  token: string;
}

/** Convenience: the human display string for a key in lists.
 *  e.g. "sk_live_abc1…xyz9". Centralised so every UI follows the
 *  same convention. */
export function formatApiKeyDisplay(key: Pick<ApiKey, 'prefix' | 'last4'>): string {
  return `${key.prefix}…${key.last4}`;
}
