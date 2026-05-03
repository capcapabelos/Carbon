// Tester de credenciales para Supabase
//
// Fase 22.5 — preflight real vía `getOpenAPISpec` del schema layer (Fase 22.1).
// Pre-22.5 el Supabase tester hacía raw fetch al root path sin friendly-error
// mapping. Esta implementación añade:
//   · Format validation pre-flight (host URL well-formed, serviceRole JWT
//     plausible shape, defaultSchema valid identifier).
//   · Real preflight via `getOpenAPISpec` — HTTP `GET /rest/v1/` con
//     apikey + Bearer headers + OpenAPI 2.0 doc parsing + cross-tenant
//     spoof detection (creds.host === spec.host validation).
//   · Friendly error mapping para 401/403/404/429/5xx + ECONNREFUSED/
//     ETIMEDOUT/ENOTFOUND + host mismatch (cross-tenant abuse defense).
//   · Format-only fallback vía `SUPABASE_TESTER_FORMAT_ONLY=1` env var
//     (paridad QB Fase 20.6 / Stripe Fase 21.5).
//
// Returns shape canonical: `TestResult { success, data?, error? }`.
// Success data incluye: message, host, schemasAvailable[], tablesInPublic
// (count, sample), postgresVersion (best-effort from info.version).

import { BaseTester, type TestResult } from './base';
import {
  getOpenAPISpec,
  isValidSupabaseIdentifier,
  listTables,
  SupabaseHostMismatchError,
  SupabaseOpenAPIError,
} from '@/lib/services/supabase/schema';

/**
 * Mapeo HTTP status / network error → mensaje user-friendly.
 *
 * PostgREST devuelve `{message, hint, details, code}` que `getOpenAPISpec`
 * (schema layer) wrapea en `SupabaseOpenAPIError(status, message)`. Aquí
 * mapeamos common codes a guidance accionable.
 */
function getFriendlyError(message: string, status?: number): string {
  const m = String(message ?? '');
  const s = typeof status === 'number' ? status : NaN;

  // host mismatch — check FIRST antes que status-based heuristics (cross-tenant)
  if (/host mismatch|spoofed response/i.test(m)) {
    return 'Project host mismatch detected. Possible cross-tenant response or spoofed reply.';
  }

  if (s === 401 || /\b401\b/.test(m) || /unauthor/i.test(m) || /invalid.*api.?key|jwt/i.test(m))
    return 'Invalid service_role key. Check Supabase Dashboard → Project Settings → API. ' +
           'Note: anon key has insufficient access — handshake requires service_role.';
  if (s === 403 || /\b403\b/.test(m) || /forbidden/i.test(m))
    return 'Forbidden. Service role may have been revoked or RLS policy blocks the request.';
  if (s === 404 || /\b404\b/.test(m) || /not.found|no.such/i.test(m))
    return 'Endpoint not found. Verify the project URL is `https://<ref>.supabase.co` (no trailing path).';
  if (
    s === 429 || /\b429\b/.test(m) ||
    /rate.?limit/i.test(m) || /throttle/i.test(m) ||
    /too many requests/i.test(m)
  )
    return 'Rate limited by PostgREST. Retry with exponential backoff.';
  if (
    s === 500 || s === 502 || s === 503 || s === 504 || /\b50[0-4]\b/.test(m) ||
    /internal server error|service unavailable|bad gateway|gateway timeout/i.test(m)
  )
    return 'Supabase service error. Check status.supabase.com.';
  if (m.includes('ECONNREFUSED'))
    return 'Could not connect to Supabase project (connection refused). Check the project URL.';
  if (m.includes('ETIMEDOUT') || /timeout/i.test(m))
    return 'Connection timed out reaching Supabase project.';
  if (m.includes('ENOTFOUND') || m.includes('EAI_AGAIN'))
    return 'Project host not found (DNS). Verify the `<ref>.supabase.co` URL.';
  if (/decrypt|cipher/i.test(m))
    return 'Error decrypting credentials. Re-enter Supabase service_role key.';
  if (/invalid JSON|not a valid OpenAPI/i.test(m))
    return 'Project did not return a valid PostgREST OpenAPI document. Possible misconfiguration.';
  if (/host credential is required/i.test(m))
    return 'Project URL is required (formato: `https://<ref>.supabase.co`).';
  if (/serviceRole credential is required/i.test(m))
    return 'service_role key is required.';

  return m.length > 200 ? m.substring(0, 200) + '...' : m;
}

/**
 * Status-code best-effort extractor desde el wrapped error del schema layer.
 * `SupabaseOpenAPIError` exposes `.status` directly; otros errors se intentan
 * via regex match.
 */
