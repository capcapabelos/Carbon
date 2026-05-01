// lib/executors/services/telegram.executor.ts
// ============================================================================
// Telegram Executor — messages, chats, files, callbacks + webhook trigger
//
// Reclassification Fase 23.0
// ──────────────────────────
// Telegram pertenece a la categoría arquitectónica "Messaging/Notification"
// (primer service del paradigm) — NO es service tabular. Reclasificación
// principios:
//
//   · `reciprocal` — sends que capturan `message_id` para edit posterior:
//       message:sendMessage / message:sendMedia (collapsed)
//   · `outbound`   — locator vía externalId para edit:
//       message:editMessageText
//   · `inbound`    — enrich OT con metadata externa o webhook events:
//       chat:get / trigger:webhook
//   · `governed`   — fire-and-forget notifications, callbacks, admin ops,
//                    legacy media sends (back-compat con n8n descriptor):
//       message:sendPhoto/Document/Audio/Video/Animation/Sticker (legacy
//       individual ops preserved), message:deleteMessage / pinChatMessage /
//       unpinChatMessage / sendLocation / sendMediaGroup / sendChatAction,
//       chat:administrators / member / leave / setDescription / setTitle,
//       callback:answerQuery / answerInlineQuery, file:get
//
// Collapse `message:sendMedia` (Fase 23.0)
// ────────────────────────────────────────
// Nuevo op `message:sendMedia` con `params.mediaType` discriminator
// (photo/document/audio/video/animation/sticker) — single handler unificado
// para handshake adapter Fase 23.2. Las 5 legacy `message:sendPhoto/...` se
// preservan como governed-only para back-compat — nuevos flujos usan el
// collapsed.
//
// Handshake wiring (Fase 23.4)
// ────────────────────────────
// El executor acepta payloads tanto del legacy node descriptor como del
// handshake adapter (Fase 23.2). Detection vía `params.useExactFieldNames`:
//
//   · `useExactFieldNames === true` (handshake mode):
//     - body fields ya vienen snake_case Bot API (chat_id, parse_mode, etc.)
//     - text/caption ya vienen markup-escaped por el adapter
//     - `META_KEYS` strip evita que claves meta leakeen al body
//     - Para sendMedia: `apiMethod` resuelto + `file` remapped a mediaKey
//
//   · default (legacy n8n shape):
//     - body fields camelCase (chatId, messageId)
//     - parse_mode / disable_* anidados en `additionalFields`
//     - sendMedia legacy paths preservados via `sendMedia(method, key, ...)`
//
// `tgCall` returns `{success, data: response.result}` — adapter parser lee
// `data.message_id` directly (Bot API native shape, NO envelope hints
// necesarios vs Stripe/Supabase).
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const TG_API = 'https://api.telegram.org/bot';

const MEDIA_DISPATCH: Record<string, [method: string, mediaKey: string]> = {
  photo:     ['sendPhoto',     'photo'],
  document:  ['sendDocument',  'document'],
  audio:     ['sendAudio',     'audio'],
  video:     ['sendVideo',     'video'],
  animation: ['sendAnimation', 'animation'],
  sticker:   ['sendSticker',   'sticker'],
};

/**
 * Meta keys NUNCA pertenecen al body Bot API — strip cross-handler para
 * handshake mode (`useExactFieldNames: true`). Includes:
 *   · Adapter envelope (resource/operation/apiMethod)
 *   · Handshake flags (useExactFieldNames)
 *   · sendMedia discriminator (mediaType — consumido por collapsed dispatcher)
 */
const META_KEYS: ReadonlySet<string> = new Set([
  'resource', 'operation', 'apiMethod',
  'useExactFieldNames',
  'mediaType',
]);

/**
 * Build Bot API body desde handshake params (snake_case shape post-strip).
 * Unused para legacy mode (que construye body inline con camelCase translation).
 */
function buildHandshakeBody(params: Record<string, any>): Record<string, any> {
  const body: Record<string, any> = {};
  for (const [k, v] of Object.entries(params)) {
    if (META_KEYS.has(k)) continue;
    if (v === undefined) continue;
    body[k] = v;
  }
  return body;
}

function isHandshakeMode(params: Record<string, any>): boolean {
  return params.useExactFieldNames === true;
}

function hasField(body: Record<string, any>, key: string): boolean {
  const v = body[key];
  return v !== undefined && v !== null && v !== '';
}

export const telegramExecutor: ServiceExecutor = {
  name: 'Telegram',

  supportedOperations: [
    'message:sendMessage', 'message:editMessageText', 'message:deleteMessage',
    'message:pinChatMessage', 'message:unpinChatMessage',
    'message:sendPhoto', 'message:sendDocument', 'message:sendAudio', 'message:sendVideo',
    'message:sendAnimation', 'message:sendSticker', 'message:sendLocation',
    'message:sendMediaGroup', 'message:sendChatAction',
    'message:sendMedia',  // NEW Fase 23.0 — collapsed handshake op
    'chat:get', 'chat:administrators', 'chat:member', 'chat:leave', 'chat:setDescription', 'chat:setTitle',
    'callback:answerQuery', 'callback:answerInlineQuery',
    'file:get',
    'trigger:webhook',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Handshake-driven: identity Path A capture from response.message_id
    'message:sendMessage': 'reciprocal',
    'message:sendMedia':   'reciprocal',  // collapsed dispatch (Fase 23.0)

    // Handshake-driven: outbound locator via externalId message_id
    'message:editMessageText': 'outbound',

    // Handshake-driven: inbound enrichment / event payload
    'chat:get':        'inbound',
    'trigger:webhook': 'inbound',

    // Rest of ops fall back to governed (system default — no entry needed)
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // Messages — handshake-aware handlers
      case 'message:sendMessage':       return await sendMessage(parameters, credentials);
      case 'message:editMessageText':   return await editMessageText(parameters, credentials);
      case 'message:sendMedia':         return await sendMediaCollapsed(parameters, credentials);

      // Messages — legacy governed (back-compat)
      case 'message:deleteMessage':     return await tgCall('deleteMessage', { chat_id: parameters.chatId, message_id: parameters.messageId }, credentials);
      case 'message:pinChatMessage':    return await tgCall('pinChatMessage', { chat_id: parameters.chatId, message_id: parameters.messageId }, credentials);
      case 'message:unpinChatMessage':  return await tgCall('unpinChatMessage', { chat_id: parameters.chatId, message_id: parameters.messageId }, credentials);
      case 'message:sendPhoto':         return await sendMedia('sendPhoto', 'photo', parameters, credentials);
      case 'message:sendDocument':      return await sendMedia('sendDocument', 'document', parameters, credentials);
      case 'message:sendAudio':         return await sendMedia('sendAudio', 'audio', parameters, credentials);
      case 'message:sendVideo':         return await sendMedia('sendVideo', 'video', parameters, credentials);
      case 'message:sendAnimation':     return await sendMedia('sendAnimation', 'animation', parameters, credentials);
      case 'message:sendSticker':       return await sendMedia('sendSticker', 'sticker', parameters, credentials);
      case 'message:sendLocation':      return await tgCall('sendLocation', { chat_id: parameters.chatId, latitude: parameters.latitude, longitude: parameters.longitude, ...(parameters.additionalFields || {}) }, credentials);
      case 'message:sendMediaGroup':    return await tgCall('sendMediaGroup', { chat_id: parameters.chatId, media: parameters.media || [] }, credentials);
      case 'message:sendChatAction':    return await tgCall('sendChatAction', { chat_id: parameters.chatId, action: parameters.action || 'typing' }, credentials);

      // Chat — handshake-aware (chat:get) + governed legacy
      case 'chat:get':             return await getChatHandler(parameters, credentials);
      case 'chat:administrators':  return await tgCall('getChatAdministrators', { chat_id: parameters.chatId }, credentials);
      case 'chat:member':          return await tgCall('getChatMember', { chat_id: parameters.chatId, user_id: parameters.userId }, credentials);
      case 'chat:leave':           return await tgCall('leaveChat', { chat_id: parameters.chatId }, credentials);
      case 'chat:setDescription':  return await tgCall('setChatDescription', { chat_id: parameters.chatId, description: parameters.description }, credentials);
      case 'chat:setTitle':        return await tgCall('setChatTitle', { chat_id: parameters.chatId, title: parameters.title }, credentials);

      // Callback (governed)
      case 'callback:answerQuery':       return await tgCall('answerCallbackQuery', { callback_query_id: parameters.callbackQueryId, text: parameters.text }, credentials);
      case 'callback:answerInlineQuery': return await tgCall('answerInlineQuery', { inline_query_id: parameters.inlineQueryId, results: parameters.results || [] }, credentials);

      // File (governed)
      case 'file:get': return await getFile(parameters, credentials);

      // Trigger (handshake inbound batch — Fase 23.0)
      case 'trigger:webhook': return await handleWebhook(parameters);

      default:
        return { success: false, error: `Telegram: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await tgCall('getMe', {}, credentials);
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

async function tgCall(method: string, body: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${TG_API}${getToken(creds)}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!data.ok) return { success: false, error: `Telegram ${method}: ${data.description || JSON.stringify(data)}` };
    return { success: true, data: data.result };
  } catch (error: any) {
    return { success: false, error: `Telegram request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS — handshake-aware (Fase 23.4)
// ============================================================================

/**
 * `message:sendMessage` — handshake reciprocal (identity Path A vía
 * response.message_id) o legacy n8n shape.
 *
 * Handshake mode: body ya snake_case + text auto-escapado por el adapter.
 * Legacy mode: build body desde camelCase params + nested additionalFields.
 */
async function sendMessage(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeMode(params)) {
    const body = buildHandshakeBody(params);
    if (!hasField(body, 'chat_id'))
      return { success: false, error: 'Telegram message:sendMessage: chat_id is required' };
    if (!hasField(body, 'text'))
      return { success: false, error: 'Telegram message:sendMessage: text is required' };
    return tgCall('sendMessage', body, creds);
  }

  // Legacy n8n shape
  if (!params.chatId) return { success: false, error: 'chatId is required' };
  if (!params.text) return { success: false, error: 'text is required' };

  const additional = params.additionalFields || {};
  const body: any = { chat_id: params.chatId, text: params.text };
  if (additional.parse_mode) body.parse_mode = additional.parse_mode;
  if (additional.disable_web_page_preview) body.disable_web_page_preview = true;
  if (additional.disable_notification) body.disable_notification = true;
  if (additional.reply_to_message_id) body.reply_to_message_id = additional.reply_to_message_id;
  if (additional.message_thread_id) body.message_thread_id = additional.message_thread_id;

  return tgCall('sendMessage', body, creds);
}

/**
 * `message:editMessageText` — handshake outbound (locator vía externalId
 * message_id capturado de send anterior) o legacy n8n shape.
 */
async function editMessageText(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeMode(params)) {
    const body = buildHandshakeBody(params);
    if (!hasField(body, 'chat_id'))
      return { success: false, error: 'Telegram message:editMessageText: chat_id is required' };
    if (!hasField(body, 'message_id'))
      return { success: false, error: 'Telegram message:editMessageText: message_id is required' };
    if (!hasField(body, 'text'))
      return { success: false, error: 'Telegram message:editMessageText: text is required' };
    return tgCall('editMessageText', body, creds);
  }

  // Legacy
  return tgCall('editMessageText', {
    chat_id:    params.chatId,
    message_id: params.messageId,
    text:       params.text,
    ...(params.additionalFields || {}),
  }, creds);
}

/**
 * `chat:get` — handshake inbound (OT enrichment) o legacy n8n shape.
 */
async function getChatHandler(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (isHandshakeMode(params)) {
    const body = buildHandshakeBody(params);
    if (!hasField(body, 'chat_id'))
      return { success: false, error: 'Telegram chat:get: chat_id is required' };
    return tgCall('getChat', body, creds);
  }
  return tgCall('getChat', { chat_id: params.chatId }, creds);
}

/**
 * Collapsed media dispatch — Fase 23.0 / handshake adapter target.
 *
 * Handshake mode: el adapter resuelve `apiMethod` desde mediaTypeMethods
 * (ej. mediaType='photo' → apiMethod='sendPhoto'). Body ya snake_case con
 * `file` field. Executor remapea `file` → mediaKey específico (photo/
 * document/audio/video/animation/sticker) y delega a `tgCall`.
 *
 * Legacy mode: usa el helper `sendMedia(method, key, params, creds)`
 * con camelCase params (chatId, file/fileId/url, additionalFields.caption).
 */
async function sendMediaCollapsed(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const mediaType = typeof params.mediaType === 'string' ? params.mediaType.toLowerCase() : '';
  if (!mediaType) {
    return {
      success: false,
      error: `Telegram message:sendMedia: mediaType is required. Expected: ${Object.keys(MEDIA_DISPATCH).join('/')}.`,
    };
  }
  const dispatch = MEDIA_DISPATCH[mediaType];
  if (!dispatch) {
    return {
      success: false,
      error: `Telegram message:sendMedia: invalid mediaType '${params.mediaType}'. Expected: ${Object.keys(MEDIA_DISPATCH).join('/')}.`,
    };
  }
  const [method, mediaKey] = dispatch;

  if (isHandshakeMode(params)) {
    const body = buildHandshakeBody(params);
    if (!hasField(body, 'chat_id'))
      return { success: false, error: 'Telegram message:sendMedia: chat_id is required' };
    if (!hasField(body, 'file'))
      return { success: false, error: 'Telegram message:sendMedia: file is required' };

    // Remap `file` → mediaKey-specific Bot API field name
    body[mediaKey] = body.file;
    delete body.file;

    return tgCall(method, body, creds);
  }

  // Legacy
  return sendMedia(method, mediaKey, params, creds);
}

// ============================================================================
// OPERATIONS — legacy-only (governed back-compat)
// ============================================================================

async function sendMedia(method: string, mediaKey: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.chatId) return { success: false, error: 'chatId is required' };

  const additional = params.additionalFields || {};
  const body: any = { chat_id: params.chatId };

  // File URL or file_id
  body[mediaKey] = params.file || params.fileId || params.url || '';

  if (additional.caption) body.caption = additional.caption;
  if (additional.parse_mode) body.parse_mode = additional.parse_mode;
  if (additional.disable_notification) body.disable_notification = true;
  if (additional.reply_to_message_id) body.reply_to_message_id = additional.reply_to_message_id;

  return tgCall(method, body, creds);
}

async function getFile(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.fileId) return { success: false, error: 'fileId is required' };

  const result = await tgCall('getFile', { file_id: params.fileId }, creds);
  if (!result.success) return result;

  const filePath = result.data?.file_path;
  if (filePath && params.download) {
    const downloadUrl = `https://api.telegram.org/file/bot${getToken(creds)}/${filePath}`;
    return { success: true, data: { ...result.data, downloadUrl } };
  }

  return result;
}

async function handleWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;
  const updateType = body.message ? 'message'
    : body.edited_message ? 'edited_message'
    : body.channel_post ? 'channel_post'
    : body.callback_query ? 'callback_query'
    : body.inline_query ? 'inline_query'
    : body.poll ? 'poll'
    : 'unknown';

  return {
    success: true,
    data: body,
    meta: { type: 'trigger', event: updateType, updateId: body.update_id },
  };
}
