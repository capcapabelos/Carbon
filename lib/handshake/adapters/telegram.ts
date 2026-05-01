// lib/handshake/adapters/telegram.ts
// ═══════════════════════════════════════════════════════════════════
// TelegramHandshakeAdapter — Fase 23.2
// ═══════════════════════════════════════════════════════════════════
//
// Décimo séptimo servicio del paradigma handshake — primero "Messaging/
// Notification" category (vs los 16 anteriores: 4 SQL connection-based,
// 5 REST tabular, 5 REST entity-catalog, 2 NoSQL/columnar). 5 ops
// handshake-driven sobre 3 resources (message × 3 + chat × 1 + trigger × 1):
//
//   · message:sendMessage     — reciprocal, identity Path A vía
//                               `response.result.message_id`.
//   · message:sendMedia       — reciprocal, collapsed dispatch vía
//                               `params.mediaType` discriminator (Fase 23.0).
//   · message:editMessageText — outbound, externalId locator vía
//                               message_id captured de send anterior.
//   · chat:get                — inbound single, OT enrichment con chat
//                               metadata (title, member_count, type, etc.).
//   · trigger:webhook         — inbound batch, primer service handshake
//                               con trigger adapter formal (Fase 23.0).
//
// `:delete*` / `:pin*` / chat admin / callback responses / file:get /
// notification-only sends → governed (out of scope handshake — paridad con
// Stripe MeterEvent fire-and-forget).
//
// Decisiones críticas Fase 23.0 → 23.2
// ─────────────────────────────────────
//   1. Categoría "Messaging/Notification" — primer service del paradigm.
//      Output dominante = side-effect (send). Identity capture solo cuando
//      el send se reusa (edit posterior). Static catálogo per Bot API
//      version (v8.0+).
//   2. Markup escaping AUTO en assembleRequest — primer service con
//      content-injection threat. Field con `markupEscaped: true` + un
//      `parse_mode` set → `escapeForParseMode` aplicado defensivamente
//      en static bindings con literal markup chars. Shared module
//      `lib/handshake/shared/telegramMarkupGuard.ts` consumido por
//      backend + UI + tests (lección 16.6 M.1 incorporada desde día 1).
//   3. NO multi-statement / NO injection guard — Bot API atómico per-op,
//      no SQL textual exposure.
//   4. NO cursor — no batch list ops handshake (los list-style legacy son
//      governed).
//   5. Identity Path A vía `response.result.message_id` — más simple que
//      SQL `RETURNING` clause (no synthesis, just JSON parse). Adapter
//      parser reads response.result.message_id → externalId.
//   6. Trigger adapter handshake integration desde día 1 — primer service
//      con `trigger:webhook` formal handshake inbound batch. Update
//      payload discriminated via `discriminateUpdate(update)` del schema
//      layer; parser flatten al fields plano (update_id/chat_id/message_id/
//      user_id/text/callback_data) consumible por inbound bindings.
//   7. `useExactFieldNames: true` en TODOS los assemblers desde día 1
//      (lección 15.6 B.1 cross-fase).
//   8. Spoof detection — schema layer `getMe` valida bot.id mismatch,
//      adapter delega y propaga el error en discoverSchema.
//
// Auth (paridad executor + tester)
// ─────────────────────────────────
//   · `creds.accessToken` — Bot token from BotFather (`<bot_id>:<secret>`)
//     Format-validated via `isValidBotToken` (schema layer).
//   · `creds.baseUrl` (opcional, default `https://api.telegram.org`) —
//     override para self-hosted Bot API server (uncommon).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  discriminateUpdate,
  getMe,
  getOperationSchema,
  isValidBotToken,
  isValidTelegramOperation,
  listNativeTypes,
  type TelegramBotInfo,
  type TelegramOperationName,
  type TelegramOperationSchema,
} from '@/lib/services/telegram/schema';
import { escapeForParseMode } from '@/lib/handshake/shared/telegramMarkupGuard';
import type {
  CanonicalDataType,
  Identity,
  ServiceSchemaSnapshot,
  TelegramFieldDescriptor,
  TelegramOperationDescriptor,
  TelegramSchemaData,
} from '../types';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AdapterDiscoveryParams,
  type AssembleRequestInput,
  type HandshakeServiceAdapter,
  type NativeTypeMapping,
  type ParsedResponseItem,
} from './types';

