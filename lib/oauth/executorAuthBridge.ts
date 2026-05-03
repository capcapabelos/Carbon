// lib/oauth/executorAuthBridge.ts
// ═══════════════════════════════════════════════════════════════════
// Executor ↔ refresh-middleware bridge — Fase 27.3 Track C
//
// Single entry point invoked por `delegateToServiceFromTarget` para
// servicios OAuth-managed (los 6 handshake services + forward-compat
// providers). Resuelve un access token fresco vía
// `getAccessTokenForCredential` y overlay-mergea los rotated/captured
// fields onto el `ResolvedCredentials` que recibe el executor.
//
// Para servicios NON-OAuth (Mssql/MySQL/Postgres/Stripe/Telegram/
// Airtable/Sheets/etc) la función short-circuits con noop — sin
// overhead, sin DB read, sin lock contention.
//
// Output:
//   · `credentials` — ResolvedCredentials (post-overlay si refresh)
//   · `needsReauth` — true cuando refresh failed fatalmente; el
//     delegate debe surfacing al UI sin retry indefinido.
//   · `error` — human-readable cuando needsReauth o cuando initial
//     credential read failed; null cuando success/noop.
// ═══════════════════════════════════════════════════════════════════

import type { ResolvedCredentials } from '@/lib/executors/types';
import {
  getAccessTokenForCredential,
  __testing as refreshMiddlewareTesting,
} from './refreshMiddleware';

export interface BridgeResult {
  /** Credentials post-overlay si hubo refresh; original cuando service is non-OAuth o cuando access still valid. */
  credentials: ResolvedCredentials;
  /** True cuando refresh failed fatalmente (invalid_grant / revoked / etc). UI debe pedir reconnect. */
  needsReauth: boolean;
  /** Human-readable error cuando needsReauth; null cuando success/noop. */
  error: string | null;
}

/**
 * Returns true cuando el service tiene un provider en SERVICE_TO_PROVIDER —
 * es decir, soporta JIT refresh via el middleware. Lookup case-insensitive.
 */
export function isOAuthRefreshableService(serviceKey: string): boolean {
  if (!serviceKey) return false;
  return Object.prototype.hasOwnProperty.call(
    refreshMiddlewareTesting.SERVICE_TO_PROVIDER,
    serviceKey.toLowerCase(),
  );
}

/**
 * Si el service es OAuth-managed, ensure que el access_token está fresco
 * vía `getAccessTokenForCredential`. Overlay-mergea el access_token + los
 * captured/rotated fields (instanceUrl SF, realmId QB) onto el credentials
 * object. Si refresh failed fatalmente, devuelve `needsReauth=true` para
 * que el delegate short-circuit antes del round-trip al provider.
 *
 * Para non-OAuth services es noop — devuelve credentials sin modificar.
 */
export async function ensureFreshOAuthCreds(
  serviceKey:  string,
  userId:      string,
  credentials: ResolvedCredentials,
): Promise<BridgeResult> {
  if (!isOAuthRefreshableService(serviceKey)) {
    return { credentials, needsReauth: false, error: null };
  }
  if (!userId) {
    // Defensive: middleware requires userId to lookup user_credentials.
    // Sin userId no podemos refresh — surfacing como "needs reauth"
    // sería misleading, asi que dejamos credentials como están y
    // que el executor falle natural si el token está expired.
    return { credentials, needsReauth: false, error: null };
  }

  const result = await getAccessTokenForCredential(userId, serviceKey);

  if (result.needsReauth) {
    return {
      credentials,
      needsReauth: true,
      error: result.error ?? `Re-authentication required for ${serviceKey}`,
    };
  }

  if (!result.accessToken || !result.credentials) {
    // No fatal pero refresh did not produce a usable token (e.g. transient
    // network error). Devuelve credentials originales y deja que el call
    // downstream falle natural — el caller decide retry vía resilience layer.
    return {
      credentials,
      needsReauth: false,
      error: result.error,
    };
  }

  const refreshed = result.credentials as Record<string, unknown>;
  const overlay: ResolvedCredentials = {
    ...credentials,
    accessToken: result.accessToken,
  };

  // Per-provider extras — only overlay cuando el middleware capturó/rotó.
  if (typeof refreshed.refreshToken === 'string') {
    overlay.refreshToken = refreshed.refreshToken;
  }
  if (typeof refreshed.instanceUrl === 'string') {
    overlay.instanceUrl = refreshed.instanceUrl;
  }
  if (typeof refreshed.realmId === 'string') {
    overlay.realmId = refreshed.realmId;
  }
  if (typeof refreshed.expires_at === 'string') {
    overlay.expires_at = refreshed.expires_at;
  }

  // Salesforce legacy code-paths leen `oauthTokenData.access_token` and
  // `oauthTokenData.instance_url`. Si el credentials tiene ese sub-objeto
  // (legacy shape), spread-mergea con el access_token fresco para que
  // tanto `creds.accessToken` como `creds.oauthTokenData.access_token`
  // refieran al mismo token post-refresh.
  const legacyOAuth = credentials.oauthTokenData;
  if (legacyOAuth && typeof legacyOAuth === 'object') {
    overlay.oauthTokenData = {
      ...legacyOAuth,
      access_token: result.accessToken,
      ...(typeof refreshed.instanceUrl === 'string'
        ? { instance_url: refreshed.instanceUrl }
        : {}),
    };
  }

  return { credentials: overlay, needsReauth: false, error: null };
}
