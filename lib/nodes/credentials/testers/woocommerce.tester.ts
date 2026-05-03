// Tester de credenciales para WooCommerce REST API
//
// Fase 29.5 — preflight real vía `getStoreInfo` del schema layer (Fase 29.1).
// Pre-29.5 era raw fetch al `/system_status` sin friendly-error mapping
// estructurado ni store URL spoof detection. Esta implementación añade:
//
//   · Format validation pre-flight (consumerKey `ck_*` via
//     `isValidConsumerKey`, consumerSecret `cs_*` via `isValidConsumerSecret`,
//     url HTTP/HTTPS via `isValidStoreUrl`, apiVersion opcional `wc/vN`).
//   · Real preflight via `getStoreInfo` — HTTP `GET /wp-json/wc/v3/system_status`
//     con Basic auth o query string fallback (`includeCredentialsInQuery`)
//     + spoof detection delegada (`WooCommerceStoreUrlMismatchError` cuando
//     `response.environment.home_url ≠ credential.url` normalized — paridad
//     Telegram bot.id Fase 23.1, Stripe livemode 21.1, Supabase host 22.1,
//     WhatsApp WABA 28.1 — 5to spoof guard del paradigm).
//   · Friendly error mapping para 401/403/404/429/5xx + ECONNREFUSED/
//     ETIMEDOUT/ENOTFOUND + store URL mismatch.
//   · Format-only fallback vía `WOOCOMMERCE_TESTER_FORMAT_ONLY=1` env var
//     (paridad WhatsApp Fase 28.5 / Telegram 23.5 / Stripe 21.5 / Supabase
//     22.5 / QB 20.6).
//
// Returns shape canonical: `TestResult { success, data?, error? }`.
// Success data incluye: message, storeUrl, wcVersion, wpVersion, phpVersion,
// themeName.

import { BaseTester, type TestResult } from './base';
import {
  WooCommerceApiError,
  WooCommerceStoreUrlMismatchError,
  getStoreInfo,
  isValidConsumerKey,
  isValidConsumerSecret,
  isValidStoreUrl,
  type WooCommerceStoreInfo,
} from '@/lib/services/woocommerce/schema';

/**
 * Mapeo HTTP status / network error → mensaje user-friendly.
 *
 * WC REST API devuelve `{code, message, data: {status}}` que `getStoreInfo`
 * (schema layer) wrapea en `WooCommerceApiError(status, message, errorCode?,
 * errorData?)`. Aquí mapeamos common codes a guidance accionable.
 */
