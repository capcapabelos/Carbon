// ═══════════════════════════════════════════════════════════════════
// lib/services/whatsapp/schema.ts — Fase 28.1
//
// Schema introspection layer para WhatsApp Business Cloud API
// (Meta Graph API v18.0+ — REST + System User Bearer token o Embedded
// Signup OAuth-refreshable token). Capabilities expuestas:
//
//   · listOperations()
//       Catálogo estático de las 5 ops handshake-driven (send,
//       sendMedia collapsed, sendTemplate, sendInteractive, media:get) +
//       1 trigger (webhook). Sin HTTP — Cloud API methods son catálogo
//       cerrado por API version (vs SQL INFORMATION_SCHEMA dinámico).
//
//   · getOperationSchema(opName)
//       Devuelve params tipados con WhatsApp native types resueltos +
//       required fields + identity capture mechanism (WAMID = WhatsApp
//       message id, "wamid.HBg..." opaque base64).
//
//   · getUpdateSchema()
//       Schema del payload Update inbound — 10 update sub-types
//       (consumido por trigger:webhook handshake adapter Fase 28.2 para
//       flatten al OT). 'messages' field tiene SUB-discrimination via
//       `value.messages[]` (incoming) vs `value.statuses[]` (delivery
//       status: sent/delivered/read/failed/deleted).
//
//   · getWABA(creds)
//       PREFLIGHT real — HTTP `GET /{businessAccountId}?fields=name,id,
//       timezone_id,message_template_namespace`. Devuelve
//       WhatsAppBusinessAccount info + spoof detection
//       (`response.id === credential.businessAccountId` mismatch →
//       throw WhatsAppBusinessAccountMismatchError — paridad cross-fase
//       21.1 Stripe livemode + 22.1 Supabase host + 23.1 Telegram bot.id).
//
//   · isValidE164(phone) / isValidTemplateName(name) / isValidWABAId(id)
//     / isValidPhoneNumberId(id)
//       Format validation helpers — E.164 phone numbers (Meta strict),
//       template name lowercase rules, numeric WABA IDs ≤20 digits.
//
// Schema = Catálogo estático
// ────────────────────────────────────────────────────────────────────
// Cloud API methods son schema FIXED por API version — no per-tenant
// discovery (vs Salesforce sObjects, Airtable bases). Catálogo se
// mantiene aquí inline desde Meta docs (https://developers.facebook.com/
// docs/whatsapp/cloud-api). Categoría arquitectónica "Messaging/
// Notification" — segundo service del paradigm (paridad Telegram Fase 23).
//
// Diferenciadores vs Telegram (Fase 23 closest peer)
// ────────────────────────────────────────────────────────────────────
//   · Webhook signature crítico (X-Hub-Signature-256 HMAC-SHA256 con
//     app_secret) — Fase 28.2 shared module. Telegram NO tiene signature.
//   · Template-first messaging (Meta 24h customer service window —
//     fuera de eso solo template-pre-aprobados). Telegram permite text
//     libre siempre.
//   · Tier-based rate limiting (1k/10k/100k/unlimited per 24h por
//     quality rating). Telegram ~30 msgs/sec global.
//   · Auth dual: System User token (long-lived, sin refresh) ó Embedded
//     Signup token (60-day refresh-capable via Meta App). Telegram bot
//     token es no-OAuth (rotation manual via BotFather).
//   · Identity capture WAMID (`messages[0].id` = "wamid.HBg..."). Telegram
//     `result.message_id` Long.
//   · Phone-as-recipient runtime input vs Telegram chat_id — paridad
//     conceptual NO locator chain UI (recipient es ephemeral per-message).
//
// Native types (WhatsApp type system)
// ────────────────────────────────────────────────────────────────────
// 29 tipos:
//   System (3):       Method, WABAId, Limit
//   Identifier (5):   PhoneNumberId, RecipientPhoneE164, MessageId, WAMID, MediaId
//   Content (5):      Text, Caption, MessageType, Bool, LanguageCode
//   Location (2):     Latitude, Longitude
//   Media (4):        MediaType, MediaSource, MediaLink, MediaMimeType
//   Template (4):     TemplateName, TemplateLanguage, TemplateComponent, TemplateParameter
//   Interactive (4):  InteractiveType, InteractiveButton, InteractiveListSection, InteractiveBody
//   Composite (2):    Contacts, AdditionalFields
//
// Auth (paridad executor + tester)
// ────────────────────────────────────────────────────────────────────
//   · `creds.accessToken` — System User Bearer token o Embedded Signup
//     OAuth token (refreshable via Fase 27 middleware en future, blocked
//     hasta que `whatsapp` se añada a SERVICE_TO_PROVIDER).
//   · `creds.businessAccountId` — WABA ID (numeric string, ≤20 chars).
//     Subject del spoof-detection en getWABA.
//   · `creds.phoneNumberId` — Default sender phone number ID (override
//     possible per-message via params).
//   · `creds.appSecret` — Required for trigger:webhook signature
//     verification (HMAC-SHA256 of raw body). Fase 28.2 shared guard.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const WA = 'whatsapp:';
export const WHATSAPP_API_BASE    = 'https://graph.facebook.com';
export const WHATSAPP_API_VERSION = 'v18.0';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export type WhatsAppOperationName =
  | 'message:send'
  | 'message:sendMedia'
  | 'message:sendTemplate'
  | 'message:sendInteractive'
  | 'media:get'
  | 'trigger:webhook';

