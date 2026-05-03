// lib/executors/services/whatsapp.executor.ts
// ═══════════════════════════════════════════════════════════════════
// WhatsApp Business Cloud Executor — Fase 28.4 (Executor wiring)
// Graph API v18.0 (https://graph.facebook.com/v18.0)
//
// Reclassification Fase 28.0
// ──────────────────────────
// WhatsApp pertenece a la categoría arquitectónica "Messaging/Notification"
// (segundo service del paradigm post-Telegram Fase 23). Sealed scope:
//
//   · `reciprocal` — sends que capturan WAMID para edit/status posterior:
//       message:send / message:sendMedia / message:sendTemplate /
//       message:sendInteractive
//   · `outbound`   — locator vía externalId (mediaId) para retrieve:
//       media:get
//   · `inbound`    — webhook events:
//       trigger:webhook
//   · `governed`   — fire-and-forget cleanup, binary upload (legacy):
//       media:upload / media:delete + 3 legacy aliases (mediaUpload,
//       mediaUrlGet, mediaDelete).
//
// Collapsed `message:sendMedia` (Fase 28.0)
// ─────────────────────────────────────────
// Single op `message:sendMedia` con `params.mediaType` discriminator
// (image/audio/video/document) — paridad Telegram Fase 23.0. El adapter
// pre-assemblea el envelope completo `metaBody` (Cloud API body shape) y
// el executor lo POST-tea al endpoint sin re-build.
//
// Handshake wiring (Fase 28.4)
// ────────────────────────────
// El executor acepta payloads tanto del legacy node descriptor como del
// handshake adapter (Fase 28.2). Detection vía `params.useExactFieldNames`:
//
//   · `useExactFieldNames === true` (handshake mode):
//     - `params.phoneNumberId` — URL routing (sender phone)
//     - `params.metaBody` — Cloud API envelope ya assembled por adapter
//       (messaging_product / recipient_type / to / type / sub-fields)
//     - El executor sólo POSTea sin re-build (paridad path-merge Fase 22.4
//       Supabase pero más simple: zero transformation post-handshake)
//
//   · default (legacy n8n shape):
//     - body fields camelCase (phoneNumberId / recipientPhoneNumber /
//       messageType / mediaPath / mediaLink / mediaId / textBody /
//       additionalFields)
//     - executor builds Cloud API body inline (paridad pre-Fase 28.0
//       behavior — preserved sin breaking change)
//
// Identity capture (Path A)
// ─────────────────────────
// `waFetch` returns `{success, data: <full JSON>}` — adapter parser lee
// `data.messages[0].id` (WAMID `wamid.<base64url>` opaque) directamente.
// Cloud API native shape — NO envelope hints necesarios (paridad Telegram
// vs Stripe/Supabase que requieren `identityColumn` hint).
//
// `media:upload` multipart fix (Fase 28.4)
// ────────────────────────────────────────
// Cloud API `/{phoneNumberId}/media` requiere `multipart/form-data` con
// `messaging_product=whatsapp` + `type=<mime>` + `file=<binary>`. Pre-Fase
// 28.4 el executor postaba JSON (Cloud API rejected). Fix: nuevo helper
// `waMultipartFetch` con `FormData` + URL fetch del binary (paridad
// orquestador route).
//
// META_KEYS (cross-fase pattern)
// ──────────────────────────────
// Set compartido cross-handler para handshake mode — strip de claves
// adapter-output que NUNCA pertenecen al body (paridad Telegram Fase 23.4
// + Supabase Fase 22.4).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const GRAPH_API_BASE    = 'https://graph.facebook.com';
const GRAPH_API_VERSION = 'v18.0';

/**
 * Meta keys NUNCA pertenecen al body Cloud API — strip cross-handler para
 * handshake mode. Includes:
 *   · Adapter envelope (resource/operation)
 *   · Handshake flag (useExactFieldNames)
 *   · sendMedia/sendInteractive discriminators (mediaType/interactiveType
 *     — consumidos por collapsed dispatcher, ya reflected en metaBody)
 *   · phoneNumberId (URL routing — separate from body)
 *   · metaBody (the assembled envelope — body itself, not a body key)
 */
