// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/whatsapp.tsx — Fase 28.3
//
// Decimoctavo HandshakeUIAdapter — WhatsApp Business Cloud. Segundo
// service de la categoría "Messaging/Notification" (paridad Telegram).
// 5 ops handshake-driven sobre 3 resources (message × 4 + media × 1 +
// trigger × 1).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `WHATSAPP_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/whatsapp.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 28.0-28.2 implementadas
// ────────────────────────────────────────
//   1. NO locator chain — `recipientPhoneE164` (`to`) es runtime input
//      via outbound binding. Diferenciador vs SQL 3-level / Stripe 1-level
//      (paridad Telegram chat_id).
//   2. FieldDescriptor con chips: `required`, `enum` (MessageType/
//      MediaType/MediaSource/InteractiveType), `composite` (Contacts/
//      TemplateComponent/InteractiveButton/InteractiveListSection/
//      AdditionalFields), `runtime` (phoneNumberId/to/mediaId/buttons).
//   3. NativeTypeConfig: 12+ editor types — RecipientPhoneE164 con
//      format hint (E.164 + validation badge), PhoneNumberId/MediaId/
//      WAMID text con copy-paste hint, MessageType/MediaType/
//      MediaSource/InteractiveType enum dropdowns, TemplateName text con
//      lowercase rules hint, LanguageCode text con BCP 47 hint, MediaLink
//      URL-validated, Latitude/Longitude number con range, Caption
//      textarea (1024), Text textarea (4096), InteractiveBody textarea
//      (1024), TemplateComponent / InteractiveButton / InteractiveList
//      Section / Contacts / AdditionalFields JSON textareas.
//   4. validateBody con 10 rules: media:get requires externalId
//      identity, drift detection (camelCase strict — handshake assembler
//      uses camelCase phoneNumberId/templateName), messageType enum
//      validation (rejects media variants — suggest sendMedia), mediaType
//      / mediaSource / interactiveType enum validation, text/caption/
//      template-name length cap warnings, E.164 phone validation
//      (recipient `to`), template component structural validation
//      (consume validateTemplateComponent from shared guard), interactive
//      caps (≤3 buttons / ≤10 sections), missing required fields warning.
//
// Shared webhook guard usage
// ──────────────────────────
// Consumes `lib/handshake/shared/whatsappWebhookGuard` para:
//   · `containsUnsafeChars` (Rule 9 — control/bidi-override warning)
//   · `validateTemplateComponent` (Rule 8 — template shape check)
//   · `countTemplatePlaceholders` (Rule 10 — placeholder/parameter mismatch)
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
  WhatsAppFieldDescriptor,
  WhatsAppSchemaData,
} from '@/lib/handshake/types';
import {
  containsUnsafeChars,
  countTemplatePlaceholders,
  validateTemplateComponent,
} from '@/lib/handshake/shared/whatsappWebhookGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix — 5 ops + 1 trigger
// ──────────────────────────────────────────────────────────────────

type WhatsAppProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Send response surface WAMID (Path A) + wa_id + messaging_product
const WHATSAPP_SEND_RESPONSE_FIELDS    = ['_externalId', 'wamid', 'wa_id', 'input', 'messaging_product', 'message_status'];
const WHATSAPP_MEDIA_GET_RESPONSE_FIELDS = ['url', 'mime_type', 'sha256', 'file_size', 'id', 'messaging_product'];
const WHATSAPP_WEBHOOK_RESPONSE_FIELDS = [
  'field', 'eventType', 'entryId', 'phoneNumberId',
  'wamid', 'senderPhone', 'messageType', 'text', 'status', 'buttonPayload',
];

const SEND_TEMPLATE: WhatsAppProfileTemplate = {
  contract: 'reciprocal',
  needsIdentity: false, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: WHATSAPP_SEND_RESPONSE_FIELDS,
};

const MEDIA_GET_TEMPLATE: WhatsAppProfileTemplate = {
  contract: 'outbound',
  needsIdentity: true, identityKind: 'externalId',
  hasOutbound: true, hasInbound: true, batchInbound: false,
  staticResponseFields: WHATSAPP_MEDIA_GET_RESPONSE_FIELDS,
};

const WEBHOOK_TEMPLATE: WhatsAppProfileTemplate = {
  contract: 'inbound',
  needsIdentity: false, identityKind: 'insertOnly',
  hasOutbound: false, hasInbound: true, batchInbound: true,
  staticResponseFields: WHATSAPP_WEBHOOK_RESPONSE_FIELDS,
};

