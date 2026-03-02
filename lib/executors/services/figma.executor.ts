// lib/executors/services/figma.executor.ts
// ============================================================================
// Figma Executor — file access + trigger webhook support
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

const FIGMA_API = 'https://api.figma.com/v1';

export const figmaExecutor: ServiceExecutor = {
  name: 'Figma',

  supportedOperations: [
    // Trigger events (FigmaTrigger node)
    'trigger:fileComment',
    'trigger:fileDelete',
    'trigger:fileUpdate',
    'trigger:fileVersionUpdate',
    'trigger:libraryPublish',
    // Convenience: webhook management
    'webhook:create',
    'webhook:delete',
    'webhook:getAll',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── Trigger webhook management ──
      case 'webhook:create':   return await createWebhook(parameters, credentials);
      case 'webhook:delete':   return await deleteWebhook(parameters, credentials);
      case 'webhook:getAll':   return await getAllWebhooks(parameters, credentials);

      // ── Trigger event processing ──
      case 'trigger:fileComment':
      case 'trigger:fileDelete':
      case 'trigger:fileUpdate':
      case 'trigger:fileVersionUpdate':
      case 'trigger:libraryPublish':
        return await processTriggerEvent(parameters, operation);

      default:
        return { success: false, error: `Figma: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await fetch(`${FIGMA_API}/me`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Figma API returned ${res.status}` };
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
  return creds.personalAccessToken || creds.accessToken || creds.token || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return { 'X-Figma-Token': getToken(creds) };
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const headers: Record<string, string> = {
      ...authHeaders(creds),
      'Content-Type': 'application/json',
    };

    const res = await fetch(`${FIGMA_API}${path}`, {
      method,
      headers,
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.err || JSON.stringify(data);
      return { success: false, error: `Figma API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Figma request failed: ${error.message}` };
  }
}

// ============================================================================
// WEBHOOK MANAGEMENT (for Figma Trigger setup)
// ============================================================================

/**
 * Figma webhooks API: POST /v2/webhooks
 * Docs: https://www.figma.com/developers/api#webhooks
 */
async function createWebhook(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.teamId) return { success: false, error: 'teamId is required' };
  if (!params.triggerOn) return { success: false, error: 'triggerOn (event_type) is required' };
  if (!params.callbackUrl) return { success: false, error: 'callbackUrl is required' };

  // Map our triggerOn values to Figma event types
  const eventMap: Record<string, string> = {
    fileComment: 'FILE_COMMENT',
    fileDelete: 'FILE_DELETE',
    fileUpdate: 'FILE_UPDATE',
    fileVersionUpdate: 'FILE_VERSION_UPDATE',
    libraryPublish: 'LIBRARY_PUBLISH',
  };

  const eventType = eventMap[params.triggerOn] || params.triggerOn;

  try {
    const res = await fetch('https://api.figma.com/v2/webhooks', {
      method: 'POST',
      headers: {
        ...authHeaders(creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        event_type: eventType,
        team_id: params.teamId,
        endpoint: params.callbackUrl,
        passcode: params.passcode || '',
        description: params.description || `Webhook for ${eventType}`,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || JSON.stringify(data);
      return { success: false, error: `Figma webhook creation ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Webhook creation failed: ${error.message}` };
  }
}

async function deleteWebhook(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.webhookId) return { success: false, error: 'webhookId is required' };

  try {
    const res = await fetch(`https://api.figma.com/v2/webhooks/${params.webhookId}`, {
      method: 'DELETE',
      headers: authHeaders(creds),
    });

    if (res.status === 200 || res.status === 204) {
      return { success: true, data: { deleted: true } };
    }

    const data = await res.json().catch(() => ({}));
    return { success: false, error: `Figma webhook delete ${res.status}: ${data?.message || 'Unknown error'}` };
  } catch (error: any) {
    return { success: false, error: `Webhook delete failed: ${error.message}` };
  }
}

async function getAllWebhooks(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.teamId) return { success: false, error: 'teamId is required' };

  try {
    const res = await fetch(`https://api.figma.com/v2/teams/${params.teamId}/webhooks`, {
      headers: authHeaders(creds),
    });

    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: `Figma API ${res.status}: ${data?.message || JSON.stringify(data)}` };
    }

    return { success: true, data: data.webhooks || data };
  } catch (error: any) {
    return { success: false, error: `Get webhooks failed: ${error.message}` };
  }
}

// ============================================================================
// TRIGGER EVENT PROCESSING
// ============================================================================

/**
 * Process an incoming Figma webhook payload.
 * The webhook infrastructure delivers the raw POST body here.
 */
async function processTriggerEvent(
  params: Record<string, any>,
  eventType: string,
): Promise<ExecuteResponse> {
  const body = params.body || params;

  return {
    success: true,
    data: {
      event_type: body.event_type || eventType,
      team_id: body.team_id,
      file_key: body.file_key,
      file_name: body.file_name,
      timestamp: body.timestamp || body.created_at,
      triggered_by: body.triggered_by,
      // Include full payload for flexibility
      payload: body,
    },
    meta: { type: 'trigger', eventType },
  };
}