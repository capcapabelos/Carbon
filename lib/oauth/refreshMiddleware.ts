// lib/oauth/refreshMiddleware.ts
// ═══════════════════════════════════════════════════════════════════
// OAuth refresh middleware — Fase 27.2 Track B
//
// Cross-service JIT refresh sobre `user_credentials` table — adapter
// análogo a `tokenService.getAccessTokenForService` pero operando en
// la tabla que consumen los handshake services (vs `api_connections`
// que es legacy de gmail/calendar/drive/outlook). Wraps el dispatcher
// de Fase 27.1 (`refreshAccessToken`) con:
//
//  · B2 storage approach — `expires_at` ISO field embebido en
//    `encrypted_data` JSON (no DB migration; backwards-compat con
//    creds legacy donde `expires_at` puede no existir → tratado como
//    "needs refresh" defensivo).
//  · In-memory `Map<key, Promise>` lock model — single-instance Next.js,
//    previene thundering herd refreshes para mismo (userId, serviceType).
//  · `needsReauth` flag surfacing — fatal errors (invalid_grant /
//    revoked / expired refresh) marcan el credential para "Reconnect
//    from settings" UX en lugar de retry indefinido.
//  · Per-credential context wiring — Dynamics tenantId requerido,
//    Salesforce environment + instanceUrl, QuickBooks realmId preserve.
// ═══════════════════════════════════════════════════════════════════

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  refreshAccessToken,
  type RefreshContext,
} from './refreshAccessToken';

// ────────────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────────────

export interface CredentialAccessResult {
  /** Valid access token (post-refresh si lo hubo) o null cuando authentication failed. */
  accessToken: string | null;
  /** True cuando refresh failed con error fatal (invalid_grant / revoked / expired). UI debe surfacing "Reconnect from settings". */
  needsReauth: boolean;
  /** Error human-readable cuando accessToken=null; null cuando success. */
  error: string | null;
  /** Full encrypted_data post-refresh (incluye los rotated/captured fields), útil para callers que necesitan extras (instanceUrl, realmId, etc). */
  credentials?: Record<string, unknown>;
}

/**
 * Provider-specific credential extras that the middleware extracts from
 * the stored `encrypted_data` to populate `RefreshContext`. Only keys
 * relevant to refresh routing are listed here — callers may have many
 * other fields in encrypted_data which the middleware ignores.
 */
interface StoredCredentials {
  accessToken?:  string;
  refreshToken?: string;
  /** ISO datetime — B2 storage approach. May be absent on legacy creds. */
  expires_at?:   string;
  /** Microsoft Azure AD tenant ID (Dynamics + msgraph). */
  tenantId?:     string;
  /** OAuth environment (Salesforce + QB sandbox vs production). */
  environment?:  'production' | 'sandbox';
  /** Salesforce post-grant routing (preserved/refreshed each call). */
  instanceUrl?:  string;
  /** QuickBooks realm/company ID (preserved across refresh). */
  realmId?:      string;
  /** Catch-all for service-specific fields we ignore at refresh time. */
  [key: string]: unknown;
}

// ────────────────────────────────────────────────────────────────────
// Configuration
// ────────────────────────────────────────────────────────────────────

const REFRESH_MARGIN_MS = 5 * 60 * 1000; // 5 minutes — JIT margin

/**
 * Map `user_credentials.service_type` → provider key consumed by
 * `refreshAccessToken` dispatcher. Service types come from
 * `CREDENTIAL_MAP[*].serviceType` (lib/executors/utils/credential-map.ts)
 * and are lowercased before lookup.
 */
