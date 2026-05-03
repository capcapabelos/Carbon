// Tester de credenciales para QuickBooks Online
//
// Fase 20.6 — preflight real vía `getCompanyInfo` del schema layer
// (Fase 20.1). Antes era format-only (string validation). Ahora ejecuta
// HTTP `GET /v3/company/{realmId}/companyinfo/{realmId}` con OAuth2 Bearer
// header, parsea Fault response del QBO API, y traduce status codes
// 401/403/404/429 + network errors a mensajes user-friendly. Paridad con
// `postgres.tester.ts` (19.6) y `oracle.tester.ts` (18.6).
//
// Format-only fallback preservado vía `QUICKBOOKS_TESTER_FORMAT_ONLY=1`
// para entornos sin acceso de red (CI sin OAuth grant viable, etc.).

import { BaseTester, type TestResult } from './base';
import {
  getCompanyInfo,
  isValidRealmId,
  type QuickBooksCompanyInfo,
} from '@/lib/services/quickbooks/schema';

/**
 * Mapeo HTTP status / network error → mensaje user-friendly.
 *
 * QBO API surface returns Fault objects con `Error[0].Message + Detail`
 * que `quickbooksFetch` (schema layer) ya parsea y wrapea como
 * `'QuickBooks API: <msg>'`. Aquí mapeamos los common status codes a
 * orientación accionable para el user (re-auth, rate limit, scope, etc.).
 */
function getFriendlyError(message: string, status?: number): string {
  const m = String(message ?? '');
  const s = typeof status === 'number' ? status : NaN;

  if (s === 401 || /\b401\b/.test(m) || /unauthor/i.test(m) || /token.*(expired|invalid)/i.test(m))
    return 'OAuth token expired o inválido. Re-conecta QuickBooks (refresh grant).';
  if (s === 403 || /\b403\b/.test(m) || /forbidden/i.test(m) || /scope/i.test(m))
    return 'Insufficient scope. Re-auth con scope com.intuit.quickbooks.accounting.';
  if (s === 404 || /\b404\b/.test(m) || /realm.*not found/i.test(m) || /company.*not found/i.test(m))
    return 'Realm (Company) ID no encontrado. Verifica que el realmId concuerde con el OAuth grant.';
  if (s === 429 || /\b429\b/.test(m) || /rate.?limit/i.test(m) || /throttle/i.test(m))
    return 'Rate limit alcanzado en QBO API. Reintenta en unos segundos.';
  if (s === 500 || s === 502 || s === 503 || /\b50[0-3]\b/.test(m))
    return 'QuickBooks API responding 5xx — server-side issue, retry pronto.';
  if (m.includes('ECONNREFUSED'))
    return 'No se pudo conectar al servidor QuickBooks (connection refused).';
  if (m.includes('ETIMEDOUT') || /timeout/i.test(m))
    return 'Tiempo de conexión agotado al servidor QuickBooks.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Host quickbooks.api.intuit.com no encontrado (DNS).';
  if (/decrypt|cipher/i.test(m))
    return 'Error al descifrar credenciales. Reconecta QuickBooks.';
  if (/missing OAuth2 access token/i.test(m))
    return 'Falta access token. Re-conecta QuickBooks.';
  if (/invalid (or missing )?realmId/i.test(m))
    return 'Realm ID inválido (debe ser numérico, ≤ 20 dígitos).';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

/**
 * Status-code best-effort extractor desde el wrapped error message del
 * schema layer (`QuickBooks API: <msg>` o native fetch error). NO confiable
 * cuando el server returna Fault sin status leak — fallback a regex match.
 */
function extractStatus(err: any): number | undefined {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const m = String(err?.message ?? '');
  const match = m.match(/HTTP\s+(\d{3})/i) ?? m.match(/\b(401|403|404|429|500|502|503)\b/);
  return match ? Number(match[1]) : undefined;
}

class QuickBooksTester extends BaseTester {
  service = 'quickbooks';
  supportedTypes = ['quickbooks', 'quickbooksOAuth2', 'quickbooksOAuth2Api'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'quickbooks') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.QUICKBOOKS_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    try {
      const info = await getCompanyInfo(credentials as any);
      return this.successResponse(info);
    } catch (error: any) {
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), extractStatus(error)),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const accessToken =
      (credentials.accessToken && String(credentials.accessToken).trim()) ||
      (credentials.token && String(credentials.token).trim()) ||
      '';
    if (!accessToken) {
      return 'Access token es obligatorio. Conecta QuickBooks via OAuth2.';
    }

    const realmId =
      (credentials.realmId && String(credentials.realmId).trim()) ||
      (credentials.companyId && String(credentials.companyId).trim()) ||
      '';
    if (!realmId) {
      return 'Realm ID (Company ID) es obligatorio. Auto-populated post-grant Intuit App Center.';
    }
    if (!isValidRealmId(realmId)) {
      return 'Realm ID inválido (debe ser numérico, ≤ 20 dígitos).';
    }

    const env = credentials.environment;
    if (env !== undefined && env !== null && env !== '') {
      const validEnvs = ['production', 'sandbox'];
      if (!validEnvs.includes(String(env))) {
        return `Environment inválido. Valid: ${validEnvs.join(', ')}.`;
      }
    }

    return null;
  }

  private successResponse(info: QuickBooksCompanyInfo): TestResult {
    return {
      success: true,
      data: {
        message: `QuickBooks credentials OK for ${info.legalName || info.companyName || 'company'} (realm ${info.realmId}, ${info.environment}).`,
        legalName: info.legalName,
        companyName: info.companyName,
        country: info.country,
        currency: info.currency,
        realmId: info.realmId,
        environment: info.environment,
        fiscalYearStartMonth: info.fiscalYearStartMonth,
        supportedLanguages: info.supportedLanguages,
        createdAt: info.createdAt,
      },
    };
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    const env =
      credentials.environment === 'sandbox' ? 'sandbox' : 'production';
    const realmId =
      String(credentials.realmId ?? credentials.companyId ?? '');
    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note: 'Connection test skipped (QUICKBOOKS_TESTER_FORMAT_ONLY=1)',
        config: {
          environment: env,
          realmId,
          hasAccessToken: !!(credentials.accessToken || credentials.token),
          hasRefreshToken: !!credentials.refreshToken,
          hasClientId: !!credentials.clientId,
          apiBaseUrl:
            env === 'sandbox'
              ? 'https://sandbox-quickbooks.api.intuit.com'
              : 'https://quickbooks.api.intuit.com',
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      quickbooks: 'quickbooks',
      quickbooksapi: 'quickbooks',
      quickbooksoauth2: 'quickbooks',
      quickbooksoauth2api: 'quickbooks',
      quickbooksonline: 'quickbooks',
      qbo: 'quickbooks',
      qb: 'quickbooks',
      intuit: 'quickbooks',
      oauth2: 'quickbooks',
    };
    return typeMap[lower] || lower;
  }
}

export const quickbooksTester = new QuickBooksTester();
export default quickbooksTester;