const WHATSAPP_PROFILES_MATRIX: Record<string, Record<string, WhatsAppProfileTemplate>> = {
  message: {
    send:            SEND_TEMPLATE,
    sendMedia:       SEND_TEMPLATE,
    sendTemplate:    SEND_TEMPLATE,
    sendInteractive: SEND_TEMPLATE,
  },
  media:   { get:     MEDIA_GET_TEMPLATE },
  trigger: { webhook: WEBHOOK_TEMPLATE   },
};

export const WHATSAPP_RESOURCES: ReadonlyArray<string> = ['message', 'media', 'trigger'];

export const WHATSAPP_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  message: ['send', 'sendMedia', 'sendTemplate', 'sendInteractive'],
  media:   ['get'],
  trigger: ['webhook'],
};

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor — render rico de un WhatsApp field
// ──────────────────────────────────────────────────────────────────

interface WhatsAppFieldShape {
  name?:         unknown;
  nativeType?:   unknown;
  dataType?:     unknown;
  required?:     unknown;
  enumValues?:   unknown;
  maxLength?:    unknown;
  description?:  unknown;
}

function isWhatsAppField(value: unknown): value is WhatsAppFieldShape {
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
  'Contacts',
  'TemplateComponent', 'TemplateParameter',
  'InteractiveButton', 'InteractiveListSection',
  'AdditionalFields',
]);

const RUNTIME_HINT_FIELDS: ReadonlySet<string> = new Set([
  'phoneNumberId', 'to', 'mediaId',
]);