const TG = 'telegram:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog (built from schema layer's listNativeTypes)
// ──────────────────────────────────────────────────────────────────

/**
 * Build NativeTypeMapping[] from the schema layer's source-of-truth list.
 * Each entry adds writable + systemField flags per Telegram conventions.
 */
function buildNativeTypeCatalog(): NativeTypeMapping[] {
  const SYSTEM = new Set(['telegram:Method', 'telegram:BotId', 'telegram:Limit']);
  return listNativeTypes().map((t) => ({
    nativeType:  t.nativeType,
    canonical:   t.canonical as CanonicalDataType,
    writable:    true,
    systemField: SYSTEM.has(t.nativeType),
  }));
}

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = buildNativeTypeCatalog();

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Telegram native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${TG}ChatId`,        // Most common String use is chat_id
  Text:      `${TG}Text`,
  URL:       `${TG}FileUrl`,
  Long:      `${TG}MessageId`,
  Integer:   `${TG}Limit`,
  Double:    `${TG}Latitude`,
  Boolean:   `${TG}Bool`,
  Object:    `${TG}InlineKeyboard`,
  Enum:      `${TG}ParseMode`,
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (5 ops × 3 resources)
// ──────────────────────────────────────────────────────────────────

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  'message:sendMessage': {
    resource: 'message', operation: 'sendMessage', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'message:sendMedia': {
    resource: 'message', operation: 'sendMedia', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'message:editMessageText': {
    resource: 'message', operation: 'editMessageText', contract: 'outbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: true, hasInbound: false, batchInbound: false,
  },
  'chat:get': {
    resource: 'chat', operation: 'get', contract: 'inbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: false, hasInbound: true, batchInbound: false,
  },
  'trigger:webhook': {
    resource: 'trigger', operation: 'webhook', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
  },
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface TelegramDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource (message/chat/trigger). */
  resource: string;
  /** Operation (sendMessage/sendMedia/editMessageText/get/webhook). */
  operation: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${TG}ChatId`,        `${TG}Text`,           `${TG}Caption`,
  `${TG}FileRef`,       `${TG}FileId`,         `${TG}FileUrl`,
  `${TG}ParseMode`,     `${TG}MediaType`,
  `${TG}CallbackId`,    `${TG}InlineQueryId`,
  `${TG}Method`,
]);

