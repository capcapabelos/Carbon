// lib/executors/services/facebookGraph.executor.ts
// ============================================================================
// Facebook Graph API Executor — generic Graph API + Trigger webhook support
// ============================================================================
//
// NOTE: The Facebook Graph API node is a *raw* API node — no resource:operation
// pattern. Users specify httpRequestMethod, node, edge, etc. directly.
// We expose it as 'graphApi:request' plus trigger support.
//
// The Facebook Trigger node is webhook-based (setup handled elsewhere),
// but we include 'trigger:verifyWebhook' for completeness.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const facebookGraphExecutor: ServiceExecutor = {
  name: 'Facebook Graph API',

  supportedOperations: [
    'graphApi:request',   // Raw Graph API call (the main node)
    'graphApi:get',       // Convenience alias
    'graphApi:post',      // Convenience alias
    'graphApi:delete',    // Convenience alias
    'trigger:webhook',    // Facebook Trigger — process incoming webhook
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'graphApi:request':
      case 'graphApi:get':
      case 'graphApi:post':
      case 'graphApi:delete':
        return await graphApiRequest(parameters, credentials, operation);

      case 'trigger:webhook':
        return await processWebhook(parameters, credentials);

      default:
        return { success: false, error: `Facebook Graph: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const token = credentials.accessToken || credentials.token || '';
      if (!token) return { success: false, error: 'No access token provided' };

      const res = await fetch(`https://graph.facebook.com/v18.0/me?access_token=${token}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { success: false, error: `Facebook API ${res.status}: ${data?.error?.message || 'Unknown error'}` };
      }

      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

function buildGraphUrl(params: Record<string, any>, creds: ResolvedCredentials): string {
  const host = params.hostUrl || 'graph.facebook.com';
  const version = params.graphApiVersion || 'v18.0';
  const node = params.node || 'me';
  const edge = params.edge || '';

  let url = `https://${host}`;
  if (version) url += `/${version}`;
  url += `/${node}`;
  if (edge) url += `/${edge}`;

  // Add access token
  const token = getToken(creds);
  const separator = url.includes('?') ? '&' : '?';
  url += `${separator}access_token=${token}`;

  return url;
}

function buildQueryParams(params: Record<string, any>): string {
  const parts: string[] = [];
  const options = params.options || {};

  // Fields
  const fields = options.fields?.field || [];
  if (fields.length > 0) {
    const fieldNames = fields.map((f: any) => f.name).filter(Boolean);
    if (fieldNames.length > 0) parts.push(`fields=${fieldNames.join(',')}`);
  }

  // Custom query parameters
  const queryParams = options.queryParameters?.parameter || [];
  for (const qp of queryParams) {
    if (qp.name && qp.value !== undefined) {
      parts.push(`${encodeURIComponent(qp.name)}=${encodeURIComponent(qp.value)}`);
    }
  }

  return parts.length > 0 ? `&${parts.join('&')}` : '';
}

// ============================================================================
// GRAPH API REQUEST (main operation)
// ============================================================================

async function graphApiRequest(
  params: Record<string, any>,
  creds: ResolvedCredentials,
  operationHint?: string,
): Promise<ExecuteResponse> {
  try {
    // Determine HTTP method
    let method: string;
    if (operationHint && ['get', 'post', 'delete'].includes(operationHint)) {
      method = operationHint.toUpperCase();
    } else {
      method = (params.httpRequestMethod || 'GET').toUpperCase();
    }

    // Build URL
    let url = buildGraphUrl(params, creds);
    url += buildQueryParams(params);

    // Build request options
    const fetchOptions: RequestInit = { method };

    if (method === 'POST') {
      if (params.sendBinaryData && params.binaryData) {
        // Binary upload — expect base64 or Buffer
        const boundary = '----FormBoundary' + Date.now();
        fetchOptions.headers = {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
        };
        // In practice the binary handling would depend on the runtime
        // For now, support JSON body as fallback
        if (params.body) {
          fetchOptions.headers = { 'Content-Type': 'application/json' };
          fetchOptions.body = typeof params.body === 'string' ? params.body : JSON.stringify(params.body);
        }
      } else if (params.body) {
        fetchOptions.headers = { 'Content-Type': 'application/json' };
        fetchOptions.body = typeof params.body === 'string' ? params.body : JSON.stringify(params.body);
      }
    }

    const res = await fetch(url, fetchOptions);

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const errMsg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `Facebook Graph API ${res.status}: ${errMsg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Facebook Graph request failed: ${error.message}` };
  }
}

// ============================================================================
// TRIGGER WEBHOOK
// ============================================================================

/**
 * Process an incoming Facebook webhook payload.
 *
 * The actual webhook endpoint (GET for verification, POST for events)
 * is handled by the webhook infrastructure. This function processes
 * the payload once it arrives.
 *
 * For verification (GET): expects params.hub_mode, hub_verify_token, hub_challenge
 * For events (POST):      expects params.body with the webhook payload
 */
async function processWebhook(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  // ── Webhook verification (GET request from Facebook) ──
  if (params.hub_mode === 'subscribe') {
    const verifyToken = creds.verifyToken || creds.appSecret || '';
    if (params.hub_verify_token === verifyToken) {
      return {
        success: true,
        data: { challenge: params.hub_challenge },
        meta: { type: 'verification' },
      };
    }
    return { success: false, error: 'Webhook verification failed: token mismatch' };
  }

  // ── Incoming event (POST from Facebook) ──
  const body = params.body || params;

  // Facebook sends: { object: 'page', entry: [...] }
  if (!body.object || !body.entry) {
    return { success: false, error: 'Invalid webhook payload: missing object or entry' };
  }

  // Flatten changes from all entries
  const changes: any[] = [];
  for (const entry of body.entry) {
    if (entry.changes) {
      for (const change of entry.changes) {
        changes.push({
          entryId: entry.id,
          time: entry.time,
          field: change.field,
          value: change.value,
        });
      }
    }
    // Some subscriptions use 'messaging' instead of 'changes'
    if (entry.messaging) {
      for (const msg of entry.messaging) {
        changes.push({
          entryId: entry.id,
          time: entry.time,
          field: 'messaging',
          value: msg,
        });
      }
    }
  }

  return {
    success: true,
    data: changes,
    meta: {
      object: body.object,
      totalEntries: body.entry.length,
      totalChanges: changes.length,
    },
  };
}