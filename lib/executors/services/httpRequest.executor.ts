// lib/executors/services/httpRequest.executor.ts
// ============================================================================
// HTTP Request Executor — generic HTTP client for any URL/API
// The "Swiss Army Knife" — no resource/operation, just method + url + params
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const httpRequestExecutor: ServiceExecutor = {
  name: 'HTTP Request',

  supportedOperations: ['request:execute'],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters, credentials } = request;
    return await executeHttpRequest(parameters, credentials);
  },

  async testConnection(credentials: ResolvedCredentials) {
    // HTTP Request doesn't have a fixed service to test —
    // credentials are validated when the actual request is made
    return { success: true };
  },
};

// ============================================================================
// MAIN EXECUTION
// ============================================================================

async function executeHttpRequest(
  params: Record<string, any>,
  credentials: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const method = (params.method || 'GET').toUpperCase();
  let url = params.url || '';

  if (!url) {
    return { success: false, error: 'URL is required' };
  }

  // Ensure protocol
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `https://${url}`;
  }

  // ── Build query parameters ──────────────────────────────────────────────
  if (params.sendQuery) {
    const queryObj = buildKeyValueMap(
      params.specifyQuery,
      params.queryParameters,
      params.jsonQuery,
    );
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(queryObj)) {
      qs.append(k, String(v));
    }
    const qsStr = qs.toString();
    if (qsStr) {
      url += (url.includes('?') ? '&' : '?') + qsStr;
    }
  }

  // ── Build headers ───────────────────────────────────────────────────────
  const headers: Record<string, string> = {};

  if (params.sendHeaders) {
    const headerObj = buildKeyValueMap(
      params.specifyHeaders,
      params.headerParameters,
      params.jsonHeaders,
    );
    for (const [k, v] of Object.entries(headerObj)) {
      headers[k] = String(v);
    }
  }

  // ── Apply authentication ────────────────────────────────────────────────
  applyAuth(headers, params, credentials);

  // ── Build body ──────────────────────────────────────────────────────────
  let body: string | undefined;

  if (params.sendBody && !['GET', 'HEAD'].includes(method)) {
    const contentType = params.contentType || 'json';

    switch (contentType) {
      case 'json': {
        const bodyObj = buildKeyValueMap(
          params.specifyBody,
          params.bodyParameters,
          params.jsonBody,
        );
        body = JSON.stringify(bodyObj);
        if (!headers['Content-Type'] && !headers['content-type']) {
          headers['Content-Type'] = 'application/json';
        }
        break;
      }
      case 'form-urlencoded': {
        const formObj = buildKeyValueMap('keypair', params.bodyParameters, undefined);
        const formData = new URLSearchParams();
        for (const [k, v] of Object.entries(formObj)) {
          formData.append(k, String(v));
        }
        body = formData.toString();
        if (!headers['Content-Type'] && !headers['content-type']) {
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        break;
      }
      case 'raw': {
        body = params.rawBody || '';
        const rawCt = params.rawContentType || 'text/plain';
        if (!headers['Content-Type'] && !headers['content-type']) {
          headers['Content-Type'] = rawCt;
        }
        break;
      }
      case 'multipart-form-data': {
        // For multipart, we let the browser/runtime set the boundary
        // by NOT setting Content-Type explicitly
        const formObj = buildKeyValueMap('keypair', params.bodyParameters, undefined);
        const formData = new URLSearchParams();
        for (const [k, v] of Object.entries(formObj)) {
          formData.append(k, String(v));
        }
        body = formData.toString();
        break;
      }
      default:
        break;
    }
  }

  // ── Options ─────────────────────────────────────────────────────────────
  const options = params.options || {};
  const timeout = options.timeout || 10000;
  const redirectOpts = options.redirect?.redirect || {};
  const followRedirects = redirectOpts.followRedirects !== false;

  // ── Execute request ─────────────────────────────────────────────────────
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const fetchOptions: RequestInit = {
      method,
      headers,
      signal: controller.signal,
      redirect: followRedirects ? 'follow' : 'manual',
    };

    if (body && !['GET', 'HEAD'].includes(method)) {
      fetchOptions.body = body;
    }

    const response = await fetch(url, fetchOptions);
    clearTimeout(timer);

    // ── Parse response ──────────────────────────────────────────────────
    const responseOpts = options.response?.response || {};
    const responseFormat = responseOpts.responseFormat || 'autodetect';
    const fullResponse = responseOpts.fullResponse || false;

    let responseData: any;

    if (responseFormat === 'text') {
      responseData = await response.text();
    } else if (responseFormat === 'file') {
      // Return binary info
      const buffer = await response.arrayBuffer();
      responseData = {
        mimeType: response.headers.get('content-type') || 'application/octet-stream',
        fileSize: buffer.byteLength,
        fileName: extractFileName(response, url),
      };
    } else {
      // autodetect or json
      const ct = response.headers.get('content-type') || '';
      const text = await response.text();

      if (ct.includes('json') || responseFormat === 'json') {
        try {
          responseData = JSON.parse(text);
        } catch {
          responseData = text;
        }
      } else {
        responseData = text;
      }
    }

    // ── Build output ────────────────────────────────────────────────────
    if (fullResponse) {
      const respHeaders: Record<string, string> = {};
      response.headers.forEach((v, k) => { respHeaders[k] = v; });

      return {
        success: response.ok,
        data: {
          statusCode: response.status,
          statusMessage: response.statusText,
          headers: respHeaders,
          body: responseData,
        },
        meta: { statusCode: response.status },
      };
    }

    if (!response.ok) {
      const errorMsg = typeof responseData === 'string'
        ? responseData.slice(0, 500)
        : JSON.stringify(responseData).slice(0, 500);
      return {
        success: false,
        error: `HTTP ${response.status} ${response.statusText}: ${errorMsg}`,
        data: responseData,
        meta: { statusCode: response.status },
      };
    }

    return {
      success: true,
      data: responseData,
      meta: { statusCode: response.status },
    };
  } catch (err: any) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      return { success: false, error: `Request timed out after ${timeout}ms` };
    }
    return { success: false, error: err.message || 'Unknown HTTP error' };
  }
}