function validateOutboundBindingForTelegram(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('telegram', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // InlineKeyboard / ReplyKeyboard / AdditionalFields acepta objects natively
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'telegram', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections (schema → handshake types)
// ──────────────────────────────────────────────────────────────────

function fieldToDescriptor(f: TelegramOperationSchema['fields'][number]): TelegramFieldDescriptor {
  const out: TelegramFieldDescriptor = {
    name:          f.name,
    nativeType:    `${TG}${f.nativeType}`,
    dataType:      f.nativeType,
    required:      f.required,
    markupEscaped: f.markupEscaped === true,
  };
  if (f.enumValues && f.enumValues.length > 0) out.enumValues = [...f.enumValues];
  if (typeof f.maxLength === 'number') out.maxLength = f.maxLength;
  if (f.description) out.description = f.description;
  return out;
}

function opSchemaToDescriptor(s: TelegramOperationSchema): TelegramOperationDescriptor {
  const out: TelegramOperationDescriptor = {
    name:            s.name,
    apiMethod:       s.apiMethod,
    resource:        s.resource,
    operation:       s.operation,
    identityCapture: s.identityCapture,
    hasInbound:      s.hasInbound,
    hasOutbound:     s.hasOutbound,
  };
  if (s.mediaTypeMethods) out.mediaTypeMethods = { ...s.mediaTypeMethods };
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const telegramHandshakeAdapter: HandshakeServiceAdapter<TelegramSchemaData> = {
  service:     'telegram',
  displayName: 'Telegram',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<TelegramSchemaData>> {
    const p = params as TelegramDiscoveryParams;
    if (!p.resource) throw new SchemaDiscoveryError('telegram', 'missing resource');
    if (!p.operation) throw new SchemaDiscoveryError('telegram', 'missing operation');

    const opName = `${p.resource}:${p.operation}` as TelegramOperationName;
    if (!isValidTelegramOperation(opName)) {
      throw new SchemaDiscoveryError(
        'telegram',
        `unsupported operation '${opName}'. Handshake-driven: message:sendMessage / message:sendMedia / message:editMessageText / chat:get / trigger:webhook.`,
      );
    }

    const token = String(credentials.accessToken || credentials.token || credentials.botToken || '').trim();
    if (!token) throw new SchemaDiscoveryError('telegram', 'accessToken credential is required');
    if (!isValidBotToken(token)) {
      throw new SchemaDiscoveryError(
        'telegram',
        'accessToken format invalid (expected `<bot_id>:<35+ chars>`)',
      );
    }

    // Preflight: getMe — validates token + spoof detection (bot.id mismatch).
    // trigger:webhook puede skipear el preflight si el caller no quiere
    // hacer round-trip (deferred — solo flag para now).
    let botInfo: TelegramBotInfo | undefined;
    try {
      botInfo = await getMe(credentials);
    } catch (err) {
      throw new SchemaDiscoveryError('telegram', (err as Error).message, err);
    }

    const opSchema = getOperationSchema(opName);
    const fields = opSchema.fields.map(fieldToDescriptor);
    const requiredFields = fields.filter((f) => f.required).map((f) => f.name);

    const serviceData: TelegramSchemaData = {
      resource:       opSchema.resource,
      operation:      opSchema.operation,
      opDescriptor:   opSchemaToDescriptor(opSchema),
      fields,
      requiredFields,
      botInfo: botInfo ? {
        id:         botInfo.id,
        username:   botInfo.username,
        first_name: botInfo.first_name,
      } : undefined,
    };

    return {
      service:      'telegram',
      version:      'bot-api-v8',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('telegram', resource, operation);
    }
    return { service: 'telegram', ...profile };
  },

  nativeTypeToCanonical(nativeType: string): CanonicalDataType | null {
    return NATIVE_BY_KEY.get(nativeType)?.canonical ?? null;
  },

  canonicalToNativeType(canonical: CanonicalDataType): string | null {
    return CANONICAL_TO_NATIVE[canonical] ?? null;
  },

  isWritable(nativeType: string): boolean {
    return NATIVE_BY_KEY.get(nativeType)?.writable ?? false;
  },

  nativeTypes(): NativeTypeMapping[] {
    return NATIVE_TYPE_CATALOG.map((m) => ({ ...m }));
  },

  // ── Execution-time ─────────────────────────────────────────────

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile,
    } = input;

    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForTelegram(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as TelegramSchemaData | undefined;
    if (!data) {
      throw new Error('telegram assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'message:sendMessage':     return assembleSendMessage(resolvedOutbound, data);
      case 'message:sendMedia':       return assembleSendMedia(resolvedOutbound, data);
      case 'message:editMessageText': return assembleEditMessage(identity, resolvedOutbound, data);
      case 'chat:get':                return assembleChatGet(identity, data);
      case 'trigger:webhook':         return assembleWebhook(data);
      default:
        throw new UnsupportedOperationError('telegram', profile.resource, profile.operation);
    }
  },

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    const isEnvelope =
      typeof rawResponse === 'object' && rawResponse !== null
      && 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    if (inner == null) return [];

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'message:sendMessage':
      case 'message:sendMedia':
        return [parseSendResponse(inner)];

      case 'message:editMessageText':
        return [{ fields: extractEditFields(inner), identity: null, raw: inner }];

      case 'chat:get':
        return [parseChatGetResponse(inner)];

      case 'trigger:webhook':
        return [parseWebhookUpdate(inner)];

      default:
        return [];
    }
  },

  // No batch pagination — all 5 ops are single-item or trigger-event-driven.
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'resource', 'operation', 'apiMethod',
]);