export type WhatsAppNativeType =
  // System (3)
  | 'Method' | 'WABAId' | 'Limit'
  // Identifier (5)
  | 'PhoneNumberId' | 'RecipientPhoneE164' | 'MessageId' | 'WAMID' | 'MediaId'
  // Content (5)
  | 'Text' | 'Caption' | 'MessageType' | 'Bool' | 'LanguageCode'
  // Location (2)
  | 'Latitude' | 'Longitude'
  // Media (4)
  | 'MediaType' | 'MediaSource' | 'MediaLink' | 'MediaMimeType'
  // Template (4)
  | 'TemplateName' | 'TemplateLanguage' | 'TemplateComponent' | 'TemplateParameter'
  // Interactive (4)
  | 'InteractiveType' | 'InteractiveButton' | 'InteractiveListSection' | 'InteractiveBody'
  // Composite (2)
  | 'Contacts' | 'AdditionalFields';

/**
 * Polymorphic discriminator for `message:send` envelope. Cloud API
 * accepts multiple `type` values that change the body shape:
 *   · text     → body.text = {body, preview_url}
 *   · location → body.location = {longitude, latitude, name?, address?}
 *   · contacts → body.contacts = ContactObject[]
 *   · image|video|audio|document → handled via `message:sendMedia` (NOT
 *     this op — Fase 28.0 collapsed dispatch). Adapter rejects when
 *     this op is invoked with a media type to avoid implicit routing.
 */
export type WhatsAppMessageType = 'text' | 'location' | 'contacts';

/**
 * Media types covered by `message:sendMedia` (collapsed dispatch via
 * mediaType discriminator). Cada media type usa el mismo endpoint
 * `/{phoneNumberId}/messages` pero distinct body shape (`body.image` vs
 * `body.video` etc.).
 */
export type WhatsAppMediaType = 'image' | 'audio' | 'video' | 'document';

/**
 * Media source discriminator — Meta acepta link (URL) o id (pre-uploaded
 * via /{phoneNumberId}/media). Mutually exclusive en body.
 */
export type WhatsAppMediaSourceMode = 'link' | 'id';

/**
 * Interactive message variants. Cloud API `type='interactive'` envelope
 * con sub-discriminator en `interactive.type`.
 */
export type WhatsAppInteractiveType = 'button' | 'list';

/**
 * Update sub-types per Meta docs (10 fields + 6 status sub-types within
 * messages.statuses[]).
 *   https://developers.facebook.com/docs/graph-api/webhooks/reference/whatsapp-business-account
 */
export type WhatsAppUpdateField =
  | 'messages'
  | 'message_template_status_update'
  | 'message_template_quality_update'
  | 'template_category_update'
  | 'phone_number_quality_update'
  | 'phone_number_name_update'
  | 'account_review_update'
  | 'account_update'
  | 'business_capability_update'
  | 'security'
  | 'unknown';

/**
 * Sub-discrimination dentro de `field='messages'`:
 *   · 'incoming' — value.messages[] (customer-initiated message)
 *   · 'status'   — value.statuses[] (delivery status update)
 *   · 'unknown'  — neither (defensive)
 */
export type WhatsAppMessageEventType = 'incoming' | 'status' | 'unknown';

export type WhatsAppDeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed' | 'deleted';

export interface WhatsAppFieldDescriptor {
  /** Field key as exposed in API request body (snake_case from Cloud API). */
  name:           string;
  /** WhatsApp native type (resolves to canonical via adapter). */
  nativeType:     WhatsAppNativeType;
  /** True if required for the operation. */
  required:       boolean;
  /** Allowed values for Enum-like types (MessageType, MediaType, etc). */
  enumValues?:    ReadonlyArray<string>;
  /** Max length when applicable (text body 4096, caption 1024, template name 512). */
  maxLength?:     number;
  /** User-facing description (shown in UI). */
  description:    string;
}

