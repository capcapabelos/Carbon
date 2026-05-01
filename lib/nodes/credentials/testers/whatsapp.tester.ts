// Tester de credenciales para WhatsApp Business Cloud
//
// Fase 28.5 — preflight real vía `getWABA` del schema layer (Fase 28.1).
// Pre-28.5 era raw fetch al `/{businessAccountId}` sin friendly-error mapping
// ni spoof detection. Esta implementación añade:
//
//   · Format validation pre-flight (accessToken non-empty, businessAccountId
//     numeric ≤20 digits via `isValidWABAId`, phoneNumberId opcional pero
//     format-validated cuando provided).
//   · Real preflight via `getWABA` — HTTP `GET /{businessAccountId}?fields=name,
//     id,timezone_id,message_template_namespace` con WABA info parsing
//     (id/name/timezone_id/message_template_namespace) + spoof detection
//     delegada (`WhatsAppBusinessAccountMismatchError` cuando `response.id ≠
//     credential.businessAccountId` — paridad Telegram bot.id Fase 23.1,
//     Stripe livemode 21.1, Supabase host 22.1).
//   · Friendly error mapping para 401/403/404/429/5xx + ECONNREFUSED/
//     ETIMEDOUT/ENOTFOUND + WABA mismatch.
//   · Format-only fallback vía `WHATSAPP_TESTER_FORMAT_ONLY=1` env var
//     (paridad QB Fase 20.6 / Stripe 21.5 / Supabase 22.5 / Telegram 23.5).
//
// Returns shape canonical: `TestResult { success, data?, error? }`.
// Success data incluye: message, businessAccountId, businessName, timezone,
// templateNamespace, phoneNumberId (echo si provided), apiVersion (echo).
//
// Auth model agnostic — System User token (long-lived) o Embedded Signup
// token (60-day refresh-capable via Fase 27 OAuth middleware future) son
// indistinguibles aquí (ambos son Bearer tokens). El discriminator vive en
// la credential class (`authModel` field, informational).

import { BaseTester, type TestResult } from './base';
import {
  WhatsAppApiError,
  WhatsAppBusinessAccountMismatchError,
  getWABA,
  isValidPhoneNumberId,
  isValidWABAId,
  type WhatsAppBusinessAccount,
} from '@/lib/services/whatsapp/schema';

/**
 * Mapeo HTTP status / network error → mensaje user-friendly.
 *
 * Cloud API devuelve `{error: {message, code, type, fbtrace_id}}` que `getWABA`
 * (schema layer) wrapea en `WhatsAppApiError(status, message, errorCode?,
 * errorType?, fbtraceId?)`. Aquí mapeamos common codes a guidance accionable.
 */