function extractStatus(err: any): number | undefined {
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  const m = String(err?.message ?? '');
  const match = m.match(/HTTP\s+(\d{3})/i) ?? m.match(/\b(401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

/**
 * Plausible-JWT format check — service_role keys son JWTs con 3 parts
 * separated by dots. NO verificamos firma (requiere shared secret), solo
 * shape básico para catch typos.
 */
function isPlausibleJwt(s: string): boolean {
  if (typeof s !== 'string' || s.length < 30) return false;
  const parts = s.split('.');
  return parts.length === 3 && parts.every((p) => p.length > 0);
}

class SupabaseTester extends BaseTester {
  service = 'supabase';
  supportedTypes = ['supabase', 'supabaseApi', 'serviceRole'];

  async test(credentialType: string, credentials: Record<string, any>): Promise<TestResult> {
    const normalizedType = this.normalizeCredentialType(credentialType);
    if (normalizedType !== 'supabase') {
      return {
        success: false,
        error: `Unsupported credential type: ${credentialType}. Supported: ${this.supportedTypes.join(', ')}`,
      };
    }

    const formatErr = this.validateFormat(credentials);
    if (formatErr) return { success: false, error: formatErr };

    if (process.env.SUPABASE_TESTER_FORMAT_ONLY === '1') {
      return this.formatOnlyResponse(credentials);
    }

    const defaultSchema =
      (typeof credentials.defaultSchema === 'string' && credentials.defaultSchema.trim())
        ? credentials.defaultSchema.trim()
        : 'public';

    try {
      const spec = await getOpenAPISpec(credentials);
      // Best-effort tables count for default schema (not fatal if fails)
      let tableSample: string[] = [];
      let tableCount = 0;
      try {
        const tables = await listTables(credentials, defaultSchema);
        tableCount = tables.length;
        tableSample = tables.slice(0, 5).map((t) => t.name);
      } catch {
        // Schema might not be exposed — keep going, tester succeeded.
      }
      return this.successResponse(spec, credentials, defaultSchema, tableCount, tableSample);
    } catch (error: any) {
      if (error instanceof SupabaseHostMismatchError) {
        return {
          success: false,
          error: `Host mismatch: spec=${error.specHost} creds=${error.credsHost} (possible spoofed/cross-tenant response).`,
        };
      }
      const status = error instanceof SupabaseOpenAPIError ? error.status : extractStatus(error);
      return {
        success: false,
        error: getFriendlyError(String(error?.message ?? 'unknown'), status),
      };
    }
  }

  private validateFormat(credentials: Record<string, any>): string | null {
    const host = (credentials.host && String(credentials.host).trim()) ||
                 (credentials.url && String(credentials.url).trim()) ||
                 '';
    if (!host) {
      return 'Project URL es obligatorio. Format: `https://<ref>.supabase.co`.';
    }
    if (!/^https?:\/\//i.test(host)) {
      return 'Project URL debe empezar con `https://` (ej. `https://abcd.supabase.co`).';
    }
    try {
      // eslint-disable-next-line no-new
      new URL(host);
    } catch {
      return 'Project URL inválido. Format esperado: `https://<ref>.supabase.co`.';
    }

    const serviceRole =
      (credentials.serviceRole && String(credentials.serviceRole).trim()) ||
      (credentials.apiKey && String(credentials.apiKey).trim()) ||
      (credentials.token && String(credentials.token).trim()) ||
      '';
    if (!serviceRole) {
      return 'service_role key es obligatorio.';
    }
    if (!isPlausibleJwt(serviceRole)) {
      // Reject obvious wrong shapes — anon-or-service_role keys son JWTs
      return 'service_role key inválido. Expected JWT format `<header>.<payload>.<signature>`. ' +
             'Encuentra en Supabase Dashboard → Project Settings → API.';
    }

    const defaultSchema =
      (credentials.defaultSchema && String(credentials.defaultSchema).trim()) || '';
    if (defaultSchema && !isValidSupabaseIdentifier(defaultSchema)) {
      return `Default schema inválido '${defaultSchema}'. Expected identifier 1-63 chars, start with letter/underscore.`;
    }

    return null;
  }

  private successResponse(
    spec: any,
    credentials: Record<string, any>,
    defaultSchema: string,
    tableCount: number,
    tableSample: string[],
  ): TestResult {
    const host = String(credentials.host ?? credentials.url ?? '').replace(/\/+$/, '');
    const hostname = (() => {
      try { return new URL(host).hostname; } catch { return host; }
    })();
    const postgresVersion = typeof spec?.info?.version === 'string' ? spec.info.version : 'unknown';

    return {
      success: true,
      data: {
        message: `Supabase credentials OK for ${hostname} (schema: ${defaultSchema}, ${tableCount} table${tableCount === 1 ? '' : 's'}).`,
        host:             hostname,
        defaultSchema,
        tablesInDefault:  tableCount,
        tableSample,
        postgresVersion,
      },
    };
  }

  private formatOnlyResponse(credentials: Record<string, any>): TestResult {
    const host = String(credentials.host ?? credentials.url ?? '').replace(/\/+$/, '');
    const hostname = (() => {
      try { return new URL(host).hostname; } catch { return host; }
    })();
    const defaultSchema =
      (credentials.defaultSchema && String(credentials.defaultSchema).trim()) || 'public';

    return {
      success: true,
      data: {
        message: 'Credentials format is valid',
        note:    'Connection test skipped (SUPABASE_TESTER_FORMAT_ONLY=1)',
        config: {
          host:               hostname,
          defaultSchema,
          hasServiceRole:     !!credentials.serviceRole,
          hasAnonKey:         !!credentials.anonKey,
          apiBaseUrl:         `${host}/rest/v1`,
        },
      },
    };
  }

  private normalizeCredentialType(type: string): string {
    const lower = String(type ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const typeMap: Record<string, string> = {
      supabase:        'supabase',
      supabaseapi:     'supabase',
      servicerole:     'supabase',
      supabaseservicerole: 'supabase',
    };
    return typeMap[lower] || lower;
  }
}

export const supabaseTester = new SupabaseTester();
export default supabaseTester;
