// lib/handshake/adapters/whatsapp.ts
// ═══════════════════════════════════════════════════════════════════
// WhatsAppHandshakeAdapter — Fase 28.2
// ═══════════════════════════════════════════════════════════════════
//
// Décimo octavo servicio del paradigma handshake — segundo "Messaging/
// Notification" category (paridad Telegram Fase 23). 5 ops handshake-
// driven sobre 3 resources (message × 4 + media × 1 + trigger × 1):
//
//   · message:send             — reciprocal, polymorphic via messageType
//                                discriminator (text/location/contacts);
//                                identity Path A vía `messages[0].id` (WAMID).
//   · message:sendMedia        — reciprocal, collapsed dispatch via
//                                `params.mediaType` discriminator
//                                (image/audio/video/document — 4 body
//                                shapes que comparten endpoint).
//   · message:sendTemplate     — reciprocal, Meta-mandated outside the
//                                24h customer service window.
//   · message:sendInteractive  — reciprocal, NEW vs Telegram —
//                                button/list interactive envelope.
//   · media:get                — outbound singleton, retrieve URL post-receipt.
//   · trigger:webhook          — inbound batch con discriminator de 10
//                                update sub-types + sub-discrimination
//                                (incoming vs status) en field='messages'.
//
// `:upload` / `:delete` / `:sendLocation`/`sendContacts` legacy → governed
// (out of scope handshake — paridad Telegram, paridad Stripe MeterEvent).
//
// Decisiones críticas Fase 28.0 → 28.2 (heredadas + nuevas)
// ─────────────────────────────────────────────────────────
//   1. Categoría "Messaging/Notification" — segundo service del paradigm,
//      paridad Telegram. Output dominante = side-effect (send). Identity
//      capture solo cuando el send se reusa (status update via webhook).
//   2. **Webhook signature CRITICAL** — primer service del paradigm con
//      X-Hub-Signature-256 verification obligatoria. Shared module
//      `lib/handshake/shared/whatsappWebhookGuard.ts` (HMAC-SHA256 + 5
//      reason codes) consumido por backend + UI + trigger adapter (Fase
//      28.5) + tests cross-layer. Reusable para Instagram Graph + FB
//      Messenger (mismo signature scheme).
//   3. **Template-first messaging** (Meta 24h customer service window)
//      — `message:sendTemplate` es el path normal fuera del window.
//      Template parameters auto-sanitized (control chars + bidi
//      overrides stripped) pre-forward al Cloud API.
//   4. **Collapsed sendMedia** dispatch via mediaType (image/audio/video/
//      document → 4 body shapes) — paridad Telegram Fase 23.0.
//   5. **NO injection guard** — Cloud API atómico per-op, no SQL textual
//      exposure (paridad Telegram + Stripe).
//   6. **NO cursor** — no batch list ops handshake (legacy media list
//      es governed). Trigger:webhook es batch INBOUND but composite
//      identity (paridad Telegram Fase 23 trigger).
//   7. **Identity Path A** vía `response.messages[0].id` (WAMID
//      `wamid.<base64url>` opaque) — paridad Telegram message_id pero
//      String en lugar de Long (defensivo decode).
//   8. **WABA spoof detection** — schema layer `getWABA` valida
//      `response.id === credential.businessAccountId`; adapter delega y
//      propaga via SchemaDiscoveryError (paridad Telegram bot.id Fase
//      23.1, Stripe livemode 21.1, Supabase host 22.1).
//   9. **Polymorphic message:send** vs collapsed sendMedia — message:send
//      handles text/location/contacts (3 distinct body shapes that share
//      `to`/`type` envelope); media types REJECTED at adapter layer
//      (forward to message:sendMedia).
//  10. `useExactFieldNames: true` en TODOS los assemblers desde día 1
//      (lección 15.6 B.1 cross-fase incorporada en arquitectura).
//
// Auth (paridad executor + tester)
// ─────────────────────────────────
//   · `creds.accessToken` — System User Bearer token (long-lived, sin
//     refresh) o Embedded Signup token (60-day refresh-capable via Fase
//     27 OAuth middleware future). Forwarded as `Authorization: Bearer`.
//   · `creds.businessAccountId` — WABA ID (subject del spoof-detection).
//   · `creds.phoneNumberId` — Default sender phone number ID.
//   · `creds.appSecret` — Required for trigger:webhook signature
//     verification (consumed by trigger adapter Fase 28.5).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  WhatsAppApiError,
  WhatsAppBusinessAccountMismatchError,
  discriminateMessageEvent,
  discriminateUpdate,
  getOperationSchema,
  getWABA,
  isValidE164,
  isValidWABAId,
  isValidWhatsAppOperation,
  listNativeTypes,
  type WhatsAppBusinessAccount,
  type WhatsAppOperationName,
  type WhatsAppOperationSchema,
} from '@/lib/services/whatsapp/schema';
import {
  sanitizeTemplateComponents,
} from '@/lib/handshake/shared/whatsappWebhookGuard';
import type {
  CanonicalDataType,
  Identity,
  ServiceSchemaSnapshot,
  WhatsAppFieldDescriptor,
  WhatsAppOperationDescriptor,
  WhatsAppSchemaData,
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

const WA = 'whatsapp:';

// ──────────────────────────────────────────────────────────────────
// Native type catalog (built from schema layer's listNativeTypes)
// ──────────────────────────────────────────────────────────────────

function buildNativeTypeCatalog(): NativeTypeMapping[] {
  const SYSTEM = new Set(['whatsapp:Method', 'whatsapp:WABAId', 'whatsapp:Limit']);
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
// Canonical → preferred WhatsApp native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${WA}RecipientPhoneE164`,  // most common String use is recipient phone
  Text:      `${WA}Text`,
  URL:       `${WA}MediaLink`,
  Long:      `${WA}MessageId`,
  Integer:   `${WA}Limit`,
  Double:    `${WA}Latitude`,
  Boolean:   `${WA}Bool`,
  Object:    `${WA}AdditionalFields`,
  Enum:      `${WA}MessageType`,
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (5 messaging + 1 trigger)
// ──────────────────────────────────────────────────────────────────

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  'message:send': {
    resource: 'message', operation: 'send', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'message:sendMedia': {
    resource: 'message', operation: 'sendMedia', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'message:sendTemplate': {
    resource: 'message', operation: 'sendTemplate', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'message:sendInteractive': {
    resource: 'message', operation: 'sendInteractive', contract: 'reciprocal',
    needsIdentity: false, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  'media:get': {
    resource: 'media', operation: 'get', contract: 'outbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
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

interface WhatsAppDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource (message/media/trigger). */
  resource:  string;
  /** Operation (send/sendMedia/sendTemplate/sendInteractive/get/webhook). */
  operation: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers — type/binding validation
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${WA}Method`,                 `${WA}WABAId`,
  `${WA}PhoneNumberId`,          `${WA}RecipientPhoneE164`,
  `${WA}MessageId`,              `${WA}WAMID`,            `${WA}MediaId`,
  `${WA}Text`,                   `${WA}Caption`,
  `${WA}MessageType`,            `${WA}LanguageCode`,
  `${WA}MediaType`,              `${WA}MediaSource`,
  `${WA}MediaLink`,              `${WA}MediaMimeType`,
  `${WA}TemplateName`,           `${WA}TemplateLanguage`,
  `${WA}InteractiveType`,        `${WA}InteractiveBody`,
]);

function validateOutboundBindingForWhatsApp(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('whatsapp', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  // Composite types (TemplateComponent / InteractiveButton / etc.) accept objects
  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'whatsapp', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

// ──────────────────────────────────────────────────────────────────
// Helpers — descriptor projections (schema → handshake types)
// ──────────────────────────────────────────────────────────────────

function fieldToDescriptor(f: WhatsAppOperationSchema['fields'][number]): WhatsAppFieldDescriptor {
  const out: WhatsAppFieldDescriptor = {
    name:        f.name,
    nativeType:  `${WA}${f.nativeType}`,
    dataType:    f.nativeType,
    required:    f.required,
  };
  if (f.enumValues && f.enumValues.length > 0) out.enumValues = [...f.enumValues];
  if (typeof f.maxLength === 'number') out.maxLength = f.maxLength;
  if (f.description) out.description = f.description;
  return out;
}

function opSchemaToDescriptor(s: WhatsAppOperationSchema): WhatsAppOperationDescriptor {
  const out: WhatsAppOperationDescriptor = {
    name:            s.name,
    endpointPath:    s.endpointPath,
    httpMethod:      s.httpMethod,
    resource:        s.resource,
    operation:       s.operation,
    identityCapture: s.identityCapture,
    hasInbound:      s.hasInbound,
    hasOutbound:     s.hasOutbound,
  };
  if (s.mediaTypeBodyKey) out.mediaTypeBodyKey = { ...s.mediaTypeBodyKey };
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const whatsappHandshakeAdapter: HandshakeServiceAdapter<WhatsAppSchemaData> = {
  service:     'whatsapp',
  displayName: 'WhatsApp Business Cloud',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<WhatsAppSchemaData>> {
    const p = params as WhatsAppDiscoveryParams;
    if (!p.resource)  throw new SchemaDiscoveryError('whatsapp', 'missing resource');
    if (!p.operation) throw new SchemaDiscoveryError('whatsapp', 'missing operation');

    const opName = `${p.resource}:${p.operation}` as WhatsAppOperationName;
    if (!isValidWhatsAppOperation(opName)) {
      throw new SchemaDiscoveryError(
        'whatsapp',
        `unsupported operation '${opName}'. Handshake-driven: message:send / message:sendMedia / message:sendTemplate / message:sendInteractive / media:get / trigger:webhook.`,
      );
    }

    const accessToken = String(credentials.accessToken || credentials.token || '').trim();
    if (!accessToken) {
      throw new SchemaDiscoveryError('whatsapp', 'accessToken credential is required');
    }
    const wabaId = String(credentials.businessAccountId || credentials.wabaId || '').trim();
    if (!wabaId) {
      throw new SchemaDiscoveryError('whatsapp', 'businessAccountId credential is required');
    }
    if (!isValidWABAId(wabaId)) {
      throw new SchemaDiscoveryError(
        'whatsapp',
        `businessAccountId format invalid (expected numeric string ≤20 digits, got "${wabaId}")`,
      );
    }

    // Preflight: getWABA — validates token + WABA spoof detection.
    let wabaInfo: WhatsAppBusinessAccount | undefined;
    try {
      wabaInfo = await getWABA(credentials);
    } catch (err) {
      if (err instanceof WhatsAppBusinessAccountMismatchError ||
          err instanceof WhatsAppApiError ||
          err instanceof Error) {
        throw new SchemaDiscoveryError('whatsapp', err.message, err);
      }
      throw new SchemaDiscoveryError('whatsapp', String(err));
    }

    const opSchema = getOperationSchema(opName);
    const fields   = opSchema.fields.map(fieldToDescriptor);
    const requiredFields = fields.filter((f) => f.required).map((f) => f.name);

    const serviceData: WhatsAppSchemaData = {
      resource:       opSchema.resource,
      operation:      opSchema.operation,
      opDescriptor:   opSchemaToDescriptor(opSchema),
      fields,
      requiredFields,
      wabaInfo: wabaInfo ? {
        id:                          wabaInfo.id,
        name:                        wabaInfo.name,
        timezone_id:                 wabaInfo.timezone_id,
        message_template_namespace:  wabaInfo.message_template_namespace,
      } : undefined,
    };

    return {
      service:      'whatsapp',
      version:      'cloud-api-v18',
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('whatsapp', resource, operation);
    }
    return { service: 'whatsapp', ...profile };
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
        validateOutboundBindingForWhatsApp(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as WhatsAppSchemaData | undefined;
    if (!data) {
      throw new Error('whatsapp assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'message:send':            return assembleSend(resolvedOutbound, data);
      case 'message:sendMedia':       return assembleSendMedia(resolvedOutbound, data);
      case 'message:sendTemplate':    return assembleSendTemplate(resolvedOutbound, data);
      case 'message:sendInteractive': return assembleSendInteractive(resolvedOutbound, data);
      case 'media:get':               return assembleMediaGet(identity, data);
      case 'trigger:webhook':         return assembleWebhook(data);
      default:
        throw new UnsupportedOperationError('whatsapp', profile.resource, profile.operation);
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
      case 'message:send':
      case 'message:sendMedia':
      case 'message:sendTemplate':
      case 'message:sendInteractive':
        return [parseSendResponse(inner)];

      case 'media:get':
        return [parseMediaGetResponse(inner)];

      case 'trigger:webhook':
        return parseWebhookUpdate(inner);

      default:
        return [];
    }
  },

  // No batch pagination — all 5 messaging ops are single-item; trigger is
  // event-driven (Meta delivers a batch but adapter flattens to N items).
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'resource', 'operation', 'apiMethod',
]);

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
  data: WhatsAppSchemaData,
  op:   string,
): { fields: WhatsAppFieldDescriptor[]; fieldNames: Set<string> } {
  if (!data.fields || data.fields.length === 0) {
    throw new Error(
      `whatsapp ${op}: missing fields in serviceSchemaSnapshot — re-discover with resource+operation`,
    );
  }
  return {
    fields:     data.fields,
    fieldNames: new Set(data.fields.map((f) => f.name)),
  };
}

function requirePhoneNumberId(body: Record<string, unknown>, op: string): string {
  const v = body.phoneNumberId;
  if (v === undefined || v === null || v === '') {
    throw new Error(`whatsapp ${op}: phoneNumberId is required`);
  }
  return String(v);
}

function requireRecipient(body: Record<string, unknown>, op: string): string {
  const v = body.to;
  if (v === undefined || v === null || v === '') {
    throw new Error(`whatsapp ${op}: to (recipient phone) is required`);
  }
  if (!isValidE164(v)) {
    throw new Error(`whatsapp ${op}: to (recipient) must be valid E.164 format (got "${String(v)}")`);
  }
  return String(v);
}

/**
 * `message:send` — POST /{phoneNumberId}/messages.
 *
 * Polymorphic via messageType discriminator: text|location|contacts.
 * Media types REJECTED (forward to message:sendMedia).
 *
 * Identity Path A: response.messages[0].id (WAMID).
 */
function assembleSend(
  resolvedOutbound: Record<string, unknown>,
  data:             WhatsAppSchemaData,
): Record<string, unknown> {
  const { fieldNames } = requireFieldsContext(data, 'message:send');
  const { body } = partitionBody(resolvedOutbound);

  // Filter to schema-known fields (drift safety)
  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    validBody[key] = value;
  }

  const phoneId = requirePhoneNumberId(validBody, 'message:send');
  const to      = requireRecipient(validBody, 'message:send');

  const messageType = typeof validBody.messageType === 'string' ? validBody.messageType.toLowerCase() : '';
  if (!['text', 'location', 'contacts'].includes(messageType)) {
    if (['image', 'audio', 'video', 'document'].includes(messageType)) {
      throw new Error(
        `whatsapp message:send: messageType '${messageType}' not supported here — use message:sendMedia (collapsed dispatch).`,
      );
    }
    throw new Error(
      `whatsapp message:send: messageType is required and must be one of text/location/contacts (got '${validBody.messageType ?? ''}')`,
    );
  }

  const metaBody: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type:    'individual',
    to,
    type:              messageType,
  };

  switch (messageType) {
    case 'text': {
      const textBody = validBody.textBody;
      if (textBody === undefined || textBody === null || textBody === '') {
        throw new Error('whatsapp message:send (text): textBody is required');
      }
      metaBody.text = {
        body:        String(textBody),
        preview_url: validBody.previewUrl === true,
      };
      break;
    }
    case 'location': {
      const lat = validBody.latitude;
      const lng = validBody.longitude;
      if (lat === undefined || lat === null || lng === undefined || lng === null) {
        throw new Error('whatsapp message:send (location): latitude + longitude are required');
      }
      const loc: Record<string, unknown> = { latitude: lat, longitude: lng };
      if (validBody.locationName    !== undefined) loc.name    = validBody.locationName;
      if (validBody.locationAddress !== undefined) loc.address = validBody.locationAddress;
      metaBody.location = loc;
      break;
    }
    case 'contacts': {
      const contacts = validBody.contacts;
      if (!Array.isArray(contacts) || contacts.length === 0) {
        throw new Error('whatsapp message:send (contacts): contacts array is required and non-empty');
      }
      metaBody.contacts = contacts;
      break;
    }
  }

  return {
    resource:          'message',
    operation:         'send',
    phoneNumberId:     phoneId,
    metaBody,
    useExactFieldNames: true,
  };
}

/**
 * `message:sendMedia` — POST /{phoneNumberId}/messages.
 *
 * Collapsed dispatch via mediaType discriminator (image/audio/video/document).
 * Each mediaType maps to a body field (`body[image]={...}` etc.) per the
 * schema's `mediaTypeBodyKey` map.
 *
 * mediaSource discriminator (link|id) populates either `link` or `id`
 * sub-field. Caption only applies to image/video/document (audio rejects).
 *
 * Identity Path A: response.messages[0].id (WAMID).
 */
function assembleSendMedia(
  resolvedOutbound: Record<string, unknown>,
  data:             WhatsAppSchemaData,
): Record<string, unknown> {
  const { fieldNames } = requireFieldsContext(data, 'message:sendMedia');
  const { body } = partitionBody(resolvedOutbound);

  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    validBody[key] = value;
  }

  const phoneId = requirePhoneNumberId(validBody, 'message:sendMedia');
  const to      = requireRecipient(validBody, 'message:sendMedia');

  const mediaType = typeof validBody.mediaType === 'string' ? validBody.mediaType.toLowerCase() : '';
  const allowed   = data.opDescriptor?.mediaTypeBodyKey ?? {};
  const bodyKey   = allowed[mediaType];
  if (!bodyKey) {
    const valid = Object.keys(allowed).join('/') || 'image/audio/video/document';
    throw new Error(
      `whatsapp message:sendMedia: invalid or missing mediaType '${validBody.mediaType ?? ''}'. Expected: ${valid}.`,
    );
  }

  const mediaSource = typeof validBody.mediaSource === 'string' ? validBody.mediaSource.toLowerCase() : '';
  if (!['link', 'id'].includes(mediaSource)) {
    throw new Error(
      `whatsapp message:sendMedia: mediaSource is required and must be one of link/id (got '${validBody.mediaSource ?? ''}')`,
    );
  }

  const mediaSubBody: Record<string, unknown> = {};
  if (mediaSource === 'link') {
    if (!validBody.mediaLink) {
      throw new Error('whatsapp message:sendMedia (mediaSource=link): mediaLink is required');
    }
    mediaSubBody.link = validBody.mediaLink;
  } else {
    if (!validBody.mediaId) {
      throw new Error('whatsapp message:sendMedia (mediaSource=id): mediaId is required');
    }
    mediaSubBody.id = validBody.mediaId;
  }

  if (validBody.caption !== undefined && validBody.caption !== null && validBody.caption !== '') {
    if (mediaType === 'audio') {
      throw new Error('whatsapp message:sendMedia: caption not supported for audio mediaType');
    }
    mediaSubBody.caption = String(validBody.caption);
  }
  if (mediaType === 'document' && validBody.filename) {
    mediaSubBody.filename = String(validBody.filename);
  }

  const metaBody: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type:    'individual',
    to,
    type:              mediaType,
    [bodyKey]:         mediaSubBody,
  };

  return {
    resource:           'message',
    operation:          'sendMedia',
    phoneNumberId:      phoneId,
    mediaType,
    metaBody,
    useExactFieldNames: true,
  };
}

/**
 * `message:sendTemplate` — POST /{phoneNumberId}/messages.
 *
 * Meta-mandated for >24h customer service window. Components are
 * defensively sanitized via `sanitizeTemplateComponents` (control chars
 * + bidi overrides stripped, text params capped at 1024).
 *
 * Identity Path A: response.messages[0].id (WAMID).
 */
function assembleSendTemplate(
  resolvedOutbound: Record<string, unknown>,
  data:             WhatsAppSchemaData,
): Record<string, unknown> {
  const { fieldNames } = requireFieldsContext(data, 'message:sendTemplate');
  const { body } = partitionBody(resolvedOutbound);

  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    validBody[key] = value;
  }

  const phoneId = requirePhoneNumberId(validBody, 'message:sendTemplate');
  const to      = requireRecipient(validBody, 'message:sendTemplate');

  if (!validBody.templateName || typeof validBody.templateName !== 'string') {
    throw new Error('whatsapp message:sendTemplate: templateName is required');
  }
  if (!validBody.languageCode || typeof validBody.languageCode !== 'string') {
    throw new Error('whatsapp message:sendTemplate: languageCode is required');
  }

  const template: Record<string, unknown> = {
    name:     validBody.templateName,
    language: { code: validBody.languageCode },
  };
  if (Array.isArray(validBody.components) && validBody.components.length > 0) {
    template.components = sanitizeTemplateComponents(validBody.components);
  }

  const metaBody: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type:    'individual',
    to,
    type:              'template',
    template,
  };

  return {
    resource:           'message',
    operation:          'sendTemplate',
    phoneNumberId:      phoneId,
    metaBody,
    useExactFieldNames: true,
  };
}

/**
 * `message:sendInteractive` — POST /{phoneNumberId}/messages.
 *
 * type='interactive' envelope con sub-discriminator interactive.type
 * (button | list). NEW vs Telegram (Bot API has its own InlineKeyboard
 * format).
 *
 * Identity Path A: response.messages[0].id (WAMID).
 */
function assembleSendInteractive(
  resolvedOutbound: Record<string, unknown>,
  data:             WhatsAppSchemaData,
): Record<string, unknown> {
  const { fieldNames } = requireFieldsContext(data, 'message:sendInteractive');
  const { body } = partitionBody(resolvedOutbound);

  const validBody: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!fieldNames.has(key)) continue;
    if (value === undefined) continue;
    validBody[key] = value;
  }

  const phoneId = requirePhoneNumberId(validBody, 'message:sendInteractive');
  const to      = requireRecipient(validBody, 'message:sendInteractive');

  const interactiveType = typeof validBody.interactiveType === 'string'
    ? validBody.interactiveType.toLowerCase()
    : '';
  if (!['button', 'list'].includes(interactiveType)) {
    throw new Error(
      `whatsapp message:sendInteractive: interactiveType is required and must be one of button/list (got '${validBody.interactiveType ?? ''}')`,
    );
  }

  if (!validBody.body || typeof validBody.body !== 'string') {
    throw new Error('whatsapp message:sendInteractive: body text is required');
  }

  const interactive: Record<string, unknown> = {
    type: interactiveType,
    body: { text: validBody.body },
  };

  if (validBody.header) {
    interactive.header = typeof validBody.header === 'object'
      ? validBody.header
      : { type: 'text', text: String(validBody.header) };
  }
  if (validBody.footer) {
    interactive.footer = { text: String(validBody.footer) };
  }

  const action: Record<string, unknown> = {};
  if (interactiveType === 'button') {
    if (!Array.isArray(validBody.buttons) || validBody.buttons.length === 0) {
      throw new Error('whatsapp message:sendInteractive (button): buttons array is required and non-empty (max 3)');
    }
    if (validBody.buttons.length > 3) {
      throw new Error(
        `whatsapp message:sendInteractive (button): max 3 buttons (got ${validBody.buttons.length})`,
      );
    }
    action.buttons = validBody.buttons;
  } else {
    if (!Array.isArray(validBody.sections) || validBody.sections.length === 0) {
      throw new Error('whatsapp message:sendInteractive (list): sections array is required and non-empty');
    }
    if (validBody.sections.length > 10) {
      throw new Error(
        `whatsapp message:sendInteractive (list): max 10 sections (got ${validBody.sections.length})`,
      );
    }
    if (!validBody.listButtonText) {
      throw new Error('whatsapp message:sendInteractive (list): listButtonText is required');
    }
    action.button   = String(validBody.listButtonText);
    action.sections = validBody.sections;
  }
  interactive.action = action;

  const metaBody: Record<string, unknown> = {
    messaging_product: 'whatsapp',
    recipient_type:    'individual',
    to,
    type:              'interactive',
    interactive,
  };

  return {
    resource:           'message',
    operation:          'sendInteractive',
    phoneNumberId:      phoneId,
    interactiveType,
    metaBody,
    useExactFieldNames: true,
  };
}

/**
 * `media:get` — GET /{mediaId}.
 *
 * Locator: externalId.value === mediaId. Adapter parser surfaces the
 * short-lived URL + mime/sha256/file_size for downstream binary fetch
 * (executor pulls bytes if needed via a separate authenticated GET).
 */
function assembleMediaGet(
  identity: AssembleRequestInput['identity'],
  _data:    WhatsAppSchemaData,
): Record<string, unknown> {
  if (identity.kind !== 'externalId') {
    throw new Error(`whatsapp media:get: requires externalId identity (got '${identity.kind}')`);
  }
  const mediaId = identity.value;
  if (mediaId === undefined || mediaId === null || mediaId === '') {
    throw new Error('whatsapp media:get: identity.value (mediaId) is empty');
  }

  return {
    resource:           'media',
    operation:          'get',
    mediaId:            String(mediaId),
    useExactFieldNames: true,
  };
}

/**
 * `trigger:webhook` — inbound op, the assembler emits a sentinel for the
 * trigger adapter to pre-process. Actual payload comes from the webhook
 * delivery; assembleRequest is used only during sign-time validation.
 */
function assembleWebhook(_data: WhatsAppSchemaData): Record<string, unknown> {
  return {
    resource:           'trigger',
    operation:          'webhook',
    useExactFieldNames: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Parse send response (send / sendMedia / sendTemplate / sendInteractive).
 *
 * Cloud API shape: `{messaging_product, contacts: [{input, wa_id}],
 *                    messages: [{id, message_status?}]}`
 *
 * Captures externalId Path A from `messages[0].id` (WAMID).
 */
function parseSendResponse(inner: unknown): ParsedResponseItem {
  if (typeof inner !== 'object' || inner === null) {
    return { fields: {}, identity: null, raw: inner };
  }
  const r = inner as Record<string, unknown>;
  const fields: Record<string, unknown> = {};
  let identity: ParsedResponseItem['identity'] = null;

  // WAMID extraction
  const messages = r.messages;
  if (Array.isArray(messages) && messages.length > 0) {
    const m0 = messages[0];
    if (m0 && typeof m0 === 'object') {
      const wamid = (m0 as Record<string, unknown>).id;
      if (typeof wamid === 'string' && wamid !== '') {
        fields._externalId = wamid;
        fields.wamid       = wamid;
        identity = { externalId: wamid };
      }
      // Surface message_status if present (Meta sometimes echoes 'accepted')
      const status = (m0 as Record<string, unknown>).message_status;
      if (typeof status === 'string') fields.message_status = status;
    }
  }

  // Surface contact wa_id (recipient WhatsApp ID — useful for OT enrichment)
  const contacts = r.contacts;
  if (Array.isArray(contacts) && contacts.length > 0) {
    const c0 = contacts[0];
    if (c0 && typeof c0 === 'object') {
      const waId = (c0 as Record<string, unknown>).wa_id;
      const input = (c0 as Record<string, unknown>).input;
      if (typeof waId === 'string')  fields.wa_id = waId;
      if (typeof input === 'string') fields.input = input;
    }
  }

  // Pass through messaging_product (= 'whatsapp')
  if (typeof r.messaging_product === 'string') {
    fields.messaging_product = r.messaging_product;
  }

  return { fields, identity, raw: inner };
}

/**
 * Parse media:get response.
 *
 * Cloud API shape: `{url, mime_type, sha256, file_size, id, messaging_product}`.
 * No identity capture (caller already had mediaId — `media:get` is read-only).
 */
function parseMediaGetResponse(inner: unknown): ParsedResponseItem {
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
 * Cloud API webhook shape: `{object: "whatsapp_business_account",
 *                            entry: [{id, changes: [{field, value}]}]}`
 *
 * One webhook delivery may contain MULTIPLE changes (across entries +
 * across changes within an entry) — we flatten to N ParsedResponseItems
 * (paridad Telegram Fase 23 batchInbound trigger).
 *
 * For field='messages', we sub-discriminate via `discriminateMessageEvent`
 * (incoming via value.messages[] vs status via value.statuses[]). Each
 * inner array entry becomes one ParsedResponseItem so inbound bindings
 * see one event per item (no array nesting).
 *
 * No identity capture — webhook events are insertOnly batch from the
 * pipeline's perspective.
 */
export function parseWebhookUpdate(payload: unknown): ParsedResponseItem[] {
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as Record<string, any>;

  const entries = Array.isArray(p.entry) ? p.entry : [];
  const items: ParsedResponseItem[] = [];

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const entryId = (entry as Record<string, unknown>).id;
    const changes = Array.isArray((entry as Record<string, unknown>).changes)
      ? ((entry as Record<string, unknown>).changes as unknown[])
      : [];

    for (const change of changes) {
      const fieldName = discriminateUpdate(change);
      const value = (change as Record<string, unknown>)?.value as Record<string, unknown> | undefined;

      if (fieldName === 'messages' && value) {
        const eventType = discriminateMessageEvent(value);
        if (eventType === 'incoming') {
          for (const m of (value.messages as any[])) {
            items.push(buildMessageItem(entryId, value, m, 'incoming'));
          }
        } else if (eventType === 'status') {
          for (const s of (value.statuses as any[])) {
            items.push(buildStatusItem(entryId, value, s));
          }
        } else {
          // 'unknown' sub-event — surface flat for diagnostics
          items.push(buildPlainItem(entryId, fieldName, value));
        }
      } else {
        items.push(buildPlainItem(entryId, fieldName, value));
      }
    }
  }

  return items;
}

function buildMessageItem(
  entryId: unknown,
  value:   Record<string, unknown>,
  message: any,
  eventType: 'incoming',
): ParsedResponseItem {
  const fields: Record<string, unknown> = {
    field:     'messages',
    eventType,
    entryId:   typeof entryId === 'string' ? entryId : String(entryId ?? ''),
  };
  const meta = value.metadata as Record<string, unknown> | undefined;
  if (meta && typeof meta.phone_number_id === 'string') {
    fields.phoneNumberId = meta.phone_number_id;
  }
  if (typeof message?.id === 'string')   fields.wamid       = message.id;
  if (typeof message?.from === 'string') fields.senderPhone = message.from;
  if (typeof message?.type === 'string') fields.messageType = message.type;
  if (message?.text && typeof message.text.body === 'string') {
    fields.text = message.text.body;
  }
  // Interactive button reply / list reply
  if (message?.interactive && typeof message.interactive === 'object') {
    const i = message.interactive as Record<string, any>;
    if (i.button_reply?.id)   fields.buttonPayload = i.button_reply.id;
    else if (i.list_reply?.id) fields.buttonPayload = i.list_reply.id;
  }
  // Quick reply button (legacy template button reply)
  if (message?.button?.payload) {
    fields.buttonPayload = message.button.payload;
  }
  return { fields, identity: null, raw: message };
}

function buildStatusItem(
  entryId: unknown,
  value:   Record<string, unknown>,
  status:  any,
): ParsedResponseItem {
  const fields: Record<string, unknown> = {
    field:     'messages',
    eventType: 'status',
    entryId:   typeof entryId === 'string' ? entryId : String(entryId ?? ''),
  };
  const meta = value.metadata as Record<string, unknown> | undefined;
  if (meta && typeof meta.phone_number_id === 'string') {
    fields.phoneNumberId = meta.phone_number_id;
  }
  if (typeof status?.id === 'string')          fields.wamid       = status.id;
  if (typeof status?.recipient_id === 'string') fields.senderPhone = status.recipient_id;
  if (typeof status?.status === 'string')      fields.status      = status.status;
  if (typeof status?.timestamp === 'string')   fields.timestamp   = status.timestamp;
  return { fields, identity: null, raw: status };
}

function buildPlainItem(
  entryId:   unknown,
  fieldName: string,
  value:     unknown,
): ParsedResponseItem {
  const fields: Record<string, unknown> = {
    field:   fieldName,
    entryId: typeof entryId === 'string' ? entryId : String(entryId ?? ''),
  };
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      fields[k] = v;
    }
  }
  return { fields, identity: null, raw: value };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function whatsappIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return whatsappHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

// Re-exports útiles para Fase 28.3 UI + 28.4 executor + tests
export {
  discriminateMessageEvent,
  discriminateUpdate,
  sanitizeTemplateComponents,
};

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(whatsappHandshakeAdapter);
