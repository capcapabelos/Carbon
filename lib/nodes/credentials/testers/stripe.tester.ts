// Tester de credenciales para Stripe
//
// Fase 21.5 — preflight real vía `getBalance` del schema layer (Fase 21.1).
// Pre-21.5 el Stripe credential delegaba al ICredentialTestRequest declarativo
// (`/v1/balance` GET con Bearer header) sin friendly-error mapping. Esta
// implementación añade:
//   · Format validation pre-flight (secretKey sk/rk live/test prefix,
//     stripeAccountId opcional acct_*, apiVersion opcional YYYY-MM-DD).
//   · Real preflight via `getBalance` — HTTP `GET /v1/balance` con auth +
//     Stripe error envelope parsing + livemode spoof detection (key prefix
//     vs response.livemode flag).
//   · Friendly error mapping para 401/402/403/404/429/5xx + ECONNREFUSED/
//     ETIMEDOUT/ENOTFOUND + livemode mismatch.
//   · Format-only fallback vía `STRIPE_TESTER_FORMAT_ONLY=1` env var
//     (paridad QB Fase 20.6).
//
// Returns shape canonical: `TestResult { success, data?, error? }`.
// Success data incluye: legalName(*), environment, livemode, available[],
// pending[], stripeAccountId (echo), apiVersion (echo).
// (*) Stripe NO devuelve un nombre formal de empresa (no equivalente a QB
// CompanyInfo) — se omite o se sustituye por mensaje composito.

import { BaseTester, type TestResult } from './base';
import {
  getBalance,
  inferEnvironmentFromKey,
  isValidSecretKey,
  isValidStripeAccount,
  isValidStripeVersion,
  type StripeBalanceInfo,
  DEFAULT_STRIPE_VERSION,
} from '@/lib/services/stripe/schema';

/**
 * Mapeo HTTP status / network error → mensaje user-friendly.
 *
 * Stripe API surface returns `{error: {type, message, code, param}}` que
 * `stripeFetch` (schema layer) ya parsea y wrapea como
 * `'Stripe API: <msg>'`. Aquí mapeamos los common status codes a
 * orientación accionable para el user (re-key, rate limit, scope, etc.).
 */
