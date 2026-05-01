// lib/oauth/refreshAccessToken.ts
// ═══════════════════════════════════════════════════════════════════
// OAuth refresh provider implementations — Fase 27.1 Track A
//
// Single dispatcher para refresh-token flows across 11 providers.
// Pre-Fase 27 soportaba 4 (gmail/calendar/drive/outlook); Fase 27.1
// añade 7 (salesforce/hubspot/dynamics/msgraph/excel/sharepoint/quickbooks
// — excel y sharepoint son aliases de msgraph) cubriendo los OAuth
// services del handshake paradigm.
//
// Backwards-compat: legacy callers pasan `(provider, refreshToken: string)`.
// Fase 27.1 callers pasan `(provider, RefreshContext)` para per-credential
// context (tenantId Dynamics, environment SF/QB, instanceUrl, realmId).
// ═══════════════════════════════════════════════════════════════════

import { google } from 'googleapis';

/**
 * Per-credential refresh context. Substituye el plain `refreshToken: string`
 * para passar context per-credential — tenantId (Dynamics multi-tenant),
 * environment (SF prod/sandbox, QB prod/sandbox), instanceUrl (Salesforce
 * pinning), realmId (QuickBooks persistence).
 */
export interface RefreshContext {
  /** Refresh token (mandatory). */
  refreshToken: string;
  /** Microsoft Azure AD tenant ID (Dynamics + msgraph multi-tenant). */
  tenantId?: string;
  /** Provider environment routing (SF login.salesforce.com vs test.salesforce.com). */
  environment?: 'production' | 'sandbox';
  /** Salesforce instance URL — captured post-grant, preserved across refresh. */
  instanceUrl?: string;
  /** QuickBooks realm/company ID — preserved across refresh (provider doesn't return it on refresh response). */
  realmId?: string;
}

export type RefreshResult = {
  accessToken:      string;
  expiresAt:        Date;
  newRefreshToken?: string;     // populated cuando provider rotates
  // Service-specific extras (caller decides what to persist back to credentials)
  instanceUrl?:     string;     // Salesforce post-refresh routing
  realmId?:         string;     // QuickBooks (preserved from input context)
};

// ────────────────────────────────────────────────────────────────────
// Provider endpoints
// ────────────────────────────────────────────────────────────────────

const MICROSOFT_TOKEN_ENDPOINT_COMMON = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const SALESFORCE_LOGIN_PROD            = 'https://login.salesforce.com';
const SALESFORCE_LOGIN_SANDBOX         = 'https://test.salesforce.com';
const HUBSPOT_TOKEN_ENDPOINT           = 'https://api.hubapi.com/oauth/v1/token';
const QUICKBOOKS_TOKEN_ENDPOINT        = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

// Salesforce no devuelve `expires_in` en refresh response — fallback default.
// Real SF token TTL varía pero 2h es conservative (real puede ser 15min-2h
// según Connected App config).
const SALESFORCE_DEFAULT_TTL_SECONDS = 7200;

// ────────────────────────────────────────────────────────────────────
// Public API — dispatcher
// ────────────────────────────────────────────────────────────────────

/**
 * Refresh an OAuth access token via provider-specific token endpoint.
 *
 * Backwards-compat: accepts either `string` (legacy refreshToken) or
 * `RefreshContext` (Fase 27.1 — full per-credential context).
 *
 * Throws on:
 *   · Missing env vars (CLIENT_ID/SECRET)
 *   · Missing required context fields (e.g. Dynamics requires tenantId)
 *   · Provider returns error (4xx/5xx) → message extracted from body
 *   · Provider returns 200 OK but missing access_token (defensive)
 *   · Network failure (fetch throws)
 *
 * Caller (tokenService / oauthRefreshMiddleware) decides:
 *   · Whether failure is fatal (clear refresh_token) or transient (retry)
 *   · Whether to persist `newRefreshToken` (provider rotation)
 *   · Whether to capture service-specific fields (`instanceUrl`, `realmId`)
 */
export async function refreshAccessToken(
  provider:       string,
  contextOrToken: RefreshContext | string,
): Promise<RefreshResult> {
  const ctx: RefreshContext = typeof contextOrToken === 'string'
    ? { refreshToken: contextOrToken }
    : contextOrToken;

  if (!ctx.refreshToken) {
    throw new Error(`refreshAccessToken: refreshToken is required (provider=${provider})`);
  }

  switch (provider) {
    case 'calendar':
    case 'gmail':
    case 'drive':
      return refreshGoogleProvider(provider, ctx);

    case 'outlook':
      return refreshOutlook(ctx);

    case 'salesforce':
      return refreshSalesforce(ctx);

    case 'hubspot':
      return refreshHubSpot(ctx);

    case 'dynamics':
      return refreshDynamics(ctx);

    // Microsoft Graph — common provider for Excel + SharePoint
    case 'msgraph':
    case 'excel':
    case 'sharepoint':
      return refreshMicrosoftGraph(provider, ctx);

    case 'quickbooks':
      return refreshQuickBooks(ctx);

    default:
      throw new Error(`Unsupported OAuth provider for refresh: ${provider}`);
  }
}

