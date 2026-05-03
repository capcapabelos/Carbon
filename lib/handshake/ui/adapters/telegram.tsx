// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/telegram.tsx — Fase 23.3
//
// Decimoséptimo HandshakeUIAdapter — Telegram. Primer service de la
// categoría "Messaging/Notification" (vs los 16 anteriores: SQL/REST
// tabular/REST entity-catalog/NoSQL). 5 ops handshake-driven sobre
// 3 resources (message × 3 + chat × 1 + trigger × 1).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `TELEGRAM_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/telegram.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 23.0-23.2 implementadas
// ────────────────────────────────────────
//   1. NO locator chain — `chat_id` es runtime input via outbound binding
//      (no UI picker). Diferenciador vs SQL 3-level / Stripe 1-level
//      (entity selector). Resource es message/chat/trigger pero NO se
//      "discovera" del bot — solo determina la op shape.
//   2. FieldDescriptor con chips: `required`, `markup` (text/caption con
//      parse_mode escape sensitivity), `enum` (parse_mode/mediaType count),
//      `composite` (InlineKeyboard/ReplyKeyboard), `runtime` (chat_id
//      typically bound runtime).
//   3. NativeTypeConfig: 13 editor types — ChatId con format hint
//      (numeric o @username), MessageId/UserId/ThreadId number, Text
//      textarea con max-length hint, Caption textarea (1024 max),
//      ParseMode enum dropdown, Bool TRUE/FALSE, FileRef text con 3-mode
//      hint (URL|file_id|upload), FileUrl text URL-validated, FileId text,
//      Latitude/Longitude number con range hint, InlineKeyboard JSON
//      textarea con structural validate, ReplyKeyboard JSON textarea,
//      MediaType enum dropdown.
//   4. validateBody con 8 rules: editMessageText/chat:get require
//      externalId identity, drift detection (snake_case strict), text/
//      caption length warnings, ParseMode value validation (enum check
//      static literals), MediaType value validation (sendMedia), markup
//      escape detection (warning si static literal con unescaped chars
//      + parse_mode), inline_keyboard structural validation (consume
//      shared markup guard), missing required fields warning.
//
// Shared markup guard usage
// ─────────────────────────
// Consumes `lib/handshake/shared/telegramMarkupGuard` para:
//   · `containsUnescapedMarkupChars` (Rule 6 — markup escape detection)
//   · `validateInlineKeyboard` (Rule 7 — composite shape check)
// Single source of truth backend ↔ UI (lección 16.6 M.1 desde día 1).
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { registerUIAdapter } from './registry';
import type {
  FieldDescriptorProps,
  HandshakeUIAdapter,
  NativeTypeConfigProps,
  UIActionProfile,
} from './types';
import type {
  HandshakeDraft,
  HandshakeValidationIssue,
  TelegramFieldDescriptor,
  TelegramSchemaData,
} from '@/lib/handshake/types';
import {
  containsUnescapedMarkupChars,
  validateInlineKeyboard,
} from '@/lib/handshake/shared/telegramMarkupGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix — 5 ops × 3 resources
// ──────────────────────────────────────────────────────────────────

type TelegramProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Send/edit response surface message_id (Path A) + chat_id + chat_type for nested
const TELEGRAM_SEND_RESPONSE_FIELDS = ['_externalId', 'message_id', 'chat_id', 'chat_type', 'from_id', 'from_username'];
const TELEGRAM_EDIT_RESPONSE_FIELDS = ['_edited', 'message_id', 'text'];
const TELEGRAM_CHAT_RESPONSE_FIELDS = ['id', 'type', 'title', 'username', 'description', 'member_count'];
const TELEGRAM_WEBHOOK_RESPONSE_FIELDS = ['_updateType', 'update_id', 'chat_id', 'message_id', 'user_id', 'text', 'callback_data', 'query'];

const SEND_TEMPLATE: TelegramProfileTemplate = {
  contract: 'reciprocal',
  needsIdentity: false, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: TELEGRAM_SEND_RESPONSE_FIELDS,
};

const EDIT_TEMPLATE: TelegramProfileTemplate = {
  contract: 'outbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: false, batchInbound: false,
  staticResponseFields: TELEGRAM_EDIT_RESPONSE_FIELDS,
};

