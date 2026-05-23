// lib/api-keys/index.ts
//
// Barrel for the API keys feature. Re-exports the safe-to-bundle
// surface (types + formatter + crypto-shape helpers) AND the
// server-side service. Client code MUST import from
// `@/lib/api-keys/types` directly to avoid pulling the service
// chain (which calls into supabase server clients).
//
// This mirrors the bug we hit with `@/lib/ml/registry` → `register-
// from-run` → `@/lib/db/client`: a TagsPanel value import polluted
// the client bundle. Same defence here.

// Safe everywhere — pure types and pure formatters.
export type { ApiKey, ApiKeyScope, CreateApiKeyResult } from './types';
export { formatApiKeyDisplay } from './types';

// Safe everywhere — crypto module only imports node:crypto + reads
// env at function-call time (not at module load).
export {
  API_KEY_PREFIX,
  API_KEY_SECRET_LENGTH,
  API_KEY_TOTAL_LENGTH,
  generateApiKey,
  hashToken,
  verifyToken,
  looksLikeApiKey,
} from './crypto';

// Errors are pure classes — safe to import client-side for
// `instanceof` branching in fetch error handlers.
export {
  ApiKeyError,
  ApiKeyNotFoundError,
  ApiKeyNameInvalidError,
  ApiKeyLimitReachedError,
} from './errors';
export type { ApiKeyErrorCode } from './errors';

// HTTP error mapping. Pulls NextResponse → server-only at runtime,
// but safe in types-only client imports thanks to tree-shaking.
export {
  apiKeysErrorResponse,
  statusForApiKeyCode,
} from './api-error';

// Server-side service. Importing this file in a 'use client' module
// pulls @supabase/supabase-js's SupabaseClient type, which is fine
// for types-only usage, but the FUNCTIONS need a real client passed
// in — so you'd never call them client-side anyway. Kept here for
// the API routes + middleware that import from the barrel.
export {
  API_KEYS_PER_WORKSPACE_MAX,
  createApiKey,
  listApiKeys,
  getApiKeyById,
  revokeApiKey,
  findByPlaintextToken,
  touchLastUsedAt,
} from './service';
export type {
  CreateApiKeyInput,
  ListApiKeysOptions,
} from './service';
