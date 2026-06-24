// ═══════════════════════════════════════════════════════════════════
// lib/services/telegram/schema.ts — Fase 23.1
//
// Schema introspection layer para Telegram Bot API (REST + bot token).
// Cinco capabilities expuestas:
//
//   · listOperations()
//       Catálogo estático de las 5 ops handshake-driven (sendMessage,
//       sendMedia collapsed, editMessageText, getChat, webhook trigger).
//       Sin HTTP — Bot API methods son catálogo cerrado por API version.
//
//   · getOperationSchema(opName)
//       Devuelve params tipados con Telegram native types resueltos +
//       required fields + identity capture mechanism. Catálogo hardcoded
//       basado en Telegram Bot API v8.0+ (versión actual al cierre Fase 23).
//
//   · getUpdateSchema()
//       Schema del payload Update inbound (consumido por trigger:webhook
//       handshake adapter Fase 23.2 para flatten al OT). Discriminated
//       union: message | edited_message | channel_post | callback_query
//       | inline_query | poll | pre_checkout_query | shipping_query.
//
//   · getMe(creds)
//       PREFLIGHT real — HTTP `GET /bot<TOKEN>/getMe`. Devuelve bot.id
//       + bot.username + bot.first_name + can_join_groups + can_read_all
//       _group_messages + supports_inline_queries. Único capability async
//       — dual purpose: validar token + spoof detection (`bot.id` debe
//       matchear el integer prefix del token `<bot_id>:<secret>`).
//
//   · isValidBotToken(token)
//       Format validation — Telegram bot tokens son `<digits>:<35chars>`
//       (e.g. `123456789:AAEhBP0av7E...`). Validates structure pre-flight.
//
// Schema = Catálogo estático (vs SQL INFORMATION_SCHEMA o Supabase OpenAPI)
// ────────────────────────────────────────────────────────────────────
// Bot API methods son schema FIXED por API version — no per-bot
// discovery. Catálogo se mantiene aquí inline desde Telegram Bot API
// docs (https://core.telegram.org/bots/api). Categoría arquitectónica
// "Messaging/Notification" — primer service del paradigm.
//
// Native types (Telegram type system)
// ────────────────────────────────────────────────────────────────────
// Telegram usa un type system declarativo. ~22 tipos:
//   System (3):        Method, BotId, Limit
//   Identifier (4):    ChatId (poly Long-or-String), MessageId, UserId, ThreadId
//   Content (4):       Text, Caption, ParseMode (enum), Bool
//   File (3):          FileRef (URL|file_id|upload), FileId, FileUrl
//   Geo (2):           Latitude, Longitude
//   Composite (3):     InlineKeyboard, ReplyKeyboard, AdditionalFields
//   Reference (3):     CallbackId, InlineQueryId, MediaType (enum)
//
// Markup escaping
// ────────────────────────────────────────────────────────────────────
// Text/Caption fields acepta parse_mode (MarkdownV2 / HTML / Markdown
// legacy). Reserved chars sin escape → server rejects con `Bad Request:
// can't parse entities`. El shared module `lib/handshake/shared/
// telegramMarkupGuard.ts` provee escape/detection helpers consumidos por
// adapter Fase 23.2 (auto-escape) + UI Fase 23.3 (warning rules).
//
// Spoof detection (lección 21.1 cross-fase)
// ────────────────────────────────────────────────────────────────────
// Bot tokens shape `<bot_id>:<secret>` donde `<bot_id>` es el numeric
// ID del bot. `getMe(creds)` valida que `response.result.id === parseInt
// (token.split(':')[0])` — mismatch indica response intercept o token
// tampering. Throw `TelegramBotIdMismatchError`.
//
// Auth (paridad executor + tester)
// ────────────────────────────────────────────────────────────────────
//   · `creds.accessToken` — Bot token from BotFather (`<bot_id>:<secret>`)
//     Format-validated via `isValidBotToken`.
//   · `creds.baseUrl` (opcional, default `https://api.telegram.org`):
//     Override para self-hosted Bot API server (uncommon).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const TG = 'telegram:';
export const TELEGRAM_API_BASE = 'https://api.telegram.org';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export type TelegramOperationName =
  | 'message:sendMessage'
  | 'message:sendMedia'
  | 'message:editMessageText'
  | 'chat:get'
  | 'trigger:webhook';