const META_KEYS: ReadonlySet<string> = new Set([
  'resource', 'operation',
  'useExactFieldNames',
  'phoneNumberId',
  'mediaType',
  'mediaSource',
  'interactiveType',
  'metaBody',
]);

function isHandshakeMode(params: Record<string, any>): boolean {
  return params.useExactFieldNames === true;
}

export const whatsappExecutor: ServiceExecutor = {
  name: 'WhatsApp Business Cloud',

  supportedOperations: [
    // ── 5 handshake messaging ops ──
    'message:send',
    'message:sendMedia',
    'message:sendTemplate',
    'message:sendInteractive',
    'media:get',
    // ── 1 handshake trigger ──
    'trigger:webhook',
    // ── 2 governed reads ──
    'media:upload',
    'media:delete',
  ],

  supportedContracts: ['governed', 'outbound', 'inbound'],

  defaultContractPerOperation: {
    'message:send':            'outbound',
    'message:sendMedia':       'outbound',
    'message:sendTemplate':    'outbound',
    'message:sendInteractive': 'outbound',
    'media:get':               'outbound',
    'trigger:webhook':         'inbound',
    'media:upload':            'governed',
    'media:delete':            'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── 4 messaging handshake-aware handlers ──
      case 'message:send':            return await sendMessage(parameters, credentials);
      case 'message:sendMedia':       return await sendMediaCollapsed(parameters, credentials);
      case 'message:sendTemplate':    return await sendTemplate(parameters, credentials);
      case 'message:sendInteractive': return await sendInteractive(parameters, credentials);

      // ── Media canonical names ──
      case 'media:get':               return await getMediaUrl(parameters, credentials);
      case 'media:upload':            return await uploadMedia(parameters, credentials);
      case 'media:delete':            return await deleteMedia(parameters, credentials);

      // ── Legacy aliases (back-compat at switch level) ──
      case 'media:mediaUrlGet':       return await getMediaUrl(parameters, credentials);
      case 'media:mediaUpload':       return await uploadMedia(parameters, credentials);
      case 'media:mediaDelete':       return await deleteMedia(parameters, credentials);

      // ── Trigger ──
      case 'trigger:webhook':         return await handleWebhook(parameters);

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
// HELPERS — auth + transport
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

function getApiBase(creds: ResolvedCredentials): string {
  const raw = String(creds.graphApiBaseUrl || GRAPH_API_BASE).trim().replace(/\/+$/, '');
  return raw || GRAPH_API_BASE;
}

function getApiVersion(creds: ResolvedCredentials): string {
  const raw = String(creds.apiVersion || GRAPH_API_VERSION).trim();
  return /^v\d+\.\d+$/.test(raw) ? raw : GRAPH_API_VERSION;
}

function buildUrl(creds: ResolvedCredentials, path: string): string {
  const base = getApiBase(creds);
  const ver  = getApiVersion(creds);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}/${ver}${cleanPath}`;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return { 'Authorization': `Bearer ${getToken(creds)}` };
}

function jsonHeaders(creds: ResolvedCredentials): Record<string, string> {
  return { ...authHeaders(creds), 'Content-Type': 'application/json' };
}

async function waFetch(
  method: string,
  path:   string,
  creds:  ResolvedCredentials,
  body?:  unknown,
): Promise<ExecuteResponse> {
  try {
    const url = buildUrl(creds, path);
    const res = await retryFetch(url, {
      method,
      headers: jsonHeaders(creds),
      ...(body !== undefined && body !== null ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = (data as any)?.error;
      const msg = err?.message || JSON.stringify(data);
      const code = err?.code !== undefined ? ` (code=${err.code}${err.fbtrace_id ? `, fbtrace=${err.fbtrace_id}` : ''})` : '';
      return { success: false, error: `WhatsApp API ${res.status}: ${msg}${code}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `WhatsApp request failed: ${error.message}` };
  }
}