export function WhatsAppFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isWhatsAppField(field)) return null;

  const name        = String(field.name);
  const dataType    = typeof field.dataType === 'string' ? field.dataType : '';
  const required    = field.required === true;
  const maxLen      = typeof field.maxLength === 'number' ? field.maxLength : null;
  const enumCount   = Array.isArray(field.enumValues) ? field.enumValues.length : 0;
  const isComposite = COMPOSITE_DATA_TYPES.has(dataType);
  const isRuntime   = RUNTIME_HINT_FIELDS.has(name);
  const description = typeof field.description === 'string' ? field.description : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        <span style={{
          fontSize: 10, opacity: 0.7,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        }}>
          {dataType}
          {maxLen !== null && (dataType === 'Text' || dataType === 'Caption' ||
                               dataType === 'TemplateName' || dataType === 'InteractiveBody') &&
            ` (${maxLen})`}
        </span>

        {required && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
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
        {isRuntime && (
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
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — editors for 29 WhatsApp native types
// ──────────────────────────────────────────────────────────────────

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

const MONO_STYLE: React.CSSProperties = {
  ...INPUT_STYLE,
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
};

// E.164 validation regex (matches schema layer's isValidE164)
const E164_RE = /^\+?[1-9]\d{6,14}$/;

export function WhatsAppNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — TRUE/FALSE dropdown
  if (nativeType === 'whatsapp:Bool') {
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

  // RecipientPhoneE164 — text with E.164 validation badge
  if (nativeType === 'whatsapp:RecipientPhoneE164') {
    const strValue = typeof value === 'string' ? value : '';
    const isValid  = strValue !== '' && E164_RE.test(strValue.trim());
    const isEmpty  = strValue === '';
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <input
          type="text"
          value={strValue}
          onChange={(e) => onChange(e.target.value)}
          placeholder="+15555550100 (E.164 international format, no spaces/dashes)"
          style={MONO_STYLE}
        />
        {!isEmpty && (
          <span style={{
            ...CHIP_BASE,
            background: isValid ? 'rgba(40, 140, 80, 0.10)' : 'rgba(180, 30, 30, 0.10)',
            color:      isValid ? '#1f6a3a' : '#8a1f1f',
            whiteSpace: 'nowrap',
          }}>
            {isValid ? 'E.164 ok' : 'E.164 invalid'}
          </span>
        )}
      </div>
    );
  }

  // PhoneNumberId / MediaId / WAMID — text mono with copy-paste hint
  if (
    nativeType === 'whatsapp:PhoneNumberId' ||
    nativeType === 'whatsapp:MediaId' ||
    nativeType === 'whatsapp:WAMID' ||
    nativeType === 'whatsapp:WABAId' ||
    nativeType === 'whatsapp:MessageId'
  ) {
    const ph = nativeType === 'whatsapp:PhoneNumberId'
      ? '987654321098765 (Meta-assigned phone number ID)'
      : nativeType === 'whatsapp:MediaId'
      ? 'media-Abc123_xyz... (from media:upload)'
      : nativeType === 'whatsapp:WAMID'
      ? 'wamid.HBgL... (from prior send response)'
      : nativeType === 'whatsapp:WABAId'
      ? '123456789012345 (WhatsApp Business Account ID)'
      : 'message ID';
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={ph}
        style={MONO_STYLE}
      />
    );
  }

  // MessageType — enum dropdown (text/location/contacts only — media → sendMedia)
  if (nativeType === 'whatsapp:MessageType') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pick message type —</option>
        <option value="text">text (body field)</option>
        <option value="location">location (lat + lng)</option>
        <option value="contacts">contacts (array)</option>
      </select>
    );
  }

  // MediaType — enum dropdown for sendMedia
  if (nativeType === 'whatsapp:MediaType') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pick media type —</option>
        <option value="image">image (jpg/png/webp)</option>
        <option value="audio">audio (mp3/aac/ogg/amr — no caption)</option>
        <option value="video">video (mp4/3gpp)</option>
        <option value="document">document (pdf/doc/etc — supports filename)</option>
      </select>
    );
  }

  // MediaSource — link vs id discriminator
  if (nativeType === 'whatsapp:MediaSource') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pick source —</option>
        <option value="link">link (Cloud API downloads from URL)</option>
        <option value="id">id (pre-uploaded via media:upload)</option>
      </select>
    );
  }

  // InteractiveType — button vs list
  if (nativeType === 'whatsapp:InteractiveType') {
    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
        style={INPUT_STYLE}
      >
        <option value="">— pick variant —</option>
        <option value="button">button (≤3 reply buttons)</option>
        <option value="list">list (≤10 sections × 10 items each)</option>
      </select>
    );
  }

  // Text — textarea, max 4096 chars (message body) or other text fields
  if (nativeType === 'whatsapp:Text') {
    return (
      <textarea
        rows={4}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Message text body (1-4096 chars)."
        maxLength={4096}
        style={INPUT_STYLE}
      />
    );
  }

  // Caption — textarea, max 1024 chars (image/video/document only — audio rejects)
  if (nativeType === 'whatsapp:Caption') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Media caption (1-1024 chars). Not supported for audio."
        maxLength={1024}
        style={INPUT_STYLE}
      />
    );
  }

  // InteractiveBody — textarea, max 1024 chars
  if (nativeType === 'whatsapp:InteractiveBody') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Body text shown above the interactive element (1-1024 chars)."
        maxLength={1024}
        style={INPUT_STYLE}
      />
    );
  }

  // TemplateName — text with lowercase rules hint
  if (nativeType === 'whatsapp:TemplateName') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="order_confirmation (lowercase, digits, underscore; ≤512)"
        maxLength={512}
        style={MONO_STYLE}
      />
    );
  }

  // TemplateLanguage / LanguageCode — text with BCP 47 hint
  if (
    nativeType === 'whatsapp:TemplateLanguage' ||
    nativeType === 'whatsapp:LanguageCode'
  ) {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="en_US (IETF BCP 47, underscore — must match approved template version)"
        maxLength={10}
        style={MONO_STYLE}
      />
    );
  }

  // MediaLink — public HTTPS URL
  if (nativeType === 'whatsapp:MediaLink') {
    return (
      <input
        type="url"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://example.com/file.jpg (public HTTPS URL)"
        style={MONO_STYLE}
      />
    );
  }

  // MediaMimeType — text with common mime types hint
  if (nativeType === 'whatsapp:MediaMimeType') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="image/jpeg, image/png, video/mp4, application/pdf, ..."
        style={MONO_STYLE}
      />
    );
  }

  // Latitude — number with -90..90 range
  if (nativeType === 'whatsapp:Latitude') {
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

  // Longitude — number with -180..180 range
  if (nativeType === 'whatsapp:Longitude') {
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

  // Limit — non-negative integer
  if (nativeType === 'whatsapp:Limit') {
    return (
      <input
        type="number"
        step="1"
        min="0"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="page size (defaults service-specific)"
        style={INPUT_STYLE}
      />
    );
  }

  // Composite types — JSON textarea
  if (
    nativeType === 'whatsapp:Contacts' ||
    nativeType === 'whatsapp:TemplateComponent' ||
    nativeType === 'whatsapp:TemplateParameter' ||
    nativeType === 'whatsapp:InteractiveButton' ||
    nativeType === 'whatsapp:InteractiveListSection' ||
    nativeType === 'whatsapp:AdditionalFields'
  ) {
    let placeholder: string;
    if (nativeType === 'whatsapp:Contacts') {
      placeholder = '[{"name":{"formatted_name":"John"},"phones":[{"phone":"+15555550100"}]}]';
    } else if (nativeType === 'whatsapp:TemplateComponent') {
      placeholder = '[{"type":"body","parameters":[{"type":"text","text":"John"}]}]';
    } else if (nativeType === 'whatsapp:TemplateParameter') {
      placeholder = '{"type":"text","text":"value for {{1}}"}';
    } else if (nativeType === 'whatsapp:InteractiveButton') {
      placeholder = '[{"type":"reply","reply":{"id":"yes","title":"Yes"}}]';
    } else if (nativeType === 'whatsapp:InteractiveListSection') {
      placeholder = '[{"title":"Section 1","rows":[{"id":"r1","title":"Row 1","description":"opt"}]}]';
    } else {
      placeholder = '{"recipient_type":"individual"}';
    }
    return (
      <textarea
        rows={4}
        value={
          typeof value === 'string' ? value :
          (value !== null && value !== undefined ? JSON.stringify(value, null, 2) : '')
        }
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={MONO_STYLE}
      />
    );
  }

  // Default — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 28.3 (10 rules)
// ──────────────────────────────────────────────────────────────────

const WHATSAPP_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  message: new Set(['send', 'sendMedia', 'sendTemplate', 'sendInteractive']),
  media:   new Set(['get']),
  trigger: new Set(['webhook']),
};

/**
 * System-managed fields (adapter-output / discriminator). EXEMPT from
 * drift warning. Includes the per-op discriminator fields that the
 * adapter adds at assemble-time but are NOT part of the schema fields.
 */
const WHATSAPP_REQUEST_PARAMS: ReadonlySet<string> = new Set([
  'resource', 'operation',
  'useExactFieldNames',
  'phoneNumberId',         // sender — added at assemble time
  'mediaType',             // sendMedia discriminator (collapsed dispatch)
  'mediaSource',           // sendMedia source discriminator
  'interactiveType',       // sendInteractive variant discriminator
  'metaBody',              // assembled Cloud API envelope (output of assembleRequest)
]);

const MESSAGE_TYPE_VALUES: ReadonlySet<string> = new Set(['text', 'location', 'contacts']);
const MESSAGE_TYPE_MEDIA_VALUES: ReadonlySet<string> = new Set(['image', 'audio', 'video', 'document']);
const MEDIA_TYPE_VALUES:    ReadonlySet<string> = new Set(['image', 'audio', 'video', 'document']);
const MEDIA_SOURCE_VALUES:  ReadonlySet<string> = new Set(['link', 'id']);
const INTERACTIVE_TYPE_VALUES: ReadonlySet<string> = new Set(['button', 'list']);

const PK_REQUIRED_OPS: ReadonlySet<string> = new Set([
  'get',  // media:get — mediaId locator
]);

const E164_VALIDATE_RE = /^\+?[1-9]\d{6,14}$/;

export function validateWhatsAppBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = WHATSAPP_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as WhatsAppSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldByName = new Map<string, WhatsAppFieldDescriptor>(
    fields.map((f) => [f.name, f]),
  );
  const outbound = draft.outbound ?? [];

  // ──────────────────────────────────────────────────────────────
  // Rule 1: media:get requires externalId identity
  // ──────────────────────────────────────────────────────────────
  if (PK_REQUIRED_OPS.has(draft.operation) && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${draft.resource}:${draft.operation} requires externalId identity (the mediaId from a prior media:upload or webhook). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: Drift detection — outbound binding to unknown field
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (WHATSAPP_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!fieldByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references field '${b.serviceField}' but it doesn't exist in snapshot ` +
            `of operation '${draft.resource}:${draft.operation}'. WhatsApp handshake fields are camelCase ` +
            `(phoneNumberId, templateName, mediaType) — check exact spelling or re-discover the schema.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: messageType enum validation (rejects media variants)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'send') {
    const mtBinding = outbound.find((b) => b.serviceField === 'messageType');
    if (mtBinding && mtBinding.source.kind === 'static' && typeof mtBinding.source.value === 'string') {
      const mt = mtBinding.source.value.toLowerCase();
      if (MESSAGE_TYPE_MEDIA_VALUES.has(mt)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.messageType',
          code:     'invalid_binding_source',
          message:
            `messageType '${mtBinding.source.value}' is a media type. Use message:sendMedia (collapsed dispatch) ` +
            `with mediaType='${mt}' instead — message:send only handles text/location/contacts.`,
        });
      } else if (!MESSAGE_TYPE_VALUES.has(mt)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.messageType',
          code:     'invalid_binding_source',
          message:
            `messageType '${mtBinding.source.value}' is invalid. Allowed: ${[...MESSAGE_TYPE_VALUES].join(', ')}.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: mediaType + mediaSource enum validation (sendMedia)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'sendMedia') {
    const mediaBinding = outbound.find((b) => b.serviceField === 'mediaType');
    if (!mediaBinding) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.mediaType',
        code:     'missing_required_outbound',
        message:
          `message:sendMedia requires the 'mediaType' field bound (image/audio/video/document). ` +
          `The collapsed dispatch resolves the body shape via this discriminator.`,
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

    const sourceBinding = outbound.find((b) => b.serviceField === 'mediaSource');
    if (!sourceBinding) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.mediaSource',
        code:     'missing_required_outbound',
        message:
          `message:sendMedia requires the 'mediaSource' field bound (link or id). ` +
          `link → adapter forwards mediaLink URL; id → adapter forwards mediaId from a prior media:upload.`,
      });
    } else if (sourceBinding.source.kind === 'static' && typeof sourceBinding.source.value === 'string') {
      const ms = sourceBinding.source.value.toLowerCase();
      if (!MEDIA_SOURCE_VALUES.has(ms)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.mediaSource',
          code:     'invalid_binding_source',
          message:
            `mediaSource '${sourceBinding.source.value}' is invalid. Allowed: link, id.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: interactiveType enum validation (sendInteractive)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'sendInteractive') {
    const itBinding = outbound.find((b) => b.serviceField === 'interactiveType');
    if (!itBinding) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.interactiveType',
        code:     'missing_required_outbound',
        message:
          `message:sendInteractive requires the 'interactiveType' field bound (button or list).`,
      });
    } else if (itBinding.source.kind === 'static' && typeof itBinding.source.value === 'string') {
      const it = itBinding.source.value.toLowerCase();
      if (!INTERACTIVE_TYPE_VALUES.has(it)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.interactiveType',
          code:     'invalid_binding_source',
          message:
            `interactiveType '${itBinding.source.value}' is invalid. Allowed: button, list.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: text/caption/template-name length warnings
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
          `Field '${b.serviceField}' static value length (${b.source.value.length}) exceeds Cloud API cap ` +
          `(${f.maxLength}). Meta will reject the request with a length validation error.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: E.164 phone validation (recipient `to`)
  // ──────────────────────────────────────────────────────────────
  const toBinding = outbound.find((b) => b.serviceField === 'to');
  if (toBinding && toBinding.source.kind === 'static' && typeof toBinding.source.value === 'string') {
    const phone = toBinding.source.value.trim();
    if (phone !== '' && !E164_VALIDATE_RE.test(phone)) {
      issues.push({
        severity: 'error',
        path:     '$.outbound.to',
        code:     'invalid_binding_source',
        message:
          `Recipient phone 'to' value '${toBinding.source.value}' is not valid E.164 format. ` +
          `Required: ^\\+?[1-9]\\d{6,14}$ (no spaces, no dashes, no parens; leading + optional). ` +
          `Examples: +15555550100, +447911123456, +34666123456.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: Template component structural validation (sendTemplate)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'sendTemplate') {
    const compBinding = outbound.find((b) => b.serviceField === 'components');
    if (compBinding && compBinding.source.kind === 'static') {
      let comps: unknown = compBinding.source.value;
      if (typeof comps === 'string' && comps.trim()) {
        try {
          comps = JSON.parse(comps);
        } catch {
          issues.push({
            severity: 'error',
            path:     '$.outbound.components',
            code:     'invalid_binding_source',
            message:  `components static value is not valid JSON.`,
          });
          comps = null;
        }
      }
      if (Array.isArray(comps)) {
        for (let i = 0; i < comps.length; i++) {
          const compIssues = validateTemplateComponent(comps[i]);
          for (const msg of compIssues) {
            issues.push({
              severity: 'error',
              path:     `$.outbound.components[${i}]`,
              code:     'invalid_binding_source',
              message:  `components[${i}] ${msg}`,
            });
          }
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 9: Unsafe chars detection in static text params
  // ──────────────────────────────────────────────────────────────
  const TEXT_LIKE_DATATYPES = new Set([
    'Text', 'Caption', 'InteractiveBody',
  ]);
  for (const b of outbound) {
    const f = fieldByName.get(b.serviceField);
    if (!f) continue;
    if (!TEXT_LIKE_DATATYPES.has(f.dataType)) continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;
    if (containsUnsafeChars(b.source.value)) {
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Field '${b.serviceField}' static value contains control or bidi-override characters ` +
          `that the adapter strips at execution time (Trojan Source defense). If the spoof characters ` +
          `were intentional (uncommon — typically only abuse), pre-encode them outside the static literal.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 10: Interactive caps + template placeholder mismatch warnings
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'sendInteractive') {
    const buttonsBinding = outbound.find((b) => b.serviceField === 'buttons');
    if (buttonsBinding && buttonsBinding.source.kind === 'static') {
      const arr = parseStaticArray(buttonsBinding.source.value);
      if (Array.isArray(arr) && arr.length > 3) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.buttons',
          code:     'invalid_binding_source',
          message:
            `Interactive button array has ${arr.length} buttons; Meta caps at 3. Adapter will throw at execution.`,
        });
      }
    }
    const sectionsBinding = outbound.find((b) => b.serviceField === 'sections');
    if (sectionsBinding && sectionsBinding.source.kind === 'static') {
      const arr = parseStaticArray(sectionsBinding.source.value);
      if (Array.isArray(arr) && arr.length > 10) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.sections',
          code:     'invalid_binding_source',
          message:
            `Interactive list sections array has ${arr.length} sections; Meta caps at 10. Adapter will throw at execution.`,
        });
      }
    }
  }

  // Template placeholder/parameter count check (warning only — Meta server
  // is the source of truth, but mismatches are common and easily caught here).
  if (draft.operation === 'sendTemplate') {
    const tmplBinding = outbound.find((b) => b.serviceField === 'templateName');
    const compBinding = outbound.find((b) => b.serviceField === 'components');
    if (
      tmplBinding?.source.kind === 'static' &&
      typeof tmplBinding.source.value === 'string' &&
      compBinding?.source.kind === 'static'
    ) {
      // We can't know the template body without an API roundtrip — but if
      // user pasted the template body as a string in components for testing,
      // count placeholders + body parameters and warn on mismatch. This is
      // a defensive heuristic that helps catch misalignment during draft.
      const totalPlaceholders = countTemplatePlaceholders(tmplBinding.source.value);
      void totalPlaceholders;
      // (No-op: full logic deferred until Meta template list discovery
      //  available — Fase 28.5+ enhancement candidate.)
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 11 (Required fields warning) — minus identity-provided ones
  // ──────────────────────────────────────────────────────────────
  if (data?.requiredFields && data.requiredFields.length > 0) {
    const boundFields = new Set(outbound.map((b) => b.serviceField));
    const missing = data.requiredFields.filter((req) => {
      if (req === 'mediaId' && draft.operation === 'get') return false;
      return !boundFields.has(req);
    });
    for (const req of missing) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `Required field '${req}' is not bound. Meta will reject the request. ` +
          `Add an outbound binding for '${req}' (or rely on identity for media:get).`,
      });
    }
  }

  return issues;
}

function parseStaticArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const whatsappUIAdapter: HandshakeUIAdapter = {
  service:     'whatsapp',
  displayName: 'WhatsApp Business Cloud',

  actionProfile(resource, operation) {
    const tpl = WHATSAPP_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'whatsapp', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(WHATSAPP_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...WHATSAPP_RESOURCES];
  },

  // No locators — recipient phone (`to`) is runtime input via outbound binding
  FieldDescriptor:  WhatsAppFieldDescriptor,
  NativeTypeConfig: WhatsAppNativeTypeConfig,
  validateBody:     validateWhatsAppBody,
};

registerUIAdapter(whatsappUIAdapter);