export type TelegramNativeType =
  // System (3)
  | 'Method' | 'BotId' | 'Limit'
  // Identifier (4)
  | 'ChatId' | 'MessageId' | 'UserId' | 'ThreadId'
  // Content (4)
  | 'Text' | 'Caption' | 'ParseMode' | 'Bool'
  // File (3)
  | 'FileRef' | 'FileId' | 'FileUrl'
  // Geo (2)
  | 'Latitude' | 'Longitude'
  // Composite (3)
  | 'InlineKeyboard' | 'ReplyKeyboard' | 'AdditionalFields'
  // Reference (3)
  | 'CallbackId' | 'InlineQueryId' | 'MediaType';

export type TelegramParseMode = 'MarkdownV2' | 'HTML' | 'Markdown';

export type TelegramMediaType =
  | 'photo' | 'document' | 'audio' | 'video' | 'animation' | 'sticker';

export type TelegramChatType = 'private' | 'group' | 'supergroup' | 'channel';

export interface TelegramFieldDescriptor {
  /** Field key as exposed in API request body (snake_case from Bot API). */
  name:           string;
  /** Telegram native type (resolves to canonical via adapter). */
  nativeType:     TelegramNativeType;
  /** True if required for the operation. */
  required:       boolean;
  /** Markup-escapable (Text/Caption only). Triggers auto-escape in adapter. */
  markupEscaped?: boolean;
  /** Allowed values for Enum-like types (ParseMode, MediaType, ChatType). */
  enumValues?:    ReadonlyArray<string>;
  /** Max length when applicable (Caption=1024, Text=4096, etc.). */
  maxLength?:     number;
  /** User-facing description (shown in UI). */
  description:    string;
}

export interface TelegramOperationSchema {
  /** Op name (resource:operation). */
  name:                TelegramOperationName;
  /** Bot API method invoked (sendMessage, editMessageText, etc.). For
   *  collapsed sendMedia: dynamic dispatch via mediaType — see `mediaTypeMethods`. */
  apiMethod:           string;
  /** HTTP method — always POST in Bot API except webhook (inbound). */
  httpMethod:          'POST' | 'GET';
  /** Resource (message/chat/trigger). */
  resource:            string;
  /** Operation (sendMessage/sendMedia/editMessageText/get/webhook). */
  operation:           string;
  /** Recommended contract (paridad backend ACTION_PROFILES Fase 23.2). */
  contract:            'reciprocal' | 'outbound' | 'inbound';
  /** Identity capture mechanism. */
  identityCapture:     'response.message_id' | 'externalId.message_id' | 'composite.update' | 'none';
  /** Whether the response carries data the adapter parses for OT enrichment. */
  hasInbound:          boolean;
  /** Whether the request takes outbound bindings. */
  hasOutbound:         boolean;
  /** Field descriptors ordered by typical UI display priority. */
  fields:              ReadonlyArray<TelegramFieldDescriptor>;
  /** For collapsed sendMedia — map mediaType → API method. */
  mediaTypeMethods?:   Readonly<Record<TelegramMediaType, string>>;
}

export interface TelegramBotInfo {
  id:                            number;
  is_bot:                        true;
  first_name:                    string;
  username:                      string;
  can_join_groups?:              boolean;
  can_read_all_group_messages?:  boolean;
  supports_inline_queries?:      boolean;
}

// ────────────────────────────────────────────────────────────────────
// Errors
// ────────────────────────────────────────────────────────────────────

export class TelegramBotIdMismatchError extends Error {
  constructor(public readonly tokenBotId: number, public readonly responseBotId: number) {
    super(
      `Telegram bot ID mismatch: token prefix=${tokenBotId} vs getMe response=${responseBotId} ` +
      `(possible spoofed response or token tampering)`,
    );
    this.name = 'TelegramBotIdMismatchError';
  }
}