/**
 * Multipart upload helper — Cloud API `/{phoneNumberId}/media` requires
 * `multipart/form-data` con messaging_product+type+file (binary). We do
 * NOT set Content-Type explicitly: native fetch sets the multipart
 * boundary automatically when given a FormData body.
 *
 * Fase 28.4 fix: pre-Fase 28.4 el executor postaba JSON envelope (rejected
 * by Cloud API). Now: fetch source URL → blob → FormData → POST. Paridad
 * orquestador route (`uploadMedia/route.ts`).
 */
async function waMultipartFetch(
  path:     string,
  creds:    ResolvedCredentials,
  formData: FormData,
): Promise<ExecuteResponse> {
  try {
    const url = buildUrl(creds, path);
    const res = await retryFetch(url, {
      method:  'POST',
      headers: authHeaders(creds),  // NO Content-Type — fetch sets it
      body:    formData as unknown as BodyInit,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = (data as any)?.error;
      const msg = err?.message || JSON.stringify(data);
      return { success: false, error: `WhatsApp API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `WhatsApp request failed: ${error.message}` };
  }
}

// ============================================================================
// MESSAGE OPERATIONS — handshake-aware (Fase 28.4)
// ============================================================================

/**
 * `message:send` — handshake reciprocal (identity Path A vía
 * response.messages[0].id) o legacy n8n shape.
 *
 * Handshake mode: adapter provides `phoneNumberId` (URL) + `metaBody`
 * (assembled Cloud API envelope ready to POST).
 *
 * Legacy mode: build body desde camelCase params (paridad pre-Fase 28.0
 * behavior — preserved sin breaking change).
 */
async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeMode(params)) {
    return sendMessageHandshake(params, creds);
  }
  return sendMessageLegacy(params, creds);
}

async function sendMessageHandshake(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const phoneId = params.phoneNumberId;
  if (!phoneId) {
    return { success: false, error: 'WhatsApp message:send (handshake): phoneNumberId is required' };
  }
  if (!params.metaBody || typeof params.metaBody !== 'object') {
    return { success: false, error: 'WhatsApp message:send (handshake): metaBody (assembled Cloud API envelope) is required' };
  }
  return waFetch('POST', `/${phoneId}/messages`, creds, params.metaBody);
}

async function sendMessageLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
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

/**
 * `message:sendMedia` — collapsed handshake op (Fase 28.0). Single op
 * dispatches via `mediaType` discriminator (image/audio/video/document)
 * — adapter pre-assembled the envelope; executor just POSTs.
 *
 * No legacy mode for this op (NEW Fase 28.0 — pre-Fase 28 used
 * polymorphic message:send con messageType=image/audio/etc.).
 */
async function sendMediaCollapsed(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!isHandshakeMode(params)) {
    return {
      success: false,
      error: 'WhatsApp message:sendMedia: handshake mode required (set useExactFieldNames=true). Legacy callers should use message:send with messageType=image|audio|video|document.',
    };
  }
  const phoneId = params.phoneNumberId;
  if (!phoneId) {
    return { success: false, error: 'WhatsApp message:sendMedia: phoneNumberId is required' };
  }
  if (!params.metaBody || typeof params.metaBody !== 'object') {
    return { success: false, error: 'WhatsApp message:sendMedia: metaBody (assembled Cloud API envelope) is required' };
  }
  return waFetch('POST', `/${phoneId}/messages`, creds, params.metaBody);
}

/**
 * `message:sendTemplate` — handshake-aware. Meta-mandated for >24h
 * customer service window. Handshake adapter applies template
 * sanitization (control chars + bidi-overrides stripped via
 * `whatsappWebhookGuard.sanitizeTemplateComponents`) en assemble-time.
 */
async function sendTemplate(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeMode(params)) {
    const phoneId = params.phoneNumberId;
    if (!phoneId) {
      return { success: false, error: 'WhatsApp message:sendTemplate (handshake): phoneNumberId is required' };
    }
    if (!params.metaBody || typeof params.metaBody !== 'object') {
      return { success: false, error: 'WhatsApp message:sendTemplate (handshake): metaBody is required' };
    }
    return waFetch('POST', `/${phoneId}/messages`, creds, params.metaBody);
  }

  // Legacy n8n shape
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

/**
 * `message:sendInteractive` — handshake-only (NEW Fase 28.0, no legacy).
 * Cloud API `type='interactive'` envelope con sub-discriminator
 * `interactive.type` (button | list). Adapter validates caps (≤3 buttons
 * / ≤10 sections) en assemble-time.
 */
async function sendInteractive(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!isHandshakeMode(params)) {
    return {
      success: false,
      error: 'WhatsApp message:sendInteractive: handshake mode required (set useExactFieldNames=true). No legacy n8n equivalent — use the handshake adapter.',
    };
  }
  const phoneId = params.phoneNumberId;
  if (!phoneId) {
    return { success: false, error: 'WhatsApp message:sendInteractive: phoneNumberId is required' };
  }
  if (!params.metaBody || typeof params.metaBody !== 'object') {
    return { success: false, error: 'WhatsApp message:sendInteractive: metaBody is required' };
  }
  return waFetch('POST', `/${phoneId}/messages`, creds, params.metaBody);
}

// ============================================================================
// MEDIA OPERATIONS
// ============================================================================

/**
 * `media:get` — handshake outbound (mediaId via identity locator) o
 * legacy params.mediaId. Returns `{url, mime_type, sha256, file_size, id,
 *   messaging_product}` — short-lived url is Bearer-protected.
 */
async function getMediaUrl(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const mediaId = params.mediaId;
  if (!mediaId) return { success: false, error: 'mediaId is required' };
  return waFetch('GET', `/${mediaId}`, creds);
}

/**
 * `media:upload` — governed binary multipart upload. Fase 28.4 fix.
 *
 * Accepts:
 *   · `params.fileUrl`  — public URL the executor fetches and re-uploads
 *   · `params.mimeType` — required (image/jpeg, application/pdf, etc.)
 *   · `params.filename` — optional (defaults to last URL segment)
 *
 * NO handshake mode — out of scope handshake (governed-only per Fase 28.0).
 * Pre-Fase 28.4 bug: posted JSON envelope (Cloud API rejected). Fix:
 * fetch URL → blob → FormData → POST (paridad orquestador route).
 */
async function uploadMedia(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const phoneId = params.phoneNumberId || creds.phoneNumberId;
  if (!phoneId) return { success: false, error: 'phoneNumberId is required' };
  if (!params.fileUrl) {
    return { success: false, error: 'media:upload requires fileUrl (public URL of binary to upload). Cloud API uses multipart/form-data; provide a fileUrl that the executor will fetch + re-upload.' };
  }
  if (!params.mimeType) {
    return { success: false, error: 'media:upload requires mimeType (e.g. image/jpeg, video/mp4, application/pdf)' };
  }

  // Fetch source binary
  let blob: Blob;
  try {
    const fileRes = await fetch(String(params.fileUrl));
    if (!fileRes.ok) {
      return { success: false, error: `media:upload: fetch source URL failed (HTTP ${fileRes.status})` };
    }
    blob = await fileRes.blob();
  } catch (e: any) {
    return { success: false, error: `media:upload: fetch source URL failed: ${e.message}` };
  }

  const filename = params.filename || (() => {
    try {
      const u = new URL(String(params.fileUrl));
      return u.pathname.split('/').filter(Boolean).pop() || 'upload';
    } catch { return 'upload'; }
  })();

  const formData = new FormData();
  formData.append('messaging_product', 'whatsapp');
  formData.append('type', String(params.mimeType));
  formData.append('file', blob, String(filename));

  return waMultipartFetch(`/${phoneId}/media`, creds, formData);
}

/**
 * `media:delete` — governed cleanup. DELETE /{mediaId}. Returns
 * `{success: true}` on 200.
 */
async function deleteMedia(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.mediaId) return { success: false, error: 'mediaId is required' };
  return waFetch('DELETE', `/${params.mediaId}`, creds);
}

// ============================================================================
// TRIGGER: WEBHOOK
// ============================================================================
//
// Pre-Fase 28 parser preserved here. Fase 28.5+ formalizes the handshake
// integration via `discriminateUpdate` + `whatsappWebhookGuard`
// (signature verification at trigger adapter layer).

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

// ============================================================================
// Re-exports — útiles para tests + cross-fase auditoría
// ============================================================================

export { META_KEYS, isHandshakeMode };