/**
 * Apply markup escaping to text/caption fields when parse_mode set.
 * Idempotent gate: only escape if parse_mode is set AND value is string.
 * This is conservative — caller can always pre-escape (skip auto by NOT
 * setting parse_mode), but un-escaped content with parse_mode IS the
 * common bug case.
 */
function applyMarkupEscape(
  body:   Record<string, unknown>,
  fields: TelegramFieldDescriptor[],
): Record<string, unknown> {
  const parseMode = typeof body.parse_mode === 'string' ? body.parse_mode : undefined;
  if (!parseMode) return body;

  const escapableNames = new Set(
    fields.filter((f) => f.markupEscaped).map((f) => f.name),
  );
  if (escapableNames.size === 0) return body;

  const out: Record<string, unknown> = { ...body };
  for (const name of escapableNames) {
    const v = out[name];
    if (typeof v === 'string') {
      out[name] = escapeForParseMode(v, parseMode);
    }
  }
  return out;
}

function partitionBody(
  resolvedOutbound: Record<string, unknown>,
): { body: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) continue;
    body[key] = value;
  }
  return { body };
}

function requireFieldsContext(
  data: TelegramSchemaData,
  op:   string,
): { fields: TelegramFieldDescriptor[]; fieldNames: Set<string> } {
  if (!data.fields || data.fields.length === 0) {
    throw new Error(
      `telegram ${op}: missing fields in serviceSchemaSnapshot — re-discover with resource+operation`,
    );
  }
  return {
    fields:     data.fields,
    fieldNames: new Set(data.fields.map((f) => f.name)),
  };
}

/**
 * `message:sendMessage` — POST /bot<TOKEN>/sendMessage with JSON body.
 *
 * Identity Path A: response.result.message_id captured by parser.
 * Auto-escape: text field when parse_mode set.
 */
function assembleSendMessage(
  resolvedOutbound: Record<string, unknown>,
  data:             TelegramSchemaData,
): Record<string, unknown> {
  const { fields, fieldNames } = requireFieldsContext(data, 'message:sendMessage');
  const { body } = partitionBody(resolvedOutbound);

  // Filter to schema-known fields (drift safety)
  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    validBody[key] = value;
  }

  if (validBody.chat_id === undefined || validBody.chat_id === null || validBody.chat_id === '') {
    throw new Error('telegram message:sendMessage: chat_id is required');
  }
  if (validBody.text === undefined || validBody.text === null || validBody.text === '') {
    throw new Error('telegram message:sendMessage: text is required');
  }

  const escapedBody = applyMarkupEscape(validBody, fields);

  return {
    resource: 'message',
    operation: 'sendMessage',
    apiMethod: 'sendMessage',
    ...escapedBody,
    useExactFieldNames: true,
  };
}

/**
 * `message:sendMedia` — collapsed dispatch via mediaType discriminator.
 *   POST /bot<TOKEN>/<sendPhoto|sendDocument|sendAudio|sendVideo|sendAnimation|sendSticker>
 *
 * Identity Path A: response.result.message_id.
 * Auto-escape: caption field when parse_mode set.
 */
function assembleSendMedia(
  resolvedOutbound: Record<string, unknown>,
  data:             TelegramSchemaData,
): Record<string, unknown> {
  const { fields, fieldNames } = requireFieldsContext(data, 'message:sendMedia');
  const { body } = partitionBody(resolvedOutbound);

  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    validBody[key] = value;
  }

  if (validBody.chat_id === undefined || validBody.chat_id === null || validBody.chat_id === '') {
    throw new Error('telegram message:sendMedia: chat_id is required');
  }
  const mediaType = typeof validBody.mediaType === 'string' ? validBody.mediaType.toLowerCase() : '';
  const allowed = data.opDescriptor?.mediaTypeMethods ?? {};
  const apiMethod = allowed[mediaType];
  if (!apiMethod) {
    const valid = Object.keys(allowed).join('/') || 'photo/document/audio/video/animation/sticker';
    throw new Error(
      `telegram message:sendMedia: invalid or missing mediaType '${validBody.mediaType ?? ''}'. Expected: ${valid}.`,
    );
  }
  if (validBody.file === undefined || validBody.file === null || validBody.file === '') {
    throw new Error('telegram message:sendMedia: file is required (URL, file_id, or upload token)');
  }

  const escapedBody = applyMarkupEscape(validBody, fields);

  return {
    resource: 'message',
    operation: 'sendMedia',
    apiMethod,
    ...escapedBody,
    // Preserve mediaType for executor's collapsed dispatcher
    mediaType,
    useExactFieldNames: true,
  };
}