export interface WhatsAppOperationSchema {
  /** Op name (resource:operation). */
  name:                WhatsAppOperationName;
  /** Cloud API endpoint path template. `{phoneNumberId}` substituted at request time. */
  endpointPath:        string;
  /** HTTP method. */
  httpMethod:          'POST' | 'GET' | 'DELETE';
  /** Resource (message/media/trigger). */
  resource:            string;
  /** Operation (send/sendMedia/sendTemplate/sendInteractive/get/webhook). */
  operation:           string;
  /** Recommended contract (paridad backend ACTION_PROFILES Fase 28.2). */
  contract:            'reciprocal' | 'outbound' | 'inbound';
  /** Identity capture mechanism. Cloud API returns messages[0].id (WAMID). */
  identityCapture:     'response.messages[0].id' | 'composite.update' | 'none';
  /** Whether the response carries data the adapter parses for OT enrichment. */
  hasInbound:          boolean;
  /** Whether the request takes outbound bindings. */
  hasOutbound:         boolean;
  /** Field descriptors ordered by typical UI display priority. */
  fields:              ReadonlyArray<WhatsAppFieldDescriptor>;
  /** For collapsed sendMedia — map mediaType → body field name (image|audio|video|document). */
  mediaTypeBodyKey?:   Readonly<Record<WhatsAppMediaType, string>>;
}

export interface WhatsAppBusinessAccount {
  /** WABA ID (numeric string, ≤20 chars). Subject of spoof-detection. */
  id:                              string;
  /** Display name of the business. */
  name:                            string;
  /** Timezone (IANA-ish enum encoded as int by Meta — string here for portability). */
  timezone_id?:                    string;
  /** Template namespace (UUID-shape) — used by Meta for cross-account template references. */
  message_template_namespace?:     string;
}

// ────────────────────────────────────────────────────────────────────
// Errors
// ────────────────────────────────────────────────────────────────────

export class WhatsAppBusinessAccountMismatchError extends Error {
  constructor(
    public readonly credsBusinessAccountId:    string,
    public readonly responseBusinessAccountId: string,
  ) {
    super(
      `WhatsApp Business Account ID mismatch: credential=${credsBusinessAccountId} ` +
      `vs getWABA response=${responseBusinessAccountId} ` +
      `(possible cross-tenant response intercept or credential tampering)`,
    );
    this.name = 'WhatsAppBusinessAccountMismatchError';
  }
}

export class WhatsAppApiError extends Error {
  constructor(
    public readonly status:    number,
    public readonly message:   string,
    public readonly errorCode?: number | string,
    public readonly errorType?: string,
    public readonly fbtraceId?: string,
  ) {
    super(`WhatsApp API ${status}: ${message}`);
    this.name = 'WhatsAppApiError';
  }
}

// ────────────────────────────────────────────────────────────────────
// Format validation helpers
// ────────────────────────────────────────────────────────────────────

/**
 * E.164 international phone format: `+?<country code 1-3 digits>
 * <subscriber number>` total length 7-15 digits including country code.
 * Meta Cloud API requires E.164 sin formatting characters (no spaces,
 * no dashes, no parens). Leading `+` opcional pero recomendado.
 *
 * Rejects:
 *   · Empty / whitespace-only
 *   · Contains non-digit/non-`+` chars
 *   · Starts with 0 (E.164 country codes never start con 0)
 *   · Total length < 7 or > 15 digits
 */
const E164_RE = /^\+?[1-9]\d{6,14}$/;

export function isValidE164(phone: unknown): phone is string {
  if (typeof phone !== 'string') return false;
  return E164_RE.test(phone.trim());
}

/**
 * Meta template name rules — lowercase letters + digits + underscore,
 * 1-512 chars. No hyphens, no spaces, no uppercase.
 *   https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
 */
const TEMPLATE_NAME_RE = /^[a-z0-9_]{1,512}$/;

export function isValidTemplateName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  return TEMPLATE_NAME_RE.test(name.trim());
}

/**
 * Meta language code — IETF BCP 47 (en_US, es_MX, pt_BR, etc.) or 2-3
 * letter only. Defensive accept lowercase/uppercase/mixed; format
 * validated as `<lang>(_<region>)?` ASCII letters/digits, ≤10 chars.
 */