const CHAT_GET_TEMPLATE: TelegramProfileTemplate = {
  contract: 'inbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: false, hasInbound: true, batchInbound: false,
  staticResponseFields: TELEGRAM_CHAT_RESPONSE_FIELDS,
};

const WEBHOOK_TEMPLATE: TelegramProfileTemplate = {
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: false, hasInbound: true, batchInbound: true,
  staticResponseFields: TELEGRAM_WEBHOOK_RESPONSE_FIELDS,
};

function makeMessageProfilesUI(): Record<string, TelegramProfileTemplate> {
  return {
    sendMessage:     SEND_TEMPLATE,
    sendMedia:       SEND_TEMPLATE,
    editMessageText: EDIT_TEMPLATE,
  };
}
function makeChatProfilesUI(): Record<string, TelegramProfileTemplate> {
  return { get: CHAT_GET_TEMPLATE };
}
function makeTriggerProfilesUI(): Record<string, TelegramProfileTemplate> {
  return { webhook: WEBHOOK_TEMPLATE };
}

const TELEGRAM_PROFILES_MATRIX: Record<string, Record<string, TelegramProfileTemplate>> = {
  message: makeMessageProfilesUI(),
  chat:    makeChatProfilesUI(),
  trigger: makeTriggerProfilesUI(),
};

export const TELEGRAM_RESOURCES: ReadonlyArray<string> = ['message', 'chat', 'trigger'];

export const TELEGRAM_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  message: ['sendMessage', 'sendMedia', 'editMessageText'],
  chat:    ['get'],
  trigger: ['webhook'],
};

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor — render rico de un Telegram field
// ──────────────────────────────────────────────────────────────────

interface TelegramFieldShape {
  name?:          unknown;
  nativeType?:    unknown;
  dataType?:      unknown;
  required?:      unknown;
  markupEscaped?: unknown;
  enumValues?:    unknown;
  maxLength?:     unknown;
  description?:   unknown;
}

function isTelegramField(value: unknown): value is TelegramFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { nativeType?: unknown }).nativeType === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

const COMPOSITE_DATA_TYPES: ReadonlySet<string> = new Set([
  'InlineKeyboard', 'ReplyKeyboard', 'AdditionalFields',
]);
const RUNTIME_HINT_FIELDS: ReadonlySet<string> = new Set([
  'chat_id', 'message_id', 'reply_to_message_id', 'message_thread_id',
]);