/**
 * `message:editMessageText` — POST /bot<TOKEN>/editMessageText.
 *
 * Locator: externalId.value === message_id. The chat_id must be bound
 * separately as outbound (Telegram requires both for edit). Auto-escape
 * text when parse_mode set.
 */
function assembleEditMessage(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             TelegramSchemaData,
): Record<string, unknown> {
  const { fields, fieldNames } = requireFieldsContext(data, 'message:editMessageText');
  const { body } = partitionBody(resolvedOutbound);

  if (identity.kind !== 'externalId') {
    throw new Error(`telegram message:editMessageText: requires externalId identity (got '${identity.kind}')`);
  }
  const messageId = identity.value;
  if (messageId === undefined || messageId === null || messageId === '') {
    throw new Error('telegram message:editMessageText: identity.value (message_id) is empty');
  }

  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    if (key === 'message_id') continue; // identity provides it
    validBody[key] = value;
  }

  if (validBody.chat_id === undefined || validBody.chat_id === null || validBody.chat_id === '') {
    throw new Error('telegram message:editMessageText: chat_id is required');
  }
  if (validBody.text === undefined || validBody.text === null || validBody.text === '') {
    throw new Error('telegram message:editMessageText: text is required');
  }

  const escapedBody = applyMarkupEscape(validBody, fields);

  return {
    resource: 'message',
    operation: 'editMessageText',
    apiMethod: 'editMessageText',
    message_id: messageId,
    ...escapedBody,
    useExactFieldNames: true,
  };
}

/**
 * `chat:get` — POST /bot<TOKEN>/getChat.
 *
 * Locator: externalId.value === chat_id (poly Long-or-String).
 */
function assembleChatGet(
  identity: AssembleRequestInput['identity'],
  _data:    TelegramSchemaData,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(`telegram chat:get: requires externalId identity (got '${identity.kind}')`);
  }
  const chatId = identity.value;
  if (chatId === undefined || chatId === null || chatId === '') {
    throw new Error('telegram chat:get: identity.value (chat_id) is empty');
  }

  return {
    resource: 'chat',
    operation: 'get',
    apiMethod: 'getChat',
    chat_id: chatId,
    useExactFieldNames: true,
  };
}

/**
 * `trigger:webhook` — inbound op, the assembler emits a sentinel for the
 * executor to dispatch as webhook handler. The actual payload comes from
 * the trigger adapter's webhook delivery; assembleRequest is used only
 * during sign-time validation (no real network call here).
 */