const LANGUAGE_CODE_RE = /^[a-zA-Z]{2,3}(_[a-zA-Z0-9]{2,3})?$/;

export function isValidLanguageCode(code: unknown): code is string {
  if (typeof code !== 'string') return false;
  return LANGUAGE_CODE_RE.test(code.trim());
}

/**
 * Meta WABA ID format — numeric string, ≤20 digits.
 * Empty/leading-zero rejected.
 */
const WABA_ID_RE = /^[1-9]\d{0,19}$/;

export function isValidWABAId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  return WABA_ID_RE.test(id.trim());
}

/**
 * Meta phone_number_id — same numeric shape as WABA_ID (≤20 digits).
 */
export function isValidPhoneNumberId(id: unknown): id is string {
  return isValidWABAId(id);  // identical shape per Meta API
}

/**
 * Meta media_id — alphanumeric base64-shape, typically 25-50 chars.
 * Defensive: 10-256 chars [A-Za-z0-9_-].
 */
const MEDIA_ID_RE = /^[A-Za-z0-9_-]{10,256}$/;

export function isValidMediaId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  return MEDIA_ID_RE.test(id.trim());
}

/**
 * Meta WAMID format — `wamid.<base64url-ish>` opaque message ID.
 *   E.g. `wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=`
 */
const WAMID_RE = /^wamid\.[A-Za-z0-9_=+\-/]{20,}$/;

export function isValidWAMID(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  return WAMID_RE.test(id.trim());
}

// ────────────────────────────────────────────────────────────────────
// Catalog — 5 handshake operations + 1 trigger
// ────────────────────────────────────────────────────────────────────

const MESSAGE_TYPE_VALUES: ReadonlyArray<string> = ['text', 'location', 'contacts'];
const MEDIA_TYPE_VALUES:   ReadonlyArray<string> = ['image', 'audio', 'video', 'document'];
const MEDIA_SOURCE_VALUES: ReadonlyArray<string> = ['link', 'id'];
const INTERACTIVE_TYPE_VALUES: ReadonlyArray<string> = ['button', 'list'];

function field(
  name:        string,
  nativeType:  WhatsAppNativeType,
  required:    boolean,
  description: string,
  extra:       Partial<Pick<WhatsAppFieldDescriptor, 'enumValues' | 'maxLength'>> = {},
): WhatsAppFieldDescriptor {
  return { name, nativeType, required, description, ...extra };
}

const SEND_FIELDS: ReadonlyArray<WhatsAppFieldDescriptor> = [
  field('phoneNumberId', 'PhoneNumberId', true,
    'Sender phone number ID (Meta-assigned per WABA). Override of credential default.'),
  field('to', 'RecipientPhoneE164', true,
    'Recipient phone number in E.164 format (e.g. +15555550100). Required for ALL message ops.'),
  field('messageType', 'MessageType', true,
    'Message body shape discriminator. Cloud API routes the envelope per messageType. ' +
    'For media (image/audio/video/document), use message:sendMedia instead.',
    { enumValues: MESSAGE_TYPE_VALUES }),
  // text-specific
  field('textBody', 'Text', false,
    'Message body (1-4096 chars). Required when messageType=text.',
    { maxLength: 4096 }),
  field('previewUrl', 'Bool', false,
    'Whether to render link previews in text messages. Default false.'),
  // location-specific
  field('latitude', 'Latitude', false,
    'Required when messageType=location. Range -90..90.'),
  field('longitude', 'Longitude', false,
    'Required when messageType=location. Range -180..180.'),
  field('locationName', 'Text', false,
    'Optional location name shown to recipient (e.g. "HQ Office").', { maxLength: 1000 }),
  field('locationAddress', 'Text', false,
    'Optional location street address.', { maxLength: 1000 }),
  // contacts-specific
  field('contacts', 'Contacts', false,
    'Required when messageType=contacts. Array of contact objects per Meta spec ' +
    '(name, phones[], emails[], addresses[], birthday, org, urls[]).'),
];