function getFriendlyError(message: string, status?: number): string {
  const m = String(message ?? '');
  const s = typeof status === 'number' ? status : NaN;

  // Store URL mismatch — check FIRST (cross-tenant spoof detection)
  if (/store URL mismatch|cross-tenant response intercept|credential tampering/i.test(m)) {
    return 'Store URL mismatch detected (credential.url vs response.environment.home_url). ' +
           'Possible cross-tenant intercept or credential tampering — verify the store URL matches the configured WC install.';
  }

  if (
    s === 401 || /\b401\b/.test(m) ||
    /unauthor/i.test(m) ||
    /woocommerce_rest_authentication_error/i.test(m) ||
    /Invalid signature|consumer.?key.*invalid/i.test(m)
  )
    return 'Invalid Consumer Key/Secret. Verify in WP admin > WooCommerce > Settings > Advanced > REST API. ' +
           'Permissions must include Read/Write.';
  if (s === 403 || /\b403\b/.test(m) || /forbidden/i.test(m) || /not authorized/i.test(m))
    return 'Forbidden. Consumer key has read-only permissions or user role lacks WC capabilities. ' +
           'Re-generate key with Read/Write.';
  if (s === 404 || /\b404\b/.test(m) || /not.found|rest_no_route/i.test(m))
    return 'WooCommerce REST API not found at /wp-json/wc/v3. ' +
           'Check that WooCommerce plugin is installed + permalinks configured ' +
           '(Settings > Permalinks > anything except Plain).';
  if (
    s === 429 || /\b429\b/.test(m) ||
    /rate.?limit/i.test(m) || /too many requests/i.test(m) || /\bthrottl/i.test(m)
  )
    return 'Rate limited. WP/WC rate limits per-host. Retry with exponential backoff.';
  if (
    s === 500 || s === 502 || s === 503 || s === 504 || /\b50[0-4]\b/.test(m) ||
    /internal server error|service unavailable|bad gateway|gateway timeout/i.test(m)
  )
    return 'WC server error. Check store health (Tools > Site Health).';
  if (m.includes('ECONNREFUSED'))
    return 'Could not connect to store URL. Check URL + firewall.';
  if (m.includes('ETIMEDOUT') || /timeout/i.test(m))
    return 'Connection timed out reaching store.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Store URL host not found (DNS).';
  if (/decrypt|cipher/i.test(m))
    return 'Error decrypting credentials. Re-enter WooCommerce credentials.';
  if (/store URL format invalid/i.test(m))
    return 'Store URL format invalid (expected http(s)://host[:port][/path]).';
  if (/store URL is required/i.test(m))
    return 'Store URL is required.';
  if (/consumerKey and consumerSecret are required/i.test(m))
    return 'Consumer Key and Consumer Secret are required.';
  if (/getStoreInfo response missing environment\.home_url/i.test(m))
    return 'WC REST API response missing environment.home_url field. ' +
           'Possible misconfigured WC install or incompatible API version.';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

/**
 * Status-code best-effort extractor desde el wrapped error del schema layer.
 * `WooCommerceApiError` exposes `.status` directly.
 */
function extractStatus(err: any): number | undefined {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const m = String(err?.message ?? '');
  const match = m.match(/HTTP\s+(\d{3})/i) ?? m.match(/\b(401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

class WooCommerceTester extends BaseTester {
  service = 'woocommerce';
  supportedTypes = ['woocommerce', 'wooCommerceApi', 'api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'woocommerce') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.WOOCOMMERCE_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    try {
      const info = await getStoreInfo(credentials as any);
      return this.successResponse(info, credentials);
    } catch (error: any) {
      if (error instanceof WooCommerceStoreUrlMismatchError) {
        return {
          success: false,
          error: `Store URL mismatch: credential=${error.credsUrl} vs response=${error.responseUrl} ` +
                 `(possible cross-tenant response intercept or credential tampering).`,
        };
      }
      const status = error instanceof WooCommerceApiError ? error.status : extractStatus(error);
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), status),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const consumerKey = String(credentials.consumerKey || '').trim();
    if (!consumerKey) {
      return 'Consumer Key es obligatorio. Generate it in WP admin > WooCommerce > Settings > Advanced > REST API.';
    }
    if (!isValidConsumerKey(consumerKey)) {
      const preview = String(consumerKey).slice(0, 16);
      return `Consumer Key format invalid (got "${preview}..."). ` +
             'Expected format: ck_<16-128 hex chars>.';
    }

    const consumerSecret = String(credentials.consumerSecret || '').trim();
    if (!consumerSecret) {
      return 'Consumer Secret es obligatorio. Generated alongside Consumer Key in WP admin.';
    }
    if (!isValidConsumerSecret(consumerSecret)) {
      return 'Consumer Secret format invalid. Expected format: cs_<16-128 hex chars>.';
    }

    const url = String(credentials.url || credentials.siteUrl || '').trim();
    if (!url) {
      return 'Store URL es obligatorio (e.g. https://shop.example.com).';
    }
    if (!isValidStoreUrl(url)) {
      return `Store URL format invalid (got "${url}"). Expected: http(s)://host[:port][/path].`;
    }

    const apiVersion = credentials.apiVersion;
    if (apiVersion && typeof apiVersion === 'string' && apiVersion.trim()) {
      if (!/^wc\/v\d+$/.test(apiVersion.trim())) {
        return `API Version format invalid (got "${apiVersion}"). Expected: wc/vN (e.g. wc/v3).`;
      }
    }

    return null;
  }

  private successResponse(
    info: WooCommerceStoreInfo,
    credentials: Record<string, any>,
  ): TestResult {
    const storeUrl = String(credentials.url || credentials.siteUrl || '').trim().replace(/\/+$/, '');
    const wcVersion  = info?.environment?.version ?? 'Unknown';
    const wpVersion  = info?.environment?.wp_version ?? 'Unknown';
    const phpVersion = info?.environment?.php_version ?? 'Unknown';
    const themeName  = info?.theme?.name ?? 'Unknown';

    return {
      success: true,
      data: {
        message:    `WooCommerce credentials OK for ${storeUrl} (WC ${wcVersion} / WP ${wpVersion}).`,
        storeUrl,
        wcVersion,
        wpVersion,
        phpVersion,
        themeName,
      },
    };
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    const storeUrl = String(credentials.url || credentials.siteUrl || '').trim().replace(/\/+$/, '');
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note:    'Connection test skipped (WOOCOMMERCE_TESTER_FORMAT_ONLY=1)',
        config: {
          storeUrl,
          hasConsumerKey:            !!credentials.consumerKey,
          hasConsumerSecret:         !!credentials.consumerSecret,
          hasWebhookSecret:          !!credentials.webhookSecret,
          includeCredentialsInQuery: !!credentials.includeCredentialsInQuery,
          apiVersion:                String(credentials.apiVersion || 'wc/v3'),
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      woocommerce:    'woocommerce',
      woocommerceapi: 'woocommerce',
      api:            'woocommerce',
    };
    return typeMap[lower] || lower;
  }
}

export const wooCommerceTester = new WooCommerceTester();
export default wooCommerceTester;