// ============================================================================
// AUTH HELPERS
// ============================================================================

function applyAuth(
  headers: Record<string, string>,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): void {
  const authType = params.authentication;

  if (authType === 'none' || !authType) return;

  if (authType === 'genericCredentialType') {
    const generic = params.genericAuthType;

    switch (generic) {
      case 'httpBearerAuth': {
        const token = creds.token || creds.accessToken || '';
        if (token) headers['Authorization'] = `Bearer ${token}`;
        break;
      }
      case 'httpBasicAuth': {
        const user = creds.username || creds.user || '';
        const pass = creds.password || '';
        if (user || pass) {
          const encoded = typeof btoa === 'function'
            ? btoa(`${user}:${pass}`)
            : Buffer.from(`${user}:${pass}`).toString('base64');
          headers['Authorization'] = `Basic ${encoded}`;
        }
        break;
      }
      case 'httpHeaderAuth': {
        const name = creds.headerName || creds.name || 'Authorization';
        const value = creds.headerValue || creds.value || creds.token || '';
        if (value) headers[name] = value;
        break;
      }
      case 'httpQueryAuth': {
        // Query auth is handled by appending to URL — credentials
        // contain queryName + queryValue, but since we already built
        // the URL, we need to append here
        // The API route should handle this, but as fallback:
        break;
      }
      case 'httpDigestAuth': {
        // Digest auth requires challenge-response — not feasible in
        // a single fetch. For now, fall back to Basic.
        const user = creds.username || creds.user || '';
        const pass = creds.password || '';
        if (user || pass) {
          const encoded = typeof btoa === 'function'
            ? btoa(`${user}:${pass}`)
            : Buffer.from(`${user}:${pass}`).toString('base64');
          headers['Authorization'] = `Basic ${encoded}`;
        }
        break;
      }
    }
  }

  // predefinedCredentialType — the credential is from another service
  // (e.g. githubApi) so it has accessToken/apiKey already
  if (authType === 'predefinedCredentialType') {
    const token = creds.accessToken || creds.apiKey || creds.token || '';
    if (token) headers['Authorization'] = `Bearer ${token}`;
  }
}

// ============================================================================
// UTILITIES
// ============================================================================

/**
 * Builds a flat key-value object from either keypair fixedCollection or JSON string
 */
function buildKeyValueMap(
  mode: string | undefined,
  keypairCollection: any,
  jsonString: string | object | undefined,
): Record<string, any> {
  if (mode === 'json' && jsonString) {
    if (typeof jsonString === 'string') {
      try { return JSON.parse(jsonString); } catch { return {}; }
    }
    return jsonString as Record<string, any>;
  }

  // keypair mode — extract from fixedCollection structure
  const result: Record<string, any> = {};
  const entries = keypairCollection?.parameters || [];
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      if (entry.name) {
        result[entry.name] = entry.value ?? '';
      }
    }
  }
  return result;
}

/**
 * Try to extract a filename from Content-Disposition header or URL
 */
function extractFileName(response: Response, url: string): string {
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
  if (match?.[1]) return match[1].replace(/['"]/g, '');

  try {
    const pathname = new URL(url).pathname;
    const segments = pathname.split('/').filter(Boolean);
    return segments[segments.length - 1] || 'download';
  } catch {
    return 'download';
  }
}