export class TelegramApiError extends Error {
  constructor(
    public readonly status:      number,
    public readonly description: string,
    public readonly errorCode?:  number,
  ) {
    super(`Telegram API ${status}: ${description}`);
    this.name = 'TelegramApiError';
  }
}

// ────────────────────────────────────────────────────────────────────
// Token format validation
// ────────────────────────────────────────────────────────────────────

const BOT_TOKEN_RE = /^(\d{6,15}):([A-Za-z0-9_-]{35,})$/;

/**
 * Telegram bot token format: `<bot_id>:<35+ chars>`.
 *   · bot_id: numeric, typically 9-10 digits (assigned by BotFather, no
 *     hard upper bound documented — accept 6-15 defensively)
 *   · secret: base64url-ish, exactly 35 chars (per Bot API spec) o más
 *     (defensive, accept ≥35).
 */
export function isValidBotToken(token: string): boolean {
  if (typeof token !== 'string') return false;
  return BOT_TOKEN_RE.test(token.trim());
}

/**
 * Extract bot_id from token. Returns null if format invalid.
 */
export function extractBotId(token: string): number | null {
  if (typeof token !== 'string') return null;
  const m = BOT_TOKEN_RE.exec(token.trim());
  if (!m) return null;
  const id = Number.parseInt(m[1]!, 10);
  return Number.isFinite(id) && id > 0 ? id : null;
}

// ────────────────────────────────────────────────────────────────────
// Catalog — 5 handshake operations
// ────────────────────────────────────────────────────────────────────

const PARSE_MODE_VALUES: ReadonlyArray<string> = ['MarkdownV2', 'HTML', 'Markdown'];
const MEDIA_TYPE_VALUES: ReadonlyArray<string> = [
  'photo', 'document', 'audio', 'video', 'animation', 'sticker',
];

/**
 * Field descriptor factory shorthand.
 */
function field(
  name:        string,
  nativeType:  TelegramNativeType,
  required:    boolean,
  description: string,
  extra:       Partial<Pick<TelegramFieldDescriptor, 'markupEscaped' | 'enumValues' | 'maxLength'>> = {},
): TelegramFieldDescriptor {
  return { name, nativeType, required, description, ...extra };
}

const SEND_MESSAGE_FIELDS: ReadonlyArray<TelegramFieldDescriptor> = [
  field('chat_id', 'ChatId', true, 'Target chat. Numeric ID (e.g. -100... for supergroups) or `@channelusername` string.'),
  field('text', 'Text', true, 'Message body (1-4096 chars). Markup-escaped per parse_mode.', {
    markupEscaped: true, maxLength: 4096,
  }),
  field('parse_mode', 'ParseMode', false, 'Markup format. Recommended: MarkdownV2 (strict). Default: plain text.', {
    enumValues: PARSE_MODE_VALUES,
  }),
  field('disable_web_page_preview', 'Bool', false, 'Suppress link previews. Useful for compact alerts.'),
  field('disable_notification', 'Bool', false, 'Send silently (no notification sound).'),
  field('reply_to_message_id', 'MessageId', false, 'Quote a previous message in the same chat.'),
  field('message_thread_id', 'ThreadId', false, 'Forum/topic thread ID (supergroups with topics enabled).'),
  field('reply_markup', 'InlineKeyboard', false, 'Inline keyboard markup attached below the message.'),
];

const SEND_MEDIA_FIELDS: ReadonlyArray<TelegramFieldDescriptor> = [
  field('chat_id', 'ChatId', true, 'Target chat. Numeric ID or `@channelusername`.'),
  field('mediaType', 'MediaType', true, 'Media type discriminator — dispatches to sendPhoto/Document/Audio/Video/Animation/Sticker.', {
    enumValues: MEDIA_TYPE_VALUES,
  }),
  field('file', 'FileRef', true, 'File reference: URL (https://), file_id (Telegram-cached), or upload token. Mutually exclusive shapes.'),
  field('caption', 'Caption', false, 'Media caption (1-1024 chars). Markup-escaped per parse_mode.', {
    markupEscaped: true, maxLength: 1024,
  }),
  field('parse_mode', 'ParseMode', false, 'Caption markup format.', { enumValues: PARSE_MODE_VALUES }),
  field('disable_notification', 'Bool', false, 'Send silently.'),
  field('reply_to_message_id', 'MessageId', false, 'Quote a previous message.'),
  field('message_thread_id', 'ThreadId', false, 'Forum thread ID (supergroups).'),
  field('reply_markup', 'InlineKeyboard', false, 'Inline keyboard.'),
];