const SERVICE_TO_PROVIDER: Readonly<Record<string, string>> = Object.freeze({
  // Fase 27.1 handshake OAuth services (user_credentials table)
  salesforce:          'salesforce',
  hubspot:             'hubspot',
  dynamics:            'dynamics',
  excel:               'excel',          // msgraph alias
  microsoftsharepoint: 'sharepoint',     // msgraph alias
  quickbooks:          'quickbooks',
  // Pre-Fase 27.1 providers (kept for forward-compat if a future
  // service stores its OAuth creds in user_credentials instead of
  // api_connections — tokenService.ts continues to handle the legacy
  // gmail/calendar/drive/outlook flow on api_connections).
  gmail:               'gmail',
  googlecalendar:      'calendar',
  googlesheets:        'gmail',          // googleSheetsOAuth2Api uses same client
  googlebigquery:      'gmail',
  outlook:             'outlook',
  onedrive:            'sharepoint',     // graph-equivalent surface
});

/**
 * Substring patterns that, if present in the refresh error message,
 * mark the credential as fatal-failed (needsReauth=true). Conservative
 * list — keeps transient errors (network/5xx) refreshable on next call.
 */
const FATAL_ERROR_PATTERNS = [
  'invalid_grant',
  'revoked',
  're-authentication_required',
  'consent_required',
  'AADSTS70008', // refresh token expired
  'AADSTS50173', // refresh token issued before user changed password
  'AADSTS700082', // refresh token expired due to inactivity
  'expired access/refresh token',          // Salesforce wording
  'token has been retired',                // HubSpot wording
  'Refresh token expired',                 // QuickBooks wording
];

// ────────────────────────────────────────────────────────────────────
// Supabase admin client (lazy — env vars only required at first call)
// ────────────────────────────────────────────────────────────────────

let _supabaseAdmin: SupabaseClient | null = null;
function getSupabaseAdmin(): SupabaseClient {
  if (_supabaseAdmin) return _supabaseAdmin;
  const url        = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    throw new Error(
      'refreshMiddleware: missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY env vars',
    );
  }
  _supabaseAdmin = createClient(url, serviceKey);
  return _supabaseAdmin;
}

/** Test-only — replace the supabase admin client. */
export function __setSupabaseAdminForTests(client: SupabaseClient | null): void {
  _supabaseAdmin = client;
}

// ────────────────────────────────────────────────────────────────────
// In-memory lock — prevents thundering herd refresh for the same key
// ────────────────────────────────────────────────────────────────────

const refreshLocks = new Map<string, Promise<CredentialAccessResult>>();

/** Test-only — reset the lock map. */
export function __resetLocksForTests(): void {
  refreshLocks.clear();
}

function lockKey(userId: string, serviceType: string, credentialType?: string): string {
  return `${userId}:${serviceType.toLowerCase()}:${credentialType ?? '*'}`;
}

// ────────────────────────────────────────────────────────────────────
// Public API
// ────────────────────────────────────────────────────────────────────

/**
 * Resolve a valid access token for a (userId, serviceType[, credentialType])
 * credential record stored in `user_credentials`. Refreshes JIT cuando el
 * stored access_token expira en ≤5 min o cuando `expires_at` no está
 * presente (legacy cred — defensivo refresh).
 *
 * Concurrency: si una refresh está in-flight para el mismo lock key
 * (`<userId>:<serviceType>:<credentialType>`) los callers concurrentes
 * comparten el mismo Promise (lock model decision Fase 27.0).
 *
 * Errors: fatal failures (invalid_grant / revoked / expired refresh)
 * → resultado con `needsReauth=true` y access_token=null. Transient
 * failures (network / 5xx / unknown) → `needsReauth=false`.
 */
export async function getAccessTokenForCredential(
  userId:          string,
  serviceType:     string,
  credentialType?: string,
): Promise<CredentialAccessResult> {
  const key = lockKey(userId, serviceType, credentialType);
  const inflight = refreshLocks.get(key);
  if (inflight) return inflight;

  const promise = doGetAccessTokenForCredential(userId, serviceType, credentialType)
    .finally(() => { refreshLocks.delete(key); });
  refreshLocks.set(key, promise);
  return promise;
}

