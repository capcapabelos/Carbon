// lib/workers/adapters/restapi-adapter.ts
// Execution engine for REST API source webhooks. Shared by the synchronous
// /run route and the async webhook worker. Given the credential's domain config
// and a webhook, it:
//   1. resolves the target URL (protocol + host + port + path),
//   2. applies the matching domain's auth (None/Basic/Bearer/API key header|query),
//   3. re-runs the SSRF guard at execution time (DNS-rebinding defence),
//   4. fires the request and returns a structured result.

import { validateExternalUrl } from '@/lib/ml/registry/external-url-guard';

export interface DomainConfig {
  id?: string;
  protocol?: string;        // 'HTTPS' | 'HTTP'
  url?: string;             // base host, e.g. 'api.example.com'
  auth?: string;            // 'None' | 'Basic' | 'Bearer Token' | 'API key' | 'OAuth 2.0'
  port?: string | number;
  username?: string;
  password?: string;
  bearerToken?: string;
  apiKeyName?: string;
  apiKeyValue?: string;
  apiKeyLocation?: string;  // 'header' | 'query'
}

export interface WebhookConfig {
  method: string;
  domain_url: string;
  path?: string | null;
  headers?: Record<string, string> | null;
  body?: string | null;
}

export interface WebhookResult {
  status: number;
  ok: boolean;
  body: string;
  durationMs: number;
  requestUrl: string;
  requestMethod: string;
}

const RESPONSE_BODY_CAP = 10_000;
const stripScheme = (s: string) =>
  String(s || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '').trim();

/** Match the webhook's domain_url to one of the credential's configured domains
 *  (exact host first, then a containment fallback). The matched domain carries
 *  the auth + port applied to the request. */
export function findDomain(domains: DomainConfig[], domainUrl: string): DomainConfig | undefined {
  const target = stripScheme(domainUrl).toLowerCase();
  if (!target) return undefined;
  const exact = domains.find(d => stripScheme(d.url || '').toLowerCase() === target);
  if (exact) return exact;
  return domains.find(d => {
    const h = stripScheme(d.url || '').toLowerCase();
    return !!h && target.includes(h);
  });
}

/** Build the absolute target URL from the matched domain + the webhook path. */
export function buildWebhookUrl(domain: DomainConfig | undefined, webhook: WebhookConfig): string {
  const protocol = String(domain?.protocol || 'HTTPS').toLowerCase() === 'http' ? 'http' : 'https';
  const host = stripScheme(domain?.url || webhook.domain_url);
  const rawPath = String(webhook.path || '').trim();
  const path = rawPath ? (rawPath.startsWith('/') ? rawPath : `/${rawPath}`) : '';
  const u = new URL(`${protocol}://${host}${path}`);
  const port = domain?.port != null ? parseInt(String(domain.port), 10) : NaN;
  if (!Number.isNaN(port) && port > 0) u.port = String(port);
  return u.toString();
}

/** Apply the domain's auth mode to the outbound request (mutates `headers`,
 *  and `u` for query-param API keys). */
function applyAuth(headers: Record<string, string>, u: URL, domain: DomainConfig | undefined): void {
  const auth = domain?.auth || 'None';
  if (auth === 'Basic') {
    const token = Buffer.from(`${domain?.username || ''}:${domain?.password || ''}`).toString('base64');
    headers['Authorization'] = `Basic ${token}`;
  } else if (auth === 'Bearer Token') {
    headers['Authorization'] = `Bearer ${domain?.bearerToken || ''}`;
  } else if (auth === 'API key') {
    const name = String(domain?.apiKeyName || '').trim();
    const value = String(domain?.apiKeyValue || '');
    if (name) {
      if (String(domain?.apiKeyLocation || 'header') === 'query') u.searchParams.set(name, value);
      else headers[name] = value;
    }
  } else if (auth === 'OAuth 2.0') {
    // The UI surfaces "No OAuth 2.0 Clients are available" — there's no
    // client-credentials config to exchange yet, so we fail clearly rather
    // than fire an unauthenticated request.
    throw new Error('OAuth 2.0 outbound application is not configured for this domain.');
  }
}

/** Redact a query-string API key so the persisted request_url never leaks it. */
function redactUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const [k] of u.searchParams) {
      if (/api[-_]?key|token|secret|password/i.test(k)) u.searchParams.set(k, '***');
    }
    return u.toString();
  } catch {
    return url;
  }
}

/** Execute a webhook against its domain. Throws on SSRF violation, OAuth-not-
 *  configured, network error, or timeout; returns a structured result otherwise
 *  (including non-2xx — `ok` reflects the HTTP status). */
export async function executeWebhook(
  creds: { domains?: DomainConfig[] } | null | undefined,
  webhook: WebhookConfig,
  timeoutMs = 15_000,
): Promise<WebhookResult> {
  const domains: DomainConfig[] = Array.isArray(creds?.domains) ? creds!.domains! : [];
  const domain = findDomain(domains, webhook.domain_url);
  const u = new URL(buildWebhookUrl(domain, webhook));

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  for (const [k, v] of Object.entries(webhook.headers || {})) {
    if (typeof v === 'string') headers[k] = v;
  }
  applyAuth(headers, u, domain);

  const finalUrl = u.toString();
  // Re-validate at execution time — blocks private/loopback/metadata targets
  // even if the host flipped to a private IP since configuration (DNS rebinding).
  await validateExternalUrl(finalUrl);

  const method = String(webhook.method || 'POST').toUpperCase();
  // GET/HEAD/TRACE carry no request body (HTTP semantics).
  const hasBody = !['GET', 'HEAD', 'TRACE'].includes(method)
    && webhook.body != null
    && String(webhook.body).trim() !== '';

  const started = Date.now();
  const resp = await fetch(finalUrl, {
    method,
    headers,
    body: hasBody ? String(webhook.body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
    // Don't auto-follow redirects: a 3xx to an internal host would bypass the
    // SSRF guard we just ran on the original URL.
    redirect: 'manual',
  });
  const text = await resp.text().catch(() => '');
  const durationMs = Date.now() - started;

  return {
    status: resp.status,
    ok: resp.ok,
    body: text.length > RESPONSE_BODY_CAP ? text.slice(0, RESPONSE_BODY_CAP) : text,
    durationMs,
    requestUrl: redactUrl(finalUrl),
    requestMethod: method,
  };
}