export function TelegramFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isTelegramField(field)) return null;

  const name          = String(field.name);
  const dataType      = typeof field.dataType === 'string' ? field.dataType : '';
  const required      = field.required === true;
  const markupEscaped = field.markupEscaped === true;
  const maxLen        = typeof field.maxLength === 'number' ? field.maxLength : null;
  const enumCount     = Array.isArray(field.enumValues) ? field.enumValues.length : 0;
  const isComposite   = COMPOSITE_DATA_TYPES.has(dataType);
  const isRuntimeHint = RUNTIME_HINT_FIELDS.has(name);
  const description   = typeof field.description === 'string' ? field.description : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        <span style={{ fontSize: 10, opacity: 0.7, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {dataType}
          {maxLen !== null && (dataType === 'Text' || dataType === 'Caption') && ` (${maxLen})`}
        </span>

        {required && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
          </span>
        )}
        {markupEscaped && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            markup
          </span>
        )}
        {isComposite && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            composite
          </span>
        )}
        {enumCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {enumCount} value{enumCount === 1 ? '' : 's'}
          </span>
        )}
        {isRuntimeHint && (
          <span style={{ ...CHIP_BASE, background: 'rgba(60, 100, 160, 0.10)', color: '#3a5985' }}>
            runtime
          </span>
        )}
      </div>

      {description && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          {description}
        </div>
      )}
      {markupEscaped && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Auto-escaped per parse_mode (MarkdownV2 strict, HTML &lt;b&gt;/&lt;i&gt;/&lt;u&gt;/&lt;a&gt;/&lt;code&gt; whitelist)
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — 13 editor types
// ──────────────────────────────────────────────────────────────────

const TELEGRAM_INT_TYPES = new Set<string>([
  'telegram:MessageId', 'telegram:UserId', 'telegram:ThreadId',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function TelegramNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — TRUE/FALSE dropdown
  if (nativeType === 'telegram:Bool') {
    const v = value === true ? 'true' : value === false ? 'false' : '';
    return (
      <select
        value={v}
        onChange={(e) => {
          const next = e.target.value;
          if (next === 'true') onChange(true);
          else if (next === 'false') onChange(false);
          else onChange(null);
        }}
        style={INPUT_STYLE}
      >
        <option value="">— pick value —</option>
        <option value="true">TRUE</option>
        <option value="false">FALSE</option>
      </select>
    );
  }

  // ChatId — text input, polymorphic Long-or-String
  if (nativeType === 'telegram:ChatId') {
    return (
      <input
        type="text"
        value={typeof value === 'string' || typeof value === 'number' ? String(value) : ''}
        onChange={(e) => {
          const v = e.target.value;
          // Auto-detect: leading digit → number, leading @ or letter → string
          if (/^-?\d+$/.test(v.trim())) onChange(Number(v));
          else onChange(v);
        }}
        placeholder="-1001234567890 (group/supergroup) OR @channelusername"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Integer types — MessageId / UserId / ThreadId
  if (TELEGRAM_INT_TYPES.has(nativeType)) {
    return (
      <input
        type="number"
        step="1"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="0 (Telegram-managed integer ID)"
        style={INPUT_STYLE}
      />
    );
  }

  // Text — textarea, max 4096 chars
  if (nativeType === 'telegram:Text') {
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Message body (1-4096 chars). Markup auto-escaped per parse_mode if set."
        maxLength={4096}
        style={INPUT_STYLE}
      />
    );
  }

  // Caption — textarea, max 1024 chars
  if (nativeType === 'telegram:Caption') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Media caption (1-1024 chars)."
        maxLength={1024}
        style={INPUT_STYLE}
      />
    );
  }

  // ParseMode — dropdown
  if (nativeType === 'telegram:ParseMode') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— plain text (no markup) —</option>
        <option value="MarkdownV2">MarkdownV2 (strict, recommended)</option>
        <option value="HTML">HTML (b/i/u/s/a/code/pre)</option>
        <option value="Markdown">Markdown (legacy, deprecated)</option>
      </select>
    );
  }

  // MediaType — dropdown for sendMedia
  if (nativeType === 'telegram:MediaType') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pick media type —</option>
        <option value="photo">photo (sendPhoto)</option>
        <option value="document">document (sendDocument)</option>
        <option value="audio">audio (sendAudio)</option>
        <option value="video">video (sendVideo)</option>
        <option value="animation">animation (sendAnimation, GIFs/MP4)</option>
        <option value="sticker">sticker (sendSticker)</option>
      </select>
    );
  }

  // FileRef — 3-mode picker: URL | file_id | upload
  if (nativeType === 'telegram:FileRef') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://... (URL) OR file_id (Telegram-cached) OR attach://<key> (upload)"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // FileUrl — public HTTPS URL
  if (nativeType === 'telegram:FileUrl') {
    return (
      <input
        type="url"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://example.com/file.jpg"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // FileId — Telegram-internal cached identifier
  if (nativeType === 'telegram:FileId') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="AgACAgIAAxk... (Telegram-cached file_id)"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Latitude / Longitude — number with range hint
  if (nativeType === 'telegram:Latitude') {
    return (
      <input
        type="number"
        step="0.000001"
        min="-90"
        max="90"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="-90.0 to 90.0 (degrees north)"
        style={INPUT_STYLE}
      />
    );
  }
  if (nativeType === 'telegram:Longitude') {
    return (
      <input
        type="number"
        step="0.000001"
        min="-180"
        max="180"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="-180.0 to 180.0 (degrees east)"
        style={INPUT_STYLE}
      />
    );
  }

  // InlineKeyboard / ReplyKeyboard / AdditionalFields — JSON textarea
  if (
    nativeType === 'telegram:InlineKeyboard' ||
    nativeType === 'telegram:ReplyKeyboard' ||
    nativeType === 'telegram:AdditionalFields'
  ) {
    let placeholder = '{"inline_keyboard": [[{"text": "Click", "callback_data": "x"}]]}';
    if (nativeType === 'telegram:ReplyKeyboard') {
      placeholder = '{"keyboard": [[{"text": "Yes"}, {"text": "No"}]], "resize_keyboard": true}';
    } else if (nativeType === 'telegram:AdditionalFields') {
      placeholder = '{"disable_notification": true, "protect_content": false}';
    }
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value, null, 2) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // CallbackId / InlineQueryId — text
  if (nativeType === 'telegram:CallbackId' || nativeType === 'telegram:InlineQueryId') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={nativeType === 'telegram:CallbackId' ? 'callback_query.id (Telegram-managed)' : 'inline_query.id (Telegram-managed)'}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Default — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 23.3 (8 rules)
// ──────────────────────────────────────────────────────────────────

const TELEGRAM_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  message: new Set(['sendMessage', 'sendMedia', 'editMessageText']),
  chat:    new Set(['get']),
  trigger: new Set(['webhook']),
};

/**
 * System-managed fields (adapter-output / pagination / discriminator). EXEMPT
 * from drift warning. Subset (Telegram has fewer system fields than SQL).
 */
const TELEGRAM_REQUEST_PARAMS: ReadonlySet<string> = new Set([
  'resource', 'operation', 'apiMethod',
  'useExactFieldNames',
  'mediaType',  // sendMedia discriminator (NOT a body field — surfaces via opDescriptor)
]);

const PARSE_MODE_VALUES: ReadonlySet<string> = new Set(['MarkdownV2', 'HTML', 'Markdown']);
const MEDIA_TYPE_VALUES: ReadonlySet<string> = new Set([
  'photo', 'document', 'audio', 'video', 'animation', 'sticker',
]);

const PK_REQUIRED_OPS: ReadonlySet<string> = new Set([
  'editMessageText',  // message:editMessageText — message_id locator
  'get',              // chat:get — chat_id locator
]);

export function validateTelegramBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = TELEGRAM_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as TelegramSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldByName = new Map<string, TelegramFieldDescriptor>(
    fields.map((f) => [f.name, f]),
  );
  const outbound = draft.outbound ?? [];

  // ──────────────────────────────────────────────────────────────
  // Rule 1: editMessageText / chat:get require externalId identity
  // ──────────────────────────────────────────────────────────────
  if (PK_REQUIRED_OPS.has(draft.operation) && draft.identity.kind !== 'externalId') {
    const idTarget =
      draft.operation === 'editMessageText' ? 'message_id (from prior send)'
      : 'chat_id';
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${draft.resource}:${draft.operation} requires externalId identity (the ${idTarget}). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: Drift detection — outbound binding to unknown field
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (TELEGRAM_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!fieldByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references field '${b.serviceField}' but it doesn't exist in snapshot ` +
            `of operation '${draft.resource}:${draft.operation}'. Bot API field names are snake_case ` +
            `(chat_id, parse_mode) — check exact spelling or re-discover the schema.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: ParseMode value validation (enum check static literals)
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (b.serviceField !== 'parse_mode') continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;
    if (!PARSE_MODE_VALUES.has(b.source.value)) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.parse_mode`,
        code:     'invalid_binding_source',
        message:
          `parse_mode value '${b.source.value}' is invalid. Allowed: MarkdownV2 (recommended), HTML, ` +
          `Markdown (legacy). Bot API will reject the request with 'Bad Request: invalid parse_mode'.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: MediaType value validation (sendMedia only)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'sendMedia') {
    const mediaBinding = outbound.find((b) => b.serviceField === 'mediaType');
    if (!mediaBinding) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.mediaType',
        code:     'missing_required_outbound',
        message:
          `message:sendMedia requires the 'mediaType' field bound (photo/document/audio/video/animation/sticker). ` +
          `The collapsed dispatch resolves the API method via this discriminator.`,
      });
    } else if (mediaBinding.source.kind === 'static' && typeof mediaBinding.source.value === 'string') {
      const mt = mediaBinding.source.value.toLowerCase();
      if (!MEDIA_TYPE_VALUES.has(mt)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.mediaType',
          code:     'invalid_binding_source',
          message:
            `mediaType '${mediaBinding.source.value}' is invalid. Allowed: ${[...MEDIA_TYPE_VALUES].join(', ')}.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: text/caption length warnings
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    const f = fieldByName.get(b.serviceField);
    if (!f || typeof f.maxLength !== 'number') continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;
    if (b.source.value.length > f.maxLength) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Field '${b.serviceField}' static value length (${b.source.value.length}) exceeds Telegram cap ` +
          `(${f.maxLength}). Bot API will reject with 'Bad Request: message text is too long'.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Markup escape detection (warning for static literals)
  // ──────────────────────────────────────────────────────────────
  const parseModeBinding = outbound.find((b) => b.serviceField === 'parse_mode');
  const parseModeStaticVal =
    parseModeBinding?.source.kind === 'static' && typeof parseModeBinding.source.value === 'string'
      ? parseModeBinding.source.value
      : undefined;

  if (parseModeStaticVal && PARSE_MODE_VALUES.has(parseModeStaticVal)) {
    for (const b of outbound) {
      const f = fieldByName.get(b.serviceField);
      if (!f || !f.markupEscaped) continue;
      if (b.source.kind !== 'static') continue;
      if (typeof b.source.value !== 'string') continue;
      if (containsUnescapedMarkupChars(b.source.value, parseModeStaticVal)) {
        issues.push({
          severity: 'warning',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Field '${b.serviceField}' static value contains unescaped reserved chars for parse_mode='${parseModeStaticVal}'. ` +
            `The adapter auto-escapes at execution time, but if the markup was intentional ` +
            `(e.g. *bold*) the auto-escape will neutralize it. Either remove parse_mode or pre-format with explicit escapes.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: inline_keyboard structural validation (static binding only)
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (b.serviceField !== 'reply_markup') continue;
    if (b.source.kind !== 'static') continue;
    let kb: unknown;
    if (typeof b.source.value === 'object' && b.source.value !== null) {
      kb = b.source.value;
    } else if (typeof b.source.value === 'string' && b.source.value.trim()) {
      try {
        kb = JSON.parse(b.source.value);
      } catch {
        issues.push({
          severity: 'error',
          path:     '$.outbound.reply_markup',
          code:     'invalid_binding_source',
          message:  `reply_markup static value is not valid JSON.`,
        });
        continue;
      }
    } else {
      continue;
    }

    // Only validate inline_keyboard shape — reply/remove/forceReply skip
    if (kb && typeof kb === 'object' && 'inline_keyboard' in (kb as Record<string, unknown>)) {
      const result = validateInlineKeyboard(kb);
      if (!result.ok) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.reply_markup',
          code:     'invalid_binding_source',
          message:  `reply_markup ${result.error}`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: Missing required fields warning
  // ──────────────────────────────────────────────────────────────
  if (data?.requiredFields && data.requiredFields.length > 0) {
    const boundFields = new Set(outbound.map((b) => b.serviceField));
    const missing = data.requiredFields.filter((req) => {
      // Identity-provided fields don't need outbound
      if (req === 'message_id' && draft.operation === 'editMessageText') return false;
      // chat_id can come from identity for chat:get
      if (req === 'chat_id' && draft.operation === 'get') return false;
      return !boundFields.has(req);
    });
    for (const req of missing) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `Required field '${req}' is not bound. Bot API will reject the request. ` +
          `Add an outbound binding for '${req}' (or rely on identity for editMessageText/chat:get).`,
      });
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const telegramUIAdapter: HandshakeUIAdapter = {
  service:     'telegram',
  displayName: 'Telegram',

  actionProfile(resource, operation) {
    const tpl = TELEGRAM_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'telegram', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(TELEGRAM_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...TELEGRAM_RESOURCES];
  },

  // No locators — chat_id is runtime input via outbound binding
  FieldDescriptor:  TelegramFieldDescriptor,
  NativeTypeConfig: TelegramNativeTypeConfig,
  validateBody:     validateTelegramBody,
};

registerUIAdapter(telegramUIAdapter);