function getFriendlyError(message: string, status?: number): string {
  const m = String(message ?? '');
  const s = typeof status === 'number' ? status : NaN;

  // WABA mismatch — check FIRST (cross-tenant spoof detection)
  if (/Business Account ID mismatch|cross-tenant response intercept|credential tampering/i.test(m)) {
    return 'WABA ID mismatch detected (credential.businessAccountId vs response.id). ' +
           'Possible cross-tenant response intercept or credential tampering — verify the WABA ID in Meta Business Manager.';
  }

  if (s === 401 || /\b401\b/.test(m) || /unauthor/i.test(m) || /Invalid OAuth access token/i.test(m))
    return 'Invalid access token. Verify token in Meta App Dashboard (System User or Embedded Signup grant). ' +
           'Check token has not expired or been revoked.';
  if (s === 403 || /\b403\b/.test(m) || /forbidden/i.test(m) || /not authorized/i.test(m))
    return 'Forbidden. Token lacks required permissions (whatsapp_business_messaging, whatsapp_business_management). ' +
           'Re-grant the System User permissions or refresh the Embedded Signup token.';
  if (s === 404 || /\b404\b/.test(m) || /not.found|does not exist/i.test(m))
    return 'WhatsApp Business Account not found. Verify the businessAccountId (WABA ID) — get it from Meta Business Manager.';
  if (
    s === 429 || /\b429\b/.test(m) ||
    /rate.?limit/i.test(m) || /too many requests/i.test(m) || /\bthrottl/i.test(m)
  )
    return 'Rate limited by Meta Graph API. Retry with exponential backoff. ' +
           'Cloud API throttles per-tier (1k/10k/100k/unlimited per 24h based on quality rating).';
  if (
    s === 500 || s === 502 || s === 503 || s === 504 || /\b50[0-4]\b/.test(m) ||
    /internal server error|service unavailable|bad gateway|gateway timeout/i.test(m)
  )
    return 'Meta Graph API service error. Check developers.facebook.com/status or retry.';
  if (m.includes('ECONNREFUSED'))
    return 'Could not connect to Meta Graph API (connection refused). Check network / firewall.';
  if (m.includes('ETIMEDOUT') || /timeout/i.test(m))
    return 'Connection timed out reaching Meta Graph API.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Meta Graph API host not found (DNS). Check graphApiBaseUrl override.';
  if (/decrypt|cipher/i.test(m))
    return 'Error decrypting credentials. Re-enter WhatsApp credentials.';
  if (/businessAccountId format invalid/i.test(m))
    return 'Business Account ID format invalid (expected numeric string ≤20 digits). ' +
           'Get the WABA ID from Meta Business Manager > WhatsApp Accounts.';
  if (/businessAccountId credential is required/i.test(m))
    return 'Business Account ID (WABA ID) is required.';
  if (/accessToken credential is required/i.test(m))
    return 'Access Token is required (System User token from Meta App Dashboard).';
  if (/getWABA response missing id/i.test(m))
    return 'Meta Graph API response missing id field. Possible API misconfiguration or token lacks ' +
           'whatsapp_business_management scope.';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

/**
 * Status-code best-effort extractor desde el wrapped error del schema layer.
 * `WhatsAppApiError` exposes `.status` directly.
 */
function extractStatus(err: any): number | undefined {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const m = String(err?.message ?? '');
  const match = m.match(/HTTP\s+(\d{3})/i) ?? m.match(/\b(401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

class WhatsAppTester extends BaseTester {
  service = 'whatsapp';
  supportedTypes = ['whatsapp', 'whatsAppApi', 'whatsAppTriggerApi', 'accessToken', 'oAuth2'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'whatsapp') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.WHATSAPP_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    try {
      const info = await getWABA(credentials);
      return this.successResponse(info, credentials);
    } catch (error: any) {
      if (error instanceof WhatsAppBusinessAccountMismatchError) {
        return {
          success: false,
          error: `WABA ID mismatch: credential=${error.credsBusinessAccountId} vs response=${error.responseBusinessAccountId} ` +
                 `(possible cross-tenant response intercept or credential tampering).`,
        };
      }
      const status = error instanceof WhatsAppApiError ? error.status : extractStatus(error);
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), status),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const accessToken =
      (credentials.accessToken && String(credentials.accessToken).trim()) ||
      (credentials.token && String(credentials.token).trim()) ||
      '';
    if (!accessToken) {
      return 'Access Token es obligatorio. System User token from Meta App Dashboard or Embedded Signup grant.';
    }

    const wabaId = String(credentials.businessAccountId || credentials.wabaId || '').trim();
    if (!wabaId) {
      return 'Business Account ID (WABA ID) es obligatorio. Get it from Meta Business Manager > WhatsApp Accounts.';
    }
    if (!isValidWABAId(wabaId)) {
      return `Business Account ID format invalid (got "${wabaId}"). Expected: numeric string ≤20 digits ` +
             '(e.g. "123456789012345"). Leading zeros not allowed.';
    }

    const phoneNumberId = credentials.phoneNumberId;
    if (phoneNumberId !== undefined && phoneNumberId !== null && phoneNumberId !== '' &&
        !isValidPhoneNumberId(String(phoneNumberId).trim())) {
      return `Phone Number ID format invalid (got "${phoneNumberId}"). Expected: numeric string ≤20 digits.`;
    }

    const apiVersion = credentials.apiVersion;
    if (apiVersion && typeof apiVersion === 'string' && apiVersion.trim()) {
      if (!/^v\d+\.\d+$/.test(apiVersion.trim())) {
        return `API Version format invalid (got "${apiVersion}"). Expected: vN.N (e.g. v18.0, v19.0).`;
      }
    }

    const graphApiBaseUrl = credentials.graphApiBaseUrl;
    if (graphApiBaseUrl && typeof graphApiBaseUrl === 'string' && graphApiBaseUrl.trim()) {
      try {
        // eslint-disable-next-line no-new
        new URL(graphApiBaseUrl.trim());
      } catch {
        return 'Graph API Base URL invalid. Expected format: `https://graph.facebook.com` ' +
               '(or your proxy/sandbox URL).';
      }
    }

    return null;
  }

  private successResponse(
    info: WhatsAppBusinessAccount,
    credentials: Record<string, any>,
  ): TestResult {
    return {
      success: true,
      data: {
        message:           `WhatsApp credentials OK for "${info.name}" (WABA ID ${info.id}).`,
        businessAccountId: info.id,
        businessName:      info.name,
        timezone:          info.timezone_id ?? null,
        templateNamespace: info.message_template_namespace ?? null,
        phoneNumberId:     credentials.phoneNumberId ? String(credentials.phoneNumberId) : null,
        apiVersion:        String(credentials.apiVersion || 'v18.0'),
      },
    };
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note:    'Connection test skipped (WHATSAPP_TESTER_FORMAT_ONLY=1)',
        config: {
          businessAccountId: String(credentials.businessAccountId || credentials.wabaId || ''),
          phoneNumberId:     credentials.phoneNumberId ? String(credentials.phoneNumberId) : null,
          hasAccessToken:    !!(credentials.accessToken || credentials.token),
          hasAppSecret:      !!credentials.appSecret,
          authModel:         String(credentials.authModel || 'systemUser'),
          apiVersion:        String(credentials.apiVersion || 'v18.0'),
          graphApiBaseUrl:   String(credentials.graphApiBaseUrl || 'https://graph.facebook.com'),
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      whatsapp:          'whatsapp',
      whatsappapi:       'whatsapp',
      whatsapptriggerapi: 'whatsapp',
      accesstoken:       'whatsapp',
      oauth2:            'whatsapp',
    };
    return typeMap[lower] || lower;
  }
}

export const whatsappTester = new WhatsAppTester();
export default whatsappTester;