function assembleWebhook(_data: TelegramSchemaData): Record<string, unknown> {
  return {
    resource: 'trigger',
    operation: 'webhook',
    apiMethod: 'webhook',
    useExactFieldNames: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Parse `sendMessage`/`sendMedia` response.
 *
 * Bot API shape: `{ok: true, result: {message_id, chat: {...}, date, from: {...}, text?, ...}}`
 * Executor unwraps to `data: result`. Adapter receives `result` as inner.
 *
 * Captures externalId Path A from `result.message_id`.
 */
function parseSendResponse(inner: unknown): ParsedResponseItem {
  if (typeof inner !== 'object' || inner === null) {
    return { fields: {}, identity: null, raw: inner };
  }
  const r = inner as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  const messageIdRaw = r.message_id;
  if (messageIdRaw !== null && messageIdRaw !== undefined && messageIdRaw !== '') {
    const externalId = typeof messageIdRaw === 'number' || typeof messageIdRaw === 'string'
      ? String(messageIdRaw)
      : null;
    if (externalId !== null) {
      fields._externalId = externalId;
      identity = { externalId };
    }
  }

  // Surface flat top-level fields
  for (const [k, v] of Object.entries(r)) {
    fields[k] = v;
  }
  // Surface nested chat.id / chat.type for OT enrichment
  if (r.chat && typeof r.chat === 'object') {
    const chat = r.chat as Record<string, unknown>;
    if ('id' in chat) fields.chat_id = chat.id;
    if ('type' in chat) fields.chat_type = chat.type;
  }
  // Surface nested from.id for sender attribution
  if (r.from && typeof r.from === 'object') {
    const from = r.from as Record<string, unknown>;
    if ('id' in from) fields.from_id = from.id;
    if ('username' in from) fields.from_username = from.username;
  }

  return { fields, identity, raw: inner };
}

/**
 * Parse `editMessageText` response. Bot API returns either the edited
 * Message object OR `true` (for inline messages). Surface fields plain.
 */
function extractEditFields(inner: unknown): Record<string, unknown> {
  if (inner === true) return { _edited: true };
  if (typeof inner !== 'object' || inner === null) return {};
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(inner as Record<string, unknown>)) {
    fields[k] = v;
  }
  return fields;
}

/**
 * Parse `chat:get` response — Chat object.
 *
 * Bot API shape: `{id, type, title?, username?, first_name?, last_name?,
 *                  description?, member_count?, ...}`
 * No identity capture (inbound — caller already had chat_id).
 */
function parseChatGetResponse(inner: unknown): ParsedResponseItem {
  if (typeof inner !== 'object' || inner === null) {
    return { fields: {}, identity: null, raw: inner };
  }
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(inner as Record<string, unknown>)) {
    fields[k] = v;
  }
  return { fields, identity: null, raw: inner };
}

/**
 * Parse `trigger:webhook` Update payload.
 *
 * Bot API Update shape — discriminated union (message | edited_message |
 * channel_post | callback_query | inline_query | poll | etc.). Schema
 * layer's `discriminateUpdate` identifies sub-type; we flatten the
 * common useful fields (chat_id, message_id, user_id, text, callback_data)
 * into a single `fields` map for inbound bindings.
 *
 * No identity capture — webhook events are insertOnly batch from the
 * pipeline's perspective (multiple updates flow through over time).
 */
function parseWebhookUpdate(inner: unknown): ParsedResponseItem {
  if (typeof inner !== 'object' || inner === null) {
    return { fields: {}, identity: null, raw: inner };
  }
  const u = inner as Record<string, any>;
  const fields: Record<string, unknown> = {};

  // update_id always present
  if ('update_id' in u) fields.update_id = u.update_id;

  const updateType = discriminateUpdate(u);
  fields._updateType = updateType;

  // Extract common fields from the discriminated sub-object
  const sub = (() => {
    switch (updateType) {
      case 'message':             return u.message;
      case 'edited_message':      return u.edited_message;
      case 'channel_post':        return u.channel_post;
      case 'edited_channel_post': return u.edited_channel_post;
      case 'callback_query':      return u.callback_query;
      case 'inline_query':        return u.inline_query;
      case 'poll':                return u.poll;
      case 'pre_checkout_query':  return u.pre_checkout_query;
      case 'shipping_query':      return u.shipping_query;
      default:                    return null;
    }
  })();

  if (sub && typeof sub === 'object') {
    const s = sub as Record<string, any>;
    if (s.message_id !== undefined) fields.message_id = s.message_id;
    if (s.chat && typeof s.chat === 'object') {
      fields.chat_id = (s.chat as any).id;
      fields.chat_type = (s.chat as any).type;
    }
    if (s.from && typeof s.from === 'object') {
      fields.user_id = (s.from as any).id;
      fields.from_username = (s.from as any).username;
    }
    if (typeof s.text === 'string') fields.text = s.text;
    if (typeof s.data === 'string') fields.callback_data = s.data;  // callback_query
    if (typeof s.query === 'string') fields.query = s.query;        // inline_query
  }

  return { fields, identity: null, raw: inner };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function telegramIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return telegramHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

// Re-exports útiles para Fase 23.3 UI + 23.4 executor + tests
export { discriminateUpdate, escapeForParseMode };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(telegramHandshakeAdapter);