// ────────────────────────────────────────────────────────────────────
// Google providers — calendar / gmail / drive
// ────────────────────────────────────────────────────────────────────

async function refreshGoogleProvider(
  provider: 'calendar' | 'gmail' | 'drive',
  ctx:      RefreshContext,
): Promise<RefreshResult> {
  let clientId     = process.env.GOOGLE_GMAIL_CLIENT_ID;
  let clientSecret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
  let redirectUri  = process.env.GOOGLE_GMAIL_REDIRECT_URI;

  if (provider === 'calendar') {
    clientId     = process.env.GOOGLE_CALENDAR_CLIENT_ID;
    clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
    redirectUri  = process.env.GOOGLE_CALENDAR_REDIRECT_URI;
  } else if (provider === 'drive') {
    clientId     = process.env.GOOGLE_DRIVE_CLIENT_ID;
    clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
    redirectUri  = process.env.GOOGLE_DRIVE_REDIRECT_URI;
  }

  if (!clientId || !clientSecret || !redirectUri) {
    throw new Error(`Missing Google OAuth environment variables for ${provider}`);
  }

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
  oauth2Client.setCredentials({ refresh_token: ctx.refreshToken });

  const { credentials } = await oauth2Client.refreshAccessToken();

  if (!credentials.access_token || !credentials.expiry_date) {
    throw new Error('Google API did not return access_token or expiry_date');
  }

  return {
    accessToken:     credentials.access_token,
    expiresAt:       new Date(credentials.expiry_date),
    newRefreshToken: credentials.refresh_token || undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// Outlook (Microsoft personal/Exchange)
// ────────────────────────────────────────────────────────────────────

async function refreshOutlook(ctx: RefreshContext): Promise<RefreshResult> {
  const clientId     = process.env.OUTLOOK_CLIENT_ID;
  const clientSecret = process.env.OUTLOOK_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error('Missing Outlook OAuth environment variables.');
  }

  const response = await fetch(MICROSOFT_TOKEN_ENDPOINT_COMMON, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: ctx.refreshToken,
      grant_type:    'refresh_token',
    }).toString(),
  });

  const tokens = await response.json();

  if (!response.ok || tokens.error) {
    console.error('[Refresh] Outlook error response:', tokens);
    throw new Error(tokens.error_description || tokens.error || 'Microsoft token refresh failed.');
  }

  return {
    accessToken:     tokens.access_token,
    expiresAt:       new Date(Date.now() + tokens.expires_in * 1000),
    newRefreshToken: tokens.refresh_token || undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// Salesforce — Fase 27.1
// ────────────────────────────────────────────────────────────────────

async function refreshSalesforce(ctx: RefreshContext): Promise<RefreshResult> {
  const clientId     = process.env.SALESFORCE_CLIENT_ID;
  const clientSecret = process.env.SALESFORCE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Missing SALESFORCE_CLIENT_ID / SALESFORCE_CLIENT_SECRET environment variables');
  }

  const baseUrl = ctx.environment === 'sandbox'
    ? SALESFORCE_LOGIN_SANDBOX
    : SALESFORCE_LOGIN_PROD;
  const tokenUrl = `${baseUrl}/services/oauth2/token`;

  const response = await fetch(tokenUrl, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      grant_type:    'refresh_token',
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: ctx.refreshToken,
    }).toString(),
  });

  const tokens = await response.json();
  if (!response.ok || tokens.error) {
    throw new Error(tokens.error_description || tokens.error || 'Salesforce token refresh failed');
  }
  if (!tokens.access_token) {
    throw new Error('Salesforce did not return access_token');
  }

  // SF NO devuelve `expires_in` en refresh response — usar default conservativo.
  return {
    accessToken:     tokens.access_token,
    expiresAt:       new Date(Date.now() + SALESFORCE_DEFAULT_TTL_SECONDS * 1000),
    newRefreshToken: tokens.refresh_token || undefined,  // SF rotation opt-in
    instanceUrl:     tokens.instance_url || ctx.instanceUrl,
  };
}

// ────────────────────────────────────────────────────────────────────
// HubSpot — Fase 27.1
// ────────────────────────────────────────────────────────────────────

async function refreshHubSpot(ctx: RefreshContext): Promise<RefreshResult> {
  const clientId     = process.env.HUBSPOT_CLIENT_ID;
  const clientSecret = process.env.HUBSPOT_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Missing HUBSPOT_CLIENT_ID / HUBSPOT_CLIENT_SECRET environment variables');
  }

  const response = await fetch(HUBSPOT_TOKEN_ENDPOINT, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      grant_type:    'refresh_token',
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: ctx.refreshToken,
    }).toString(),
  });

  const tokens = await response.json();
  if (!response.ok || tokens.status === 'error' || tokens.error) {
    throw new Error(
      tokens.message || tokens.error_description || tokens.error || 'HubSpot token refresh failed',
    );
  }
  if (!tokens.access_token) {
    throw new Error('HubSpot did not return access_token');
  }

  // HubSpot ALWAYS rotates refresh_token (rolling) y devuelve expires_in (1800s typical).
  return {
    accessToken:     tokens.access_token,
    expiresAt:       new Date(Date.now() + tokens.expires_in * 1000),
    newRefreshToken: tokens.refresh_token,
  };
}