const EDIT_MESSAGE_TEXT_FIELDS: ReadonlyArray<TelegramFieldDescriptor> = [
  field('chat_id', 'ChatId', true, 'Target chat (must match the chat where the original message was sent).'),
  field('message_id', 'MessageId', true, 'Identity locator — the message_id captured from the original send.'),
  field('text', 'Text', true, 'New message body (1-4096 chars). Markup-escaped per parse_mode.', {
    markupEscaped: true, maxLength: 4096,
  }),
  field('parse_mode', 'ParseMode', false, 'Markup format.', { enumValues: PARSE_MODE_VALUES }),
  field('disable_web_page_preview', 'Bool', false, 'Suppress link previews.'),
  field('reply_markup', 'InlineKeyboard', false, 'Updated inline keyboard (replaces existing).'),
];

const CHAT_GET_FIELDS: ReadonlyArray<TelegramFieldDescriptor> = [
  field('chat_id', 'ChatId', true, 'Target chat to fetch metadata for. Returns: id, type, title, username, description, member_count, etc.'),
];

const WEBHOOK_FIELDS: ReadonlyArray<TelegramFieldDescriptor> = [
  // trigger:webhook is INBOUND — fields here are what the parser surfaces
  // to the OT from Update payload (after discriminating message/callback_query/etc.)
  field('update_id', 'MessageId', true, 'Unique update sequence number (Telegram-managed).'),
  field('chat_id', 'ChatId', false, 'Chat where the event originated (when applicable).'),
  field('message_id', 'MessageId', false, 'Message ID (for message-type updates).'),
  field('user_id', 'UserId', false, 'Sender user ID (for message/callback_query/inline_query).'),
  field('text', 'Text', false, 'Message text (for message-type updates).'),
  field('callback_data', 'Text', false, 'Callback button data (for callback_query updates).'),
];

const OPERATION_CATALOG: Readonly<Record<TelegramOperationName, TelegramOperationSchema>> = {
  'message:sendMessage': {
    name:            'message:sendMessage',
    apiMethod:       'sendMessage',
    httpMethod:      'POST',
    resource:        'message',
    operation:       'sendMessage',
    contract:        'reciprocal',
    identityCapture: 'response.message_id',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          SEND_MESSAGE_FIELDS,
  },
  'message:sendMedia': {
    name:            'message:sendMedia',
    apiMethod:       'sendMedia (collapsed)',  // dispatched via mediaType
    httpMethod:      'POST',
    resource:        'message',
    operation:       'sendMedia',
    contract:        'reciprocal',
    identityCapture: 'response.message_id',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          SEND_MEDIA_FIELDS,
    mediaTypeMethods: {
      photo:     'sendPhoto',
      document:  'sendDocument',
      audio:     'sendAudio',
      video:     'sendVideo',
      animation: 'sendAnimation',
      sticker:   'sendSticker',
    },
  },
  'message:editMessageText': {
    name:            'message:editMessageText',
    apiMethod:       'editMessageText',
    httpMethod:      'POST',
    resource:        'message',
    operation:       'editMessageText',
    contract:        'outbound',
    identityCapture: 'externalId.message_id',
    hasInbound:      false,
    hasOutbound:     true,
    fields:          EDIT_MESSAGE_TEXT_FIELDS,
  },
  'chat:get': {
    name:            'chat:get',
    apiMethod:       'getChat',
    httpMethod:      'POST',
    resource:        'chat',
    operation:       'get',
    contract:        'inbound',
    identityCapture: 'none',
    hasInbound:      true,
    hasOutbound:     false,
    fields:          CHAT_GET_FIELDS,
  },
  'trigger:webhook': {
    name:            'trigger:webhook',
    apiMethod:       'webhook (inbound)',
    httpMethod:      'POST',  // inbound — Telegram POSTs to our webhook
    resource:        'trigger',
    operation:       'webhook',
    contract:        'inbound',
    identityCapture: 'composite.update',
    hasInbound:      true,
    hasOutbound:     false,
    fields:          WEBHOOK_FIELDS,
  },
};