async function doGetAccessTokenForCredential(
  userId:          string,
  serviceType:     string,
  credentialType?: string,
): Promise<CredentialAccessResult> {
  const svc       = serviceType.toLowerCase();
  const logPrefix = `[refreshMiddleware] [${userId}:${svc}${credentialType ? `:${credentialType}` : ''}]`;

  const provider = SERVICE_TO_PROVIDER[svc];
  if (!provider) {
    return {
      accessToken: null,
      needsReauth: false,
      error: `Unsupported service type for OAuth refresh middleware: ${svc}`,
    };
  }

  // ── 1. Read encrypted_data ──
  const supabase = getSupabaseAdmin();
  const { row, error: readErr } = await readCredential(supabase, userId, svc, credentialType);
  if (readErr) {
    return { accessToken: null, needsReauth: false, error: readErr };
  }
  if (!row) {
    return {
      accessToken: null,
      needsReauth: true,  // no creds → user must connect first
      error: `Credential not found for ${svc}${credentialType ? `:${credentialType}` : ''}.`,
    };
  }

  const creds = (row.encrypted_data ?? {}) as StoredCredentials;

  // ── 2. Decide if refresh needed ──
  const expiresAt = creds.expires_at ? new Date(creds.expires_at) : null;
  const isValid   = expiresAt
    && Number.isFinite(expiresAt.getTime())
    && (expiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS)
    && typeof creds.accessToken === 'string'
    && creds.accessToken.length > 0;

  if (isValid) {
    return {
      accessToken: creds.accessToken!,
      needsReauth: false,
      error:       null,
      credentials: creds,
    };
  }

  if (!creds.refreshToken) {
    return {
      accessToken: null,
      needsReauth: true,
      error: 'No refresh token on credential — re-authentication required.',
    };
  }

  // Dynamics-specific: tenantId is mandatory in RefreshContext, surface a clean
  // error early instead of trusting the dispatcher's own error.
  if (provider === 'dynamics' && !creds.tenantId) {
    return {
      accessToken: null,
      needsReauth: true,
      error: 'Dynamics credential missing tenantId — re-authentication required.',
    };
  }

  // ── 3. Refresh ──
  const ctx: RefreshContext = {
    refreshToken: creds.refreshToken,
    tenantId:     creds.tenantId,
    environment:  creds.environment,
    instanceUrl:  creds.instanceUrl,
    realmId:      creds.realmId,
  };

  let refreshed;
  try {
    refreshed = await refreshAccessToken(provider, ctx);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const fatal   = isFatalRefreshError(message);
    console.error(`${logPrefix} refresh failed (fatal=${fatal}):`, message);

    if (fatal) {
      // Mark credential needs-reauth so subsequent calls short-circuit.
      await markCredentialNeedsReauth(supabase, row.id, message).catch((dbErr) => {
        console.error(`${logPrefix} failed to mark credential needs-reauth:`, dbErr);
      });
    }
    return {
      accessToken: null,
      needsReauth: fatal,
      error: fatal
        ? `Authentication failed — please reconnect ${svc} from settings. (${message})`
        : `Temporary refresh error: ${message}`,
    };
  }

  // ── 4. Persist new tokens to encrypted_data ──
  const updatedCreds: StoredCredentials = {
    ...creds,
    accessToken: refreshed.accessToken,
    expires_at:  refreshed.expiresAt.toISOString(),
  };
  if (refreshed.newRefreshToken) updatedCreds.refreshToken = refreshed.newRefreshToken;
  if (refreshed.instanceUrl)     updatedCreds.instanceUrl  = refreshed.instanceUrl;
  if (refreshed.realmId)         updatedCreds.realmId      = refreshed.realmId;

  const updateErr = await persistCredential(supabase, row.id, updatedCreds);
  if (updateErr) {
    // Refresh succeeded pero persistence falló — return access_token igual,
    // pero log warning (próxima call refrescará otra vez = harmless).
    console.warn(`${logPrefix} refresh succeeded but persist failed:`, updateErr);
  }

  return {
    accessToken: refreshed.accessToken,
    needsReauth: false,
    error:       null,
    credentials: updatedCreds,
  };
}