function getFriendlyError(message: string, status?: number): string {
  const m = String(message ?? '');
  const s = typeof status === 'number' ? status : NaN;

  // livemode spoof detection (raised by getBalance) — check FIRST antes que
  // status-based heuristics (mensaje contiene status leak).
  if (/livemode mismatch|spoofed response|key tampering/i.test(m)) {
    return 'Key prefix vs response livemode flag mismatch. Possible spoofed response or key tampering.';
  }

  if (s === 401 || /\b401\b/.test(m) || /unauthor/i.test(m) || /invalid.*api.?key/i.test(m))
    return 'Invalid Stripe secret key. Check `sk_live_*`/`sk_test_*` format and that key has not been revoked.';
  if (s === 402 || /\b402\b/.test(m) || /payment.required/i.test(m))
    return 'Request requires a payment method or insufficient permissions on Connect account.';
  if (s === 403 || /\b403\b/.test(m) || /forbidden/i.test(m) || /scope|restricted.*key/i.test(m))
    return 'Insufficient permissions. Restricted keys (rk_*) may lack required scope for /v1/balance.';
  if (s === 404 || /\b404\b/.test(m) || /not.found|no.such.account/i.test(m))
    return 'Endpoint not found. Stripe-Account header may reference a non-existent acct_*.';
  if (
    s === 429 || /\b429\b/.test(m) ||
    /rate.?limit/i.test(m) || /throttle/i.test(m) ||
    /too many requests/i.test(m)
  )
    return 'Rate limited by Stripe. Retry with exponential backoff.';
  if (
    s === 500 || s === 502 || s === 503 || /\b50[0-3]\b/.test(m) ||
    /internal server error|service unavailable|bad gateway|gateway timeout/i.test(m)
  )
    return 'Stripe service error. Check status.stripe.com.';
  if (m.includes('ECONNREFUSED'))
    return 'Could not connect to Stripe API (connection refused).';
  if (m.includes('ETIMEDOUT') || /timeout/i.test(m))
    return 'Connection timed out reaching Stripe API.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Host api.stripe.com not found (DNS).';
  if (/decrypt|cipher/i.test(m))
    return 'Error decrypting credentials. Re-enter Stripe secret key.';
  if (/invalid.*secret.?key|missing secret key/i.test(m))
    return 'Invalid or missing secret key (expected sk_live_* / sk_test_* / rk_*).';
  if (/invalid Stripe-Account/i.test(m))
    return 'Invalid Stripe-Account header (expected acct_*).';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

/**
 * Status-code best-effort extractor desde el wrapped error del schema layer.
 * Stripe error envelope frecuentemente NO incluye HTTP status leak — fallback
 * a regex match.
 */
function extractStatus(err: any): number | undefined {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const m = String(err?.message ?? '');
  const match = m.match(/HTTP\s+(\d{3})/i) ?? m.match(/\b(401|402|403|404|429|500|502|503)\b/);
  return match ? Number(match[1]) : undefined;
}

class StripeTester extends BaseTester {
  service = 'stripe';
  supportedTypes = ['stripe', 'stripeApi'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'stripe') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.STRIPE_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    try {
      const info = await getBalance(credentials as any);
      return this.successResponse(info, credentials);
    } catch (error: any) {
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), extractStatus(error)),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const secretKey =
      (credentials.secretKey && String(credentials.secretKey).trim()) ||
      (credentials.apiKey && String(credentials.apiKey).trim()) ||
      (credentials.token && String(credentials.token).trim()) ||
      '';
    if (!secretKey) {
      return 'Secret key es obligatorio. Format: sk_live_* / sk_test_* / rk_*.';
    }
    if (!isValidSecretKey(secretKey)) {
      // Catch publishable key (pk_*) explicitly — common user mistake
      if (/^pk_(live|test)_/.test(secretKey)) {
        return 'Publishable key (pk_*) NO soportada. Server-side ops requieren secret key sk_*/rk_*.';
      }
      return 'Secret key inválido. Expected format: sk_live_* / sk_test_* / rk_live_* / rk_test_*.';
    }

    const accountId =
      (credentials.stripeAccountId && String(credentials.stripeAccountId).trim()) ||
      (credentials.accountId && String(credentials.accountId).trim()) ||
      '';
    if (accountId && !isValidStripeAccount(accountId)) {
      return 'Stripe Account ID inválido (expected acct_*).';
    }

    const apiVersion =
      (credentials.apiVersion && String(credentials.apiVersion).trim()) ||
      (credentials.stripeVersion && String(credentials.stripeVersion).trim()) ||
      '';
    if (apiVersion && !isValidStripeVersion(apiVersion)) {
      return 'API version inválido (expected formato YYYY-MM-DD, ej. 2024-04-10).';
    }

    return null;
  }

  private successResponse(
    info: StripeBalanceInfo,
    credentials: Record<string, any>,
  ): TestResult {
    const apiVersion =
      (credentials.apiVersion && String(credentials.apiVersion).trim()) ||
      (credentials.stripeVersion && String(credentials.stripeVersion).trim()) ||
      DEFAULT_STRIPE_VERSION;
    const stripeAccountId =
      (credentials.stripeAccountId && String(credentials.stripeAccountId).trim()) ||
      (credentials.accountId && String(credentials.accountId).trim()) ||
      '';
    const keyPreview = String(credentials.secretKey ?? credentials.apiKey ?? credentials.token ?? '').slice(0, 12);

    return {
      success: true,
      data: {
        message: `Stripe credentials OK for ${keyPreview}... (${info.environment} mode${stripeAccountId ? `, account ${stripeAccountId}` : ''}).`,
        environment:     info.environment,
        livemode:        info.livemode,
        available:       info.available,
        pending:         info.pending,
        stripeAccountId: stripeAccountId || undefined,
        apiVersion,
      },
    };
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    const secretKey = String(credentials.secretKey ?? credentials.apiKey ?? credentials.token ?? '');
    const env = inferEnvironmentFromKey(secretKey) ?? 'live';
    const apiVersion =
      (credentials.apiVersion && String(credentials.apiVersion).trim()) ||
      DEFAULT_STRIPE_VERSION;
    const stripeAccountId =
      (credentials.stripeAccountId && String(credentials.stripeAccountId).trim()) ||
      (credentials.accountId && String(credentials.accountId).trim()) ||
      '';
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note: 'Connection test skipped (STRIPE_TESTER_FORMAT_ONLY=1)',
        config: {
          environment:       env,
          apiVersion,
          stripeAccountId:   stripeAccountId || undefined,
          hasSecretKey:      true,
          hasSignatureSecret: !!credentials.signatureSecret,
          apiBaseUrl:        'https://api.stripe.com/v1',
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      stripe:        'stripe',
      stripeapi:     'stripe',
      stripepayment: 'stripe',
      stripepayments: 'stripe',
    };
    return typeMap[lower] || lower;
  }
}

export const stripeTester = new StripeTester();
export default stripeTester;