// ────────────────────────────────────────────────────────────────────
// Microsoft Dynamics 365 — Fase 27.1 (tenant-aware)
// ────────────────────────────────────────────────────────────────────

async function refreshDynamics(ctx: RefreshContext): Promise<RefreshResult> {
  const clientId     = process.env.DYNAMICS_CLIENT_ID;
  const clientSecret = process.env.DYNAMICS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Missing DYNAMICS_CLIENT_ID / DYNAMICS_CLIENT_SECRET environment variables');
  }
  if (!ctx.tenantId) {
    throw new Error('Dynamics refresh requires tenantId in RefreshContext');
  }

  const tokenUrl = `https://login.microsoftonline.com/${ctx.tenantId}/oauth2/v2.0/token`;

  const response = await fetch(tokenUrl, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      grant_type:    'refresh_token',
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: ctx.refreshToken,
    }).toString(),
  });

  const tokens = await response.json();
  if (!response.ok || tokens.error) {
    throw new Error(tokens.error_description || tokens.error || 'Dynamics token refresh failed');
  }
  if (!tokens.access_token) {
    throw new Error('Dynamics did not return access_token');
  }

  return {
    accessToken:     tokens.access_token,
    expiresAt:       new Date(Date.now() + tokens.expires_in * 1000),
    newRefreshToken: tokens.refresh_token || undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// Microsoft Graph — Fase 27.1 (excel + sharepoint shared)
// ────────────────────────────────────────────────────────────────────

async function refreshMicrosoftGraph(
  providerAlias: 'msgraph' | 'excel' | 'sharepoint',
  ctx:           RefreshContext,
): Promise<RefreshResult> {
  const clientId     = process.env.MSGRAPH_CLIENT_ID;
  const clientSecret = process.env.MSGRAPH_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      `Missing MSGRAPH_CLIENT_ID / MSGRAPH_CLIENT_SECRET environment variables (refresh requested for ${providerAlias})`,
    );
  }

  // Tenant-aware cuando provided; common endpoint cuando no.
  const tenantSegment = ctx.tenantId || 'common';
  const tokenUrl      = `https://login.microsoftonline.com/${tenantSegment}/oauth2/v2.0/token`;

  const response = await fetch(tokenUrl, {
    method:  'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body:    new URLSearchParams({
      grant_type:    'refresh_token',
      client_id:     clientId,
      client_secret: clientSecret,
      refresh_token: ctx.refreshToken,
    }).toString(),
  });

  const tokens = await response.json();
  if (!response.ok || tokens.error) {
    throw new Error(
      tokens.error_description || tokens.error || `Microsoft Graph (${providerAlias}) token refresh failed`,
    );
  }
  if (!tokens.access_token) {
    throw new Error(`Microsoft Graph (${providerAlias}) did not return access_token`);
  }

  return {
    accessToken:     tokens.access_token,
    expiresAt:       new Date(Date.now() + tokens.expires_in * 1000),
    newRefreshToken: tokens.refresh_token || undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// QuickBooks Online — Fase 27.1 (Basic auth + rolling refresh_token)
// ────────────────────────────────────────────────────────────────────

async function refreshQuickBooks(ctx: RefreshContext): Promise<RefreshResult> {
  const clientId     = process.env.QUICKBOOKS_CLIENT_ID;
  const clientSecret = process.env.QUICKBOOKS_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('Missing QUICKBOOKS_CLIENT_ID / QUICKBOOKS_CLIENT_SECRET environment variables');
  }

  // QB requires Basic auth header (base64 clientId:clientSecret) — no body credentials
  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  const response = await fetch(QUICKBOOKS_TOKEN_ENDPOINT, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/x-www-form-urlencoded',
      'Accept':        'application/json',
      'Authorization': `Basic ${basicAuth}`,
    },
    body:    new URLSearchParams({
      grant_type:    'refresh_token',
      refresh_token: ctx.refreshToken,
    }).toString(),
  });

  const tokens = await response.json();
  if (!response.ok || tokens.error) {
    throw new Error(tokens.error_description || tokens.error || 'QuickBooks token refresh failed');
  }
  if (!tokens.access_token) {
    throw new Error('QuickBooks did not return access_token');
  }

  // QB ALWAYS rotates refresh_token (rolling 100-day window) — must persist.
  // realmId NO se devuelve en refresh response — preservado desde input context.
  return {
    accessToken:     tokens.access_token,
    expiresAt:       new Date(Date.now() + tokens.expires_in * 1000),
    newRefreshToken: tokens.refresh_token,
    realmId:         ctx.realmId,
  };
}