// ────────────────────────────────────────────────────────────────────
// DB helpers
// ────────────────────────────────────────────────────────────────────

interface CredentialRow {
  id:             string;
  encrypted_data: Record<string, unknown> | null;
}

async function readCredential(
  supabase:        SupabaseClient,
  userId:          string,
  serviceType:     string,
  credentialType?: string,
): Promise<{ row: CredentialRow | null; error: string | null }> {
  // A user can now have several credentials of the same (service_type,
  // credential_type) — e.g. two sources of the same OAuth-refreshable
  // service. Nothing upstream of this function passes a credentialId, so
  // both lookups below order by most-recently-updated and warn instead of
  // either erroring (old .maybeSingle() on >1 row) or picking at random.
  // Full fix = thread an explicit credentialId through the callers
  // (tracked separately, not done yet).

  // 1. Exact match (serviceType + credentialType)
  if (credentialType) {
    const { data, error } = await supabase
      .from('user_credentials')
      .select('id, encrypted_data')
      .eq('created_by', userId)
      .eq('service_type', serviceType)
      .eq('credential_type', credentialType)
      .order('updated_at', { ascending: false })
      .limit(2);
    if (error) {
      return { row: null, error: `Database read error: ${error.message}` };
    }
    if (data && data.length > 0) {
      if (data.length > 1) {
        console.warn(`[refreshMiddleware] Ambiguous resolution for ${serviceType}/${credentialType}: ${data.length}+ matching credentials, using most recently updated (id=${data[0].id})`);
      }
      return { row: data[0] as CredentialRow, error: null };
    }
  }

  // 2. Fallback: any credential for this service
  const { data, error } = await supabase
    .from('user_credentials')
    .select('id, encrypted_data')
    .eq('created_by', userId)
    .eq('service_type', serviceType)
    .order('updated_at', { ascending: false })
    .limit(2);

  if (error) {
    return { row: null, error: `Database read error: ${error.message}` };
  }
  if (data && data.length > 1) {
    console.warn(`[refreshMiddleware] Ambiguous resolution for ${serviceType} (fallback): ${data.length}+ matching credentials, using most recently updated (id=${data[0].id})`);
  }
  return { row: (data?.[0] as CredentialRow | undefined) ?? null, error: null };
}

async function persistCredential(
  supabase:    SupabaseClient,
  rowId:       string,
  newCreds:    Record<string, unknown>,
): Promise<string | null> {
  const { error } = await supabase
    .from('user_credentials')
    .update({
      encrypted_data: newCreds,
      updated_at:     new Date().toISOString(),
    })
    .eq('id', rowId);
  return error ? error.message : null;
}

async function markCredentialNeedsReauth(
  supabase:  SupabaseClient,
  rowId:     string,
  errorMessage: string,
): Promise<void> {
  // Stamp the credential record with reauth state. We do NOT clear the
  // refresh_token (some flows allow recovery if user re-authorizes within
  // a grace window) but we surface the error so the UI can prompt.
  await supabase
    .from('user_credentials')
    .update({
      needs_reauth:  true,
      last_error:    errorMessage.slice(0, 500),
      updated_at:    new Date().toISOString(),
    })
    .eq('id', rowId);
}

// ────────────────────────────────────────────────────────────────────
// Internal — exported for tests
// ────────────────────────────────────────────────────────────────────

export function isFatalRefreshError(message: string): boolean {
  if (!message) return false;
  const lower = message.toLowerCase();
  return FATAL_ERROR_PATTERNS.some((p) => lower.includes(p.toLowerCase()));
}

export const __testing = {
  SERVICE_TO_PROVIDER,
  REFRESH_MARGIN_MS,
  FATAL_ERROR_PATTERNS,
  lockKey,
};
