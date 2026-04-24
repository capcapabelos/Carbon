// lib/executors/services/whatsapp.executor.ts
// ============================================================================
// WhatsApp Business Cloud Executor — messages, media + webhook trigger
// Uses Facebook Graph API v18.0
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API = 'https://graph.facebook.com/v18.0';

export const whatsappExecutor: ServiceExecutor = {
  name: 'WhatsApp Business Cloud',

  supportedOperations: [
    'message:send', 'message:sendTemplate',
    'media:mediaUpload', 'media:mediaUrlGet', 'media:mediaDelete',
    'trigger:webhook',
  ],

  supportedContracts: ['governed', 'outbound'],

  defaultContractPerOperation: {
    // Message sends — customer communication impulsada por OT
    'message:send':         'outbound',
    'message:sendTemplate': 'outbound',

    // Media upload — parte del send pipeline
    'media:mediaUpload': 'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'message:send':         return await sendMessage(parameters, credentials);
      case 'message:sendTemplate': return await sendTemplate(parameters, credentials);
      case 'media:mediaUpload':    return await uploadMedia(parameters, credentials);
      case 'media:mediaUrlGet':    return await getMediaUrl(parameters, credentials);
      case 'media:mediaDelete':    return await deleteMedia(parameters, credentials);
      case 'trigger:webhook':      return await handleWebhook(parameters);
      default:
        return { success: false, error: `WhatsApp: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const phoneId = credentials.phoneNumberId || '';
      if (!phoneId) return { success: false, error: 'phoneNumberId is required' };
      const res = await waFetch('GET', `/${phoneId}`, credentials);
      return res.success ? { success: true } : res;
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

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type': 'application/json',
  };
}

async function waFetch(method: string, path: string, creds: ResolvedCredentials, body?: any): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${GRAPH_API}${path}`, {
      method,
      headers: headers(creds),
      ...(body && { body: JSON.stringify(body) }),
    });
    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || JSON.stringify(data);
      return { success: false, error: `WhatsApp API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `WhatsApp request failed: ${error.message}` };
  }
}

// ============================================================================
// MESSAGE OPERATIONS
// ============================================================================

async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const phoneId = params.phoneNumberId || creds.phoneNumberId;
  if (!phoneId) return { success: false, error: 'phoneNumberId is required' };
  if (!params.recipientPhoneNumber) return { success: false, error: 'recipientPhoneNumber is required' };

  const msgType = params.messageType || 'text';
  const body: any = {
    messaging_product: 'whatsapp',
    to: params.recipientPhoneNumber,
    type: msgType,
  };

  switch (msgType) {
    case 'text': {
      const additional = params.additionalFields || {};
      body.text = { body: params.textBody || '', preview_url: additional.previewUrl || false };
      break;
    }
    case 'location':
      body.location = { longitude: params.longitude, latitude: params.latitude };
      break;
    case 'image':
    case 'video':
    case 'audio':
    case 'document': {
      const media: any = {};
      if (params.mediaPath === 'useMediaLink') media.link = params.mediaLink;
      else if (params.mediaPath === 'useMediaId') media.id = params.mediaId;
      body[msgType] = media;
      break;
    }
    case 'contacts':
      body.contacts = params.contacts || [];
      break;
  }

  return waFetch('POST', `/${phoneId}/messages`, creds, body);
}

async function sendTemplate(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const phoneId = params.phoneNumberId || creds.phoneNumberId;
  if (!phoneId) return { success: false, error: 'phoneNumberId is required' };
  if (!params.recipientPhoneNumber) return { success: false, error: 'recipientPhoneNumber is required' };
  if (!params.template) return { success: false, error: 'template is required' };

  const body: any = {
    messaging_product: 'whatsapp',
    to: params.recipientPhoneNumber,
    type: 'template',
    template: {
      name: params.template,
      language: { code: params.language || 'en_US' },
    },
  };

  if (params.components) body.template.components = params.components;

  return waFetch('POST', `/${phoneId}/messages`, creds, body);
}

// ============================================================================
// MEDIA OPERATIONS
// ============================================================================

async function uploadMedia(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const phoneId = params.phoneNumberId || creds.phoneNumberId;
  if (!phoneId) return { success: false, error: 'phoneNumberId is required' };
  // Binary upload requires multipart — simplified for API structure
  return waFetch('POST', `/${phoneId}/media`, creds, {
    messaging_product: 'whatsapp',
    type: params.mimeType || 'application/octet-stream',
  });
}

async function getMediaUrl(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.mediaId) return { success: false, error: 'mediaId is required' };
  return waFetch('GET', `/${params.mediaId}`, creds);
}

async function deleteMedia(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.mediaId) return { success: false, error: 'mediaId is required' };
  return waFetch('DELETE', `/${params.mediaId}`, creds);
}

// ============================================================================
// TRIGGER: WEBHOOK
// ============================================================================

async function handleWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  // GET verification challenge
  if (params.method === 'GET' || params['hub.challenge']) {
    return { success: true, data: { 'hub.challenge': params['hub.challenge'] } };
  }

  // Extract entries
  const entries = body.entry || [];
  const events: any[] = [];

  for (const entry of entries) {
    const changes = entry.changes || [];
    for (const change of changes) {
      events.push({
        field: change.field,
        value: change.value,
        entryId: entry.id,
      });
    }
  }

  return {
    success: true,
    data: events.length === 1 ? events[0] : events,
    meta: { type: 'trigger', event: 'whatsapp_webhook', count: events.length },
  };
}