const SEND_MEDIA_FIELDS: ReadonlyArray<WhatsAppFieldDescriptor> = [
  field('phoneNumberId', 'PhoneNumberId', true,
    'Sender phone number ID. Override of credential default.'),
  field('to', 'RecipientPhoneE164', true,
    'Recipient phone number in E.164 format.'),
  field('mediaType', 'MediaType', true,
    'Media type discriminator — dispatches body[image|audio|video|document]={...}. ' +
    'Single op vs 4 separate ops (paridad Telegram Fase 23.0 collapsed sendMedia).',
    { enumValues: MEDIA_TYPE_VALUES }),
  field('mediaSource', 'MediaSource', true,
    'Source mode discriminator — link (Cloud API downloads from URL) or id (pre-uploaded ' +
    'via media:upload, returns Meta media_id). Mutually exclusive shape.',
    { enumValues: MEDIA_SOURCE_VALUES }),
  field('mediaLink', 'MediaLink', false,
    'Public HTTPS URL of media file. Required when mediaSource=link.'),
  field('mediaId', 'MediaId', false,
    'Meta media_id from prior media:upload. Required when mediaSource=id.'),
  field('caption', 'Caption', false,
    'Optional caption for image/video/document (1-1024 chars). Audio does not support caption.',
    { maxLength: 1024 }),
  field('filename', 'Text', false,
    'Optional filename hint shown to recipient (document only). Default per Meta heuristics.'),
];

const SEND_TEMPLATE_FIELDS: ReadonlyArray<WhatsAppFieldDescriptor> = [
  field('phoneNumberId', 'PhoneNumberId', true,
    'Sender phone number ID.'),
  field('to', 'RecipientPhoneE164', true,
    'Recipient phone number in E.164 format.'),
  field('templateName', 'TemplateName', true,
    'Pre-approved template name (lowercase, digits, underscore; ≤512 chars). ' +
    'Templates must be approved by Meta before sending; outside the 24h customer ' +
    'service window, only templates can be sent.',
    { maxLength: 512 }),
  field('languageCode', 'TemplateLanguage', true,
    'Template language code per IETF BCP 47 (en_US, es_MX, pt_BR, etc.). Must ' +
    'match the language version of the approved template.'),
  field('components', 'TemplateComponent', false,
    'Optional array of template components (header/body/buttons). Each component ' +
    'contains parameters that fill the template placeholders ({{1}}, {{2}}, etc.).'),
];

const SEND_INTERACTIVE_FIELDS: ReadonlyArray<WhatsAppFieldDescriptor> = [
  field('phoneNumberId', 'PhoneNumberId', true,
    'Sender phone number ID.'),
  field('to', 'RecipientPhoneE164', true,
    'Recipient phone number in E.164 format.'),
  field('interactiveType', 'InteractiveType', true,
    'Interactive variant — button (up to 3 reply buttons) or list (up to 10 sections × ' +
    '10 items each). Reply button captures recipient.button_reply.id in webhook.',
    { enumValues: INTERACTIVE_TYPE_VALUES }),
  field('body', 'InteractiveBody', true,
    'Body text shown above the interactive element (1-1024 chars).',
    { maxLength: 1024 }),
  field('header', 'Text', false,
    'Optional header (text/image/video/document). Up to 60 chars when text type.',
    { maxLength: 60 }),
  field('footer', 'Text', false,
    'Optional footer text (1-60 chars).',
    { maxLength: 60 }),
  field('buttons', 'InteractiveButton', false,
    'Array of reply buttons (max 3). Required when interactiveType=button.'),
  field('sections', 'InteractiveListSection', false,
    'Array of list sections (max 10), each with up to 10 rows. Required when interactiveType=list.'),
  field('listButtonText', 'Text', false,
    'CTA text on the "open list" button. Required when interactiveType=list.',
    { maxLength: 20 }),
];

const MEDIA_GET_FIELDS: ReadonlyArray<WhatsAppFieldDescriptor> = [
  field('mediaId', 'MediaId', true,
    'Meta media_id (alphanumeric base64-shape). Returns: url, mime_type, sha256, ' +
    'file_size, id, messaging_product. The url is short-lived and Bearer-protected.'),
];

const WEBHOOK_FIELDS: ReadonlyArray<WhatsAppFieldDescriptor> = [
  // trigger:webhook is INBOUND — fields surfaced from Update payload
  // (after discriminating field='messages' incoming vs status, etc.)
  field('field', 'Text', true,
    'Top-level update field (messages / message_template_status_update / etc.).'),
  field('entryId', 'WABAId', true,
    'WhatsApp Business Account ID echoed by Meta (entries[].id).'),
  field('eventType', 'Text', false,
    'Sub-discriminator for messages field — incoming or status.'),
  field('phoneNumberId', 'PhoneNumberId', false,
    'Phone number ID receiving the message (messages.metadata.phone_number_id).'),
  field('wamid', 'WAMID', false,
    'WhatsApp message ID (messages[0].id or statuses[0].id).'),
  field('senderPhone', 'RecipientPhoneE164', false,
    'Sender phone number for incoming messages (messages[0].from).'),
  field('messageType', 'Text', false,
    'Incoming message type echo (text/image/audio/video/document/location/contacts/' +
    'button/interactive/etc.) — separate from outbound messageType discriminator.'),
  field('text', 'Text', false,
    'Incoming text body (messages[0].text.body).'),
  field('status', 'Text', false,
    'Delivery status for status events (sent/delivered/read/failed/deleted).'),
  field('buttonPayload', 'Text', false,
    'Button reply payload (messages[0].button.payload or interactive.button_reply.id).'),
];