/**
 * List the 5 handshake-driven operations. Sin HTTP — catálogo estático.
 */
export function listOperations(): TelegramOperationSchema[] {
  return Object.values(OPERATION_CATALOG).map((op) => ({ ...op }));
}

/**
 * Get schema for a specific op. Throws when name unknown.
 */
export function getOperationSchema(opName: string): TelegramOperationSchema {
  const op = OPERATION_CATALOG[opName as TelegramOperationName];
  if (!op) {
    throw new Error(
      `Telegram getOperationSchema: unknown operation '${opName}'. ` +
      `Supported: ${Object.keys(OPERATION_CATALOG).join(', ')}.`,
    );
  }
  return { ...op };
}

export function isValidTelegramOperation(opName: string): boolean {
  return opName in OPERATION_CATALOG;
}

// ────────────────────────────────────────────────────────────────────
// Update payload schema (trigger:webhook inbound parser)
// ────────────────────────────────────────────────────────────────────

export type TelegramUpdateType =
  | 'message' | 'edited_message' | 'channel_post' | 'edited_channel_post'
  | 'callback_query' | 'inline_query'
  | 'poll' | 'pre_checkout_query' | 'shipping_query'
  | 'unknown';

export interface TelegramUpdateSchema {
  /** All possible discriminated update sub-types (TelegramUpdateType). */
  updateTypes: ReadonlyArray<Exclude<TelegramUpdateType, 'unknown'>>;
  /** Fields the adapter parser will surface for the OT. */
  flatFields:  ReadonlyArray<TelegramFieldDescriptor>;
}

export function getUpdateSchema(): TelegramUpdateSchema {
  return {
    updateTypes: [
      'message', 'edited_message', 'channel_post', 'edited_channel_post',
      'callback_query', 'inline_query',
      'poll', 'pre_checkout_query', 'shipping_query',
    ],
    flatFields: WEBHOOK_FIELDS,
  };
}

/**
 * Discriminate the update type from a raw Update payload. Returns
 * 'unknown' when none of the known sub-fields is present (defensive —
 * Bot API may add new types future). Used by adapter parseResponse +
 * legacy executor `handleWebhook`.
 */