const OPERATION_CATALOG: Readonly<Record<WhatsAppOperationName, WhatsAppOperationSchema>> = {
  'message:send': {
    name:            'message:send',
    endpointPath:    '/{phoneNumberId}/messages',
    httpMethod:      'POST',
    resource:        'message',
    operation:       'send',
    contract:        'reciprocal',
    identityCapture: 'response.messages[0].id',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          SEND_FIELDS,
  },
  'message:sendMedia': {
    name:            'message:sendMedia',
    endpointPath:    '/{phoneNumberId}/messages',
    httpMethod:      'POST',
    resource:        'message',
    operation:       'sendMedia',
    contract:        'reciprocal',
    identityCapture: 'response.messages[0].id',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          SEND_MEDIA_FIELDS,
    mediaTypeBodyKey: {
      image:    'image',
      audio:    'audio',
      video:    'video',
      document: 'document',
    },
  },
  'message:sendTemplate': {
    name:            'message:sendTemplate',
    endpointPath:    '/{phoneNumberId}/messages',
    httpMethod:      'POST',
    resource:        'message',
    operation:       'sendTemplate',
    contract:        'reciprocal',
    identityCapture: 'response.messages[0].id',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          SEND_TEMPLATE_FIELDS,
  },
  'message:sendInteractive': {
    name:            'message:sendInteractive',
    endpointPath:    '/{phoneNumberId}/messages',
    httpMethod:      'POST',
    resource:        'message',
    operation:       'sendInteractive',
    contract:        'reciprocal',
    identityCapture: 'response.messages[0].id',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          SEND_INTERACTIVE_FIELDS,
  },
  'media:get': {
    name:            'media:get',
    endpointPath:    '/{mediaId}',
    httpMethod:      'GET',
    resource:        'media',
    operation:       'get',
    contract:        'outbound',
    identityCapture: 'none',
    hasInbound:      true,
    hasOutbound:     true,
    fields:          MEDIA_GET_FIELDS,
  },
  'trigger:webhook': {
    name:            'trigger:webhook',
    endpointPath:    '/webhook',  // inbound — Meta POSTs to our webhook URL
    httpMethod:      'POST',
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
 * List the 5 handshake-driven operations + 1 trigger. Sin HTTP — catálogo estático.
 */
export function listOperations(): WhatsAppOperationSchema[] {
  return Object.values(OPERATION_CATALOG).map((op) => ({ ...op }));
}

/**
 * Get schema for a specific op. Throws when name unknown.
 */
export function getOperationSchema(opName: string): WhatsAppOperationSchema {
  const op = OPERATION_CATALOG[opName as WhatsAppOperationName];
  if (!op) {
    throw new Error(
      `WhatsApp getOperationSchema: unknown operation '${opName}'. ` +
      `Supported: ${Object.keys(OPERATION_CATALOG).join(', ')}.`,
    );
  }
  return { ...op };
}

export function isValidWhatsAppOperation(opName: string): boolean {
  return opName in OPERATION_CATALOG;
}

// ────────────────────────────────────────────────────────────────────
// Update payload schema (trigger:webhook inbound parser)
// ────────────────────────────────────────────────────────────────────

export interface WhatsAppUpdateSchema {
  /** All possible field discriminators (per Meta spec). */
  updateFields:  ReadonlyArray<Exclude<WhatsAppUpdateField, 'unknown'>>;
  /** Sub-discrimination within field='messages'. */
  messageEventTypes: ReadonlyArray<Exclude<WhatsAppMessageEventType, 'unknown'>>;
  /** Delivery status sub-types (within messages.value.statuses[].status). */
  deliveryStatuses: ReadonlyArray<WhatsAppDeliveryStatus>;
  /** Fields the adapter parser will surface for the OT. */
  flatFields:    ReadonlyArray<WhatsAppFieldDescriptor>;
}

export function getUpdateSchema(): WhatsAppUpdateSchema {
  return {
    updateFields: [
      'messages',
      'message_template_status_update',
      'message_template_quality_update',
      'template_category_update',
      'phone_number_quality_update',
      'phone_number_name_update',
      'account_review_update',
      'account_update',
      'business_capability_update',
      'security',
    ],
    messageEventTypes: ['incoming', 'status'],
    deliveryStatuses:  ['sent', 'delivered', 'read', 'failed', 'deleted'],
    flatFields:        WEBHOOK_FIELDS,
  };
}

/**
 * Discriminate the top-level update field from a single `change` object
 * (extracted from `entry[].changes[]`). Returns 'unknown' when the field
 * is not in the documented set (defensive — Meta may add new fields).
 */
export function discriminateUpdate(change: unknown): WhatsAppUpdateField {
  if (!change || typeof change !== 'object') return 'unknown';
  const c = change as Record<string, unknown>;
  const f = typeof c.field === 'string' ? c.field : '';
  switch (f) {
    case 'messages':
    case 'message_template_status_update':
    case 'message_template_quality_update':
    case 'template_category_update':
    case 'phone_number_quality_update':
    case 'phone_number_name_update':
    case 'account_review_update':
    case 'account_update':
    case 'business_capability_update':
    case 'security':
      return f as WhatsAppUpdateField;
    default:
      return 'unknown';
  }
}

/**
 * Sub-discriminate within field='messages' updates. Cloud API multiplexes
 * incoming customer messages and outbound message-status updates onto
 * the same field — the value object distinguishes via `messages[]` vs
 * `statuses[]`.
 */
export function discriminateMessageEvent(value: unknown): WhatsAppMessageEventType {
  if (!value || typeof value !== 'object') return 'unknown';
  const v = value as Record<string, unknown>;
  if (Array.isArray(v.messages) && v.messages.length > 0) return 'incoming';
  if (Array.isArray(v.statuses) && v.statuses.length > 0) return 'status';
  return 'unknown';
}

// ────────────────────────────────────────────────────────────────────
// Native type catalog — for adapter nativeTypeToCanonical mapping
// ────────────────────────────────────────────────────────────────────

/**
 * WhatsApp native types listing (for backend adapter `nativeTypes()`
 * introspection). Each entry namespaced `whatsapp:<TypeName>`. 29 total.
 */
export function listNativeTypes(): ReadonlyArray<{ nativeType: string; canonical: string }> {
  return [
    // System (3)
    { nativeType: `${WA}Method`,                 canonical: 'String'  },
    { nativeType: `${WA}WABAId`,                 canonical: 'String'  },
    { nativeType: `${WA}Limit`,                  canonical: 'Integer' },
    // Identifier (5)
    { nativeType: `${WA}PhoneNumberId`,          canonical: 'String'  },
    { nativeType: `${WA}RecipientPhoneE164`,     canonical: 'String'  },
    { nativeType: `${WA}MessageId`,              canonical: 'String'  },
    { nativeType: `${WA}WAMID`,                  canonical: 'String'  },
    { nativeType: `${WA}MediaId`,                canonical: 'String'  },
    // Content (5)
    { nativeType: `${WA}Text`,                   canonical: 'Text'    },
    { nativeType: `${WA}Caption`,                canonical: 'Text'    },
    { nativeType: `${WA}MessageType`,            canonical: 'Enum'    },
    { nativeType: `${WA}Bool`,                   canonical: 'Boolean' },
    { nativeType: `${WA}LanguageCode`,           canonical: 'String'  },
    // Location (2)
    { nativeType: `${WA}Latitude`,               canonical: 'Double'  },
    { nativeType: `${WA}Longitude`,              canonical: 'Double'  },
    // Media (4)
    { nativeType: `${WA}MediaType`,              canonical: 'Enum'    },
    { nativeType: `${WA}MediaSource`,            canonical: 'Enum'    },
    { nativeType: `${WA}MediaLink`,              canonical: 'URL'     },
    { nativeType: `${WA}MediaMimeType`,          canonical: 'String'  },
    // Template (4)
    { nativeType: `${WA}TemplateName`,           canonical: 'String'  },
    { nativeType: `${WA}TemplateLanguage`,       canonical: 'String'  },
    { nativeType: `${WA}TemplateComponent`,      canonical: 'Object'  },
    { nativeType: `${WA}TemplateParameter`,      canonical: 'Object'  },
    // Interactive (4)
    { nativeType: `${WA}InteractiveType`,        canonical: 'Enum'    },
    { nativeType: `${WA}InteractiveButton`,      canonical: 'Object'  },
    { nativeType: `${WA}InteractiveListSection`, canonical: 'Object'  },
    { nativeType: `${WA}InteractiveBody`,        canonical: 'Text'    },
    // Composite (2)
    { nativeType: `${WA}Contacts`,               canonical: 'Object'  },
    { nativeType: `${WA}AdditionalFields`,       canonical: 'Object'  },
  ];
}

// ────────────────────────────────────────────────────────────────────
// Auth helpers
// ────────────────────────────────────────────────────────────────────

function getAccessToken(creds: ServiceCredentials): string {
  return String(creds.accessToken || creds.token || '').trim();
}

function getBusinessAccountId(creds: ServiceCredentials): string {
  return String(creds.businessAccountId || creds.wabaId || '').trim();
}

function getApiBase(creds: ServiceCredentials): string {
  // Allow override for Meta sandbox or proxy. Default Graph API public host.
  const raw = String(creds.graphApiBaseUrl || WHATSAPP_API_BASE).trim().replace(/\/+$/, '');
  return raw || WHATSAPP_API_BASE;
}

function getApiVersion(creds: ServiceCredentials): string {
  // Allow per-creds version pinning (paridad Stripe-Version Fase 21.4 pattern).
  const raw = String(creds.apiVersion || WHATSAPP_API_VERSION).trim();
  return /^v\d+\.\d+$/.test(raw) ? raw : WHATSAPP_API_VERSION;
}

function buildUrl(creds: ServiceCredentials, path: string): string {
  const base = getApiBase(creds);
  const ver  = getApiVersion(creds);
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return `${base}/${ver}${cleanPath}`;
}

// ────────────────────────────────────────────────────────────────────
// Public — getWABA (preflight + spoof detection)
// ────────────────────────────────────────────────────────────────────

/**
 * Fetch WhatsApp Business Account info from `/{businessAccountId}?fields=
 * name,id,timezone_id,message_template_namespace`. Dual purpose:
 *   1. Validate token authenticity + WABA existence (404 if revoked or
 *      WABA deleted/wrong).
 *   2. Spoof detection — `response.id` echo must match
 *      `credential.businessAccountId`. Mismatch → throw
 *      `WhatsAppBusinessAccountMismatchError` (cross-tenant abuse defense
 *      — paridad Stripe livemode flag Fase 21.1, Supabase host Fase 22.1,
 *      Telegram bot.id Fase 23.1).
 *
 * Throws:
 *   · Generic Error si format invalid o credential incomplete
 *   · `WhatsAppApiError(status, message, errorCode?, errorType?, fbtraceId?)`
 *     for 4xx/5xx
 *   · `WhatsAppBusinessAccountMismatchError(credsId, responseId)` cuando spoof
 */
export async function getWABA(creds: ServiceCredentials): Promise<WhatsAppBusinessAccount> {
  const token = getAccessToken(creds);
  if (!token) {
    throw new Error('WhatsApp getWABA: accessToken credential is required');
  }
  const wabaId = getBusinessAccountId(creds);
  if (!wabaId) {
    throw new Error('WhatsApp getWABA: businessAccountId credential is required');
  }
  if (!isValidWABAId(wabaId)) {
    throw new Error(
      `WhatsApp getWABA: businessAccountId format invalid (expected numeric string ≤20 digits, got "${wabaId}")`,
    );
  }

  const url = buildUrl(creds, `/${wabaId}?fields=name,id,timezone_id,message_template_namespace`);

  const res = await retryFetch(url, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type':  'application/json',
    },
  });

  let body: any;
  try {
    body = await res.json();
  } catch (err) {
    throw new WhatsAppApiError(
      res.status,
      `invalid JSON response — ${(err as Error).message}`,
    );
  }

  if (!res.ok || body?.error) {
    const e = body?.error ?? {};
    throw new WhatsAppApiError(
      res.status,
      String(e.message ?? `HTTP ${res.status}`),
      e.code,
      e.type,
      e.fbtrace_id,
    );
  }

  const account = body as WhatsAppBusinessAccount;
  if (!account || typeof account.id !== 'string') {
    throw new WhatsAppApiError(res.status, 'getWABA response missing id field');
  }

  // Spoof detection — credential WABA ID must match response.id
  if (account.id !== wabaId) {
    throw new WhatsAppBusinessAccountMismatchError(wabaId, account.id);
  }

  return account;
}

// ────────────────────────────────────────────────────────────────────
// Re-exports útiles para Fase 28.2 adapter + tester
// ────────────────────────────────────────────────────────────────────

export { getAccessToken, getBusinessAccountId, getApiBase, getApiVersion, buildUrl };