export function discriminateUpdate(update: unknown): TelegramUpdateType {
  if (!update || typeof update !== 'object') return 'unknown';
  const u = update as Record<string, unknown>;
  if (u.message)             return 'message';
  if (u.edited_message)      return 'edited_message';
  if (u.channel_post)        return 'channel_post';
  if (u.edited_channel_post) return 'edited_channel_post';
  if (u.callback_query)      return 'callback_query';
  if (u.inline_query)        return 'inline_query';
  if (u.poll)                return 'poll';
  if (u.pre_checkout_query)  return 'pre_checkout_query';
  if (u.shipping_query)      return 'shipping_query';
  return 'unknown';
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — for adapter nativeTypeToCanonical mapping
// ────────────────────────────────────────────────────────────────────

/**
 * Telegram native types listing (for backend adapter `nativeTypes()`
 * introspection). Each entry namespaced `telegram:<TypeName>`.
 */
export function listNativeTypes(): ReadonlyArray<{ nativeType: string; canonical: string }> {
  return [
    // System
    { nativeType: `${TG}Method`,           canonical: 'String'  },
    { nativeType: `${TG}BotId`,            canonical: 'Long'    },
    { nativeType: `${TG}Limit`,            canonical: 'Integer' },
    // Identifier
    { nativeType: `${TG}ChatId`,           canonical: 'String'  },  // poly: handles numeric AND @username
    { nativeType: `${TG}MessageId`,        canonical: 'Long'    },
    { nativeType: `${TG}UserId`,           canonical: 'Long'    },
    { nativeType: `${TG}ThreadId`,         canonical: 'Long'    },
    // Content
    { nativeType: `${TG}Text`,             canonical: 'Text'    },
    { nativeType: `${TG}Caption`,          canonical: 'Text'    },
    { nativeType: `${TG}ParseMode`,        canonical: 'String'  },
    { nativeType: `${TG}Bool`,             canonical: 'Boolean' },
    // File
    { nativeType: `${TG}FileRef`,          canonical: 'String'  },
    { nativeType: `${TG}FileId`,           canonical: 'String'  },
    { nativeType: `${TG}FileUrl`,          canonical: 'String'  },
    // Geo
    { nativeType: `${TG}Latitude`,         canonical: 'Double'  },
    { nativeType: `${TG}Longitude`,        canonical: 'Double'  },
    // Composite
    { nativeType: `${TG}InlineKeyboard`,   canonical: 'Object'  },
    { nativeType: `${TG}ReplyKeyboard`,    canonical: 'Object'  },
    { nativeType: `${TG}AdditionalFields`, canonical: 'Object'  },
    // Reference
    { nativeType: `${TG}CallbackId`,       canonical: 'String'  },
    { nativeType: `${TG}InlineQueryId`,    canonical: 'String'  },
    { nativeType: `${TG}MediaType`,        canonical: 'String'  },
  ];
}

// ────────────────────────────────────────────────────────────────────
// Auth helpers
// ────────────────────────────────────────────────────────────────────

function getAccessToken(creds: ServiceCredentials): string {
  return String(creds.accessToken || creds.token || creds.botToken || '').trim();
}

function getBaseUrl(creds: ServiceCredentials): string {
  const raw = String(creds.baseUrl || TELEGRAM_API_BASE).trim().replace(/\/+$/, '');
  return raw || TELEGRAM_API_BASE;
}

// ────────────────────────────────────────────────────────────────────
// Public — getMe (preflight + spoof detection)
// ────────────────────────────────────────────────────────────────────

/**
 * Fetch bot info from `/bot<TOKEN>/getMe`. Dual purpose:
 *   1. Validate token authenticity (Telegram returns 401 if revoked)
 *   2. Spoof detection — `bot.id` echo must match token prefix int.
 *      Mismatch → throw `TelegramBotIdMismatchError` (cross-tenant abuse
 *      defense — paridad Stripe livemode flag Fase 21.1, Supabase host
 *      Fase 22.1).
 *
 * Throws:
 *   · `TelegramApiError(status, description, errorCode?)` for 4xx/5xx
 *     o `{ok: false}` body
 *   · `TelegramBotIdMismatchError(tokenBotId, responseBotId)` cuando spoof
 *   · Generic Error si format invalid o JSON parse fails
 */
export async function getMe(creds: ServiceCredentials): Promise<TelegramBotInfo> {
  const token = getAccessToken(creds);
  if (!token) throw new Error('Telegram getMe: accessToken credential is required');
  if (!isValidBotToken(token)) {
    throw new Error('Telegram getMe: accessToken format invalid (expected `<bot_id>:<35+ chars>`)');
  }
  const baseUrl = getBaseUrl(creds);

  const res = await retryFetch(
    `${baseUrl}/bot${token}/getMe`,
    { method: 'GET', headers: { 'Content-Type': 'application/json' } },
  );

  let body: any;
  try {
    body = await res.json();
  } catch (err) {
    throw new TelegramApiError(res.status, `invalid JSON response — ${(err as Error).message}`);
  }

  if (!res.ok || !body?.ok) {
    throw new TelegramApiError(
      res.status,
      String(body?.description ?? body?.error ?? `HTTP ${res.status}`),
      typeof body?.error_code === 'number' ? body.error_code : undefined,
    );
  }

  const info = body.result as TelegramBotInfo;
  if (!info || typeof info.id !== 'number') {
    throw new TelegramApiError(res.status, 'getMe response missing result.id');
  }

  // Spoof detection — token bot_id prefix must match response.id
  const tokenBotId = extractBotId(token);
  if (tokenBotId !== null && tokenBotId !== info.id) {
    throw new TelegramBotIdMismatchError(tokenBotId, info.id);
  }

  return info;
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para Fase 23.2 adapter + tester
// ────────────────────────────────────────────────────────────────────

export { getAccessToken, getBaseUrl };
