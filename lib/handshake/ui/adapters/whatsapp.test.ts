// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/whatsapp.test.ts — Fase 28.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  WHATSAPP_OPERATIONS_PER_RESOURCE,
  WHATSAPP_RESOURCES,
  validateWhatsAppBody,
  whatsappUIAdapter,
} from './whatsapp';
import type {
  HandshakeDraft,
  OutboundBinding,
  WhatsAppFieldDescriptor,
  WhatsAppSchemaData,
} from '@/lib/handshake/types';
import { whatsappHandshakeAdapter } from '@/lib/handshake/adapters/whatsapp';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('whatsappUIAdapter: auto-registration', () => {
  it('registers under service key "whatsapp"', () => {
    expect(tryGetUIAdapter('whatsapp')).toBe(whatsappUIAdapter);
  });
  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('whatsapp')).toBe(whatsappUIAdapter);
  });
  it('displayName is "WhatsApp Business Cloud"', () => {
    expect(whatsappUIAdapter.displayName).toBe('WhatsApp Business Cloud');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('whatsappUIAdapter: supported* introspection', () => {
  it('supportedResources returns [message, media, trigger]', () => {
    expect(whatsappUIAdapter.supportedResources()).toEqual(['message', 'media', 'trigger']);
  });

  it('supportedOperations(message) → 4 ops', () => {
    expect(whatsappUIAdapter.supportedOperations('message')).toEqual([
      'send', 'sendMedia', 'sendTemplate', 'sendInteractive',
    ]);
  });

  it('supportedOperations(media) → [get]', () => {
    expect(whatsappUIAdapter.supportedOperations('media')).toEqual(['get']);
  });

  it('supportedOperations(trigger) → [webhook]', () => {
    expect(whatsappUIAdapter.supportedOperations('trigger')).toEqual(['webhook']);
  });

  it('supportedOperations(unknown) → []', () => {
    expect(whatsappUIAdapter.supportedOperations('unknown')).toEqual([]);
  });

  it('exports WHATSAPP_RESOURCES + WHATSAPP_OPERATIONS_PER_RESOURCE', () => {
    expect(WHATSAPP_RESOURCES.length).toBe(3);
    expect(Object.keys(WHATSAPP_OPERATIONS_PER_RESOURCE).sort()).toEqual(['media', 'message', 'trigger']);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile — sync with backend ACTION_PROFILES
// ──────────────────────────────────────────────────────────────────

describe('whatsappUIAdapter: actionProfile', () => {
  it.each([
    ['message',     'send',            'reciprocal', false, 'externalId', false],
    ['message',     'sendMedia',       'reciprocal', false, 'externalId', false],
    ['message',     'sendTemplate',    'reciprocal', false, 'externalId', false],
    ['message',     'sendInteractive', 'reciprocal', false, 'externalId', false],
    ['media',       'get',             'outbound',   true,  'externalId', false],
    ['trigger',     'webhook',         'inbound',    false, 'insertOnly', true ],
  ])('%s:%s matches backend matrix', (resource, operation, contract, needsIdentity, identityKind, batchInbound) => {
    const ui = whatsappUIAdapter.actionProfile?.(resource, operation);
    expect(ui).toBeTruthy();
    expect(ui?.service).toBe('whatsapp');
    expect(ui?.contract).toBe(contract);
    expect(ui?.needsIdentity).toBe(needsIdentity);
    expect(ui?.identityKind).toBe(identityKind);
    expect(ui?.batchInbound).toBe(batchInbound);

    const backend = whatsappHandshakeAdapter.actionProfile(resource, operation);
    expect(ui?.contract).toBe(backend.contract);
    expect(ui?.needsIdentity).toBe(backend.needsIdentity);
    expect(ui?.identityKind).toBe(backend.identityKind);
    expect(ui?.batchInbound).toBe(backend.batchInbound);
    expect(ui?.hasInbound).toBe(backend.hasInbound);
    expect(ui?.hasOutbound).toBe(backend.hasOutbound);
  });

  it('returns null on unknown op', () => {
    expect(whatsappUIAdapter.actionProfile?.('foo', 'bar')).toBeNull();
  });

  it('staticResponseFields includes _externalId for send ops', () => {
    for (const op of ['send', 'sendMedia', 'sendTemplate', 'sendInteractive']) {
      const profile = whatsappUIAdapter.actionProfile?.('message', op);
      expect(profile?.staticResponseFields).toContain('_externalId');
      expect(profile?.staticResponseFields).toContain('wamid');
    }
  });

  it('staticResponseFields includes webhook flatten fields for trigger', () => {
    const profile = whatsappUIAdapter.actionProfile?.('trigger', 'webhook');
    expect(profile?.staticResponseFields).toEqual(expect.arrayContaining([
      'field', 'eventType', 'entryId', 'phoneNumberId',
      'wamid', 'senderPhone', 'messageType', 'text', 'status', 'buttonPayload',
    ]));
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeField(over: Partial<WhatsAppFieldDescriptor>): WhatsAppFieldDescriptor {
  return {
    name:       over.name ?? 'field',
    nativeType: over.nativeType ?? 'whatsapp:Text',
    dataType:   over.dataType ?? 'Text',
    required:   over.required ?? false,
    enumValues: over.enumValues,
    maxLength:  over.maxLength,
    description: over.description,
  };
}

function makeStaticBinding(field: string, value: unknown): OutboundBinding {
  return {
    serviceField:      field,
    serviceNativeType: 'whatsapp:Text',
    required:          false,
    source: { kind: 'static', value },
  } as unknown as OutboundBinding;
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<WhatsAppSchemaData>;
}): HandshakeDraft {
  const resource  = over.resource  ?? 'message';
  const operation = over.operation ?? 'send';
  const schemaData: WhatsAppSchemaData = {
    resource:       over.schemaData?.resource ?? resource,
    operation:      over.schemaData?.operation ?? operation,
    fields:         over.schemaData?.fields ?? [],
    requiredFields: over.schemaData?.requiredFields ?? [],
    ...(over.schemaData?.opDescriptor !== undefined ? { opDescriptor: over.schemaData.opDescriptor } : {}),
    ...(over.schemaData?.wabaInfo !== undefined ? { wabaInfo: over.schemaData.wabaInfo } : {}),
  };
  return {
    service:               'whatsapp',
    resource,
    operation,
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'none' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'whatsapp',
      version: 'cloud-api-v18',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

const SEND_FIELDS: WhatsAppFieldDescriptor[] = [
  makeField({ name: 'phoneNumberId', nativeType: 'whatsapp:PhoneNumberId', dataType: 'PhoneNumberId', required: true }),
  makeField({ name: 'to', nativeType: 'whatsapp:RecipientPhoneE164', dataType: 'RecipientPhoneE164', required: true }),
  makeField({ name: 'messageType', nativeType: 'whatsapp:MessageType', dataType: 'MessageType', required: true,
    enumValues: ['text', 'location', 'contacts'] }),
  makeField({ name: 'textBody', nativeType: 'whatsapp:Text', dataType: 'Text', required: false, maxLength: 4096 }),
];

const SEND_MEDIA_FIELDS: WhatsAppFieldDescriptor[] = [
  makeField({ name: 'phoneNumberId', nativeType: 'whatsapp:PhoneNumberId', dataType: 'PhoneNumberId', required: true }),
  makeField({ name: 'to', nativeType: 'whatsapp:RecipientPhoneE164', dataType: 'RecipientPhoneE164', required: true }),
  makeField({ name: 'mediaType', nativeType: 'whatsapp:MediaType', dataType: 'MediaType', required: true,
    enumValues: ['image', 'audio', 'video', 'document'] }),
  makeField({ name: 'mediaSource', nativeType: 'whatsapp:MediaSource', dataType: 'MediaSource', required: true,
    enumValues: ['link', 'id'] }),
  makeField({ name: 'mediaLink', nativeType: 'whatsapp:MediaLink', dataType: 'MediaLink', required: false }),
  makeField({ name: 'mediaId', nativeType: 'whatsapp:MediaId', dataType: 'MediaId', required: false }),
  makeField({ name: 'caption', nativeType: 'whatsapp:Caption', dataType: 'Caption', required: false, maxLength: 1024 }),
];

const SEND_TEMPLATE_FIELDS: WhatsAppFieldDescriptor[] = [
  makeField({ name: 'phoneNumberId', nativeType: 'whatsapp:PhoneNumberId', dataType: 'PhoneNumberId', required: true }),
  makeField({ name: 'to', nativeType: 'whatsapp:RecipientPhoneE164', dataType: 'RecipientPhoneE164', required: true }),
  makeField({ name: 'templateName', nativeType: 'whatsapp:TemplateName', dataType: 'TemplateName', required: true, maxLength: 512 }),
  makeField({ name: 'languageCode', nativeType: 'whatsapp:TemplateLanguage', dataType: 'TemplateLanguage', required: true }),
  makeField({ name: 'components', nativeType: 'whatsapp:TemplateComponent', dataType: 'TemplateComponent', required: false }),
];

const SEND_INTERACTIVE_FIELDS: WhatsAppFieldDescriptor[] = [
  makeField({ name: 'phoneNumberId', nativeType: 'whatsapp:PhoneNumberId', dataType: 'PhoneNumberId', required: true }),
  makeField({ name: 'to', nativeType: 'whatsapp:RecipientPhoneE164', dataType: 'RecipientPhoneE164', required: true }),
  makeField({ name: 'interactiveType', nativeType: 'whatsapp:InteractiveType', dataType: 'InteractiveType', required: true,
    enumValues: ['button', 'list'] }),
  makeField({ name: 'body', nativeType: 'whatsapp:InteractiveBody', dataType: 'InteractiveBody', required: true, maxLength: 1024 }),
  makeField({ name: 'buttons', nativeType: 'whatsapp:InteractiveButton', dataType: 'InteractiveButton', required: false }),
  makeField({ name: 'sections', nativeType: 'whatsapp:InteractiveListSection', dataType: 'InteractiveListSection', required: false }),
  makeField({ name: 'listButtonText', nativeType: 'whatsapp:Text', dataType: 'Text', required: false, maxLength: 20 }),
];

const MEDIA_GET_FIELDS: WhatsAppFieldDescriptor[] = [
  makeField({ name: 'mediaId', nativeType: 'whatsapp:MediaId', dataType: 'MediaId', required: true }),
];

// ──────────────────────────────────────────────────────────────────
// Rule 1: media:get requires externalId identity
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 1: media:get requires externalId identity', () => {
  it('emits error when identity.kind=none', () => {
    const draft = makeDraft({
      resource: 'media', operation: 'get',
      identity: { kind: 'none' },
      schemaData: { fields: MEDIA_GET_FIELDS, requiredFields: ['mediaId'] },
    });
    const issues = validateWhatsAppBody(draft);
    const id = issues.find((i) => i.code === 'invalid_identity');
    expect(id).toBeDefined();
    expect(id?.severity).toBe('error');
    expect(id?.message).toMatch(/externalId identity/);
  });

  it('passes when identity.kind=externalId', () => {
    const draft = makeDraft({
      resource: 'media', operation: 'get',
      identity: { kind: 'externalId', value: 'media-12345' } as any,
      schemaData: { fields: MEDIA_GET_FIELDS, requiredFields: ['mediaId'] },
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.code === 'invalid_identity')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 2: drift detection (camelCase strict)', () => {
  it('warns when binding references unknown field', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [
        makeStaticBinding('typoField', 'x'),
        makeStaticBinding('phoneNumberId', '987'),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    const drift = issues.find((i) => i.code === 'unknown_service_field');
    expect(drift).toBeDefined();
    expect(drift?.severity).toBe('warning');
    expect(drift?.message).toMatch(/typoField/);
  });

  it('exempts adapter system fields (resource/operation/useExactFieldNames/mediaType/etc)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [
        makeStaticBinding('resource', 'message'),
        makeStaticBinding('operation', 'send'),
        makeStaticBinding('useExactFieldNames', true),
        makeStaticBinding('mediaType', 'image'),
        makeStaticBinding('phoneNumberId', '987'),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.code === 'unknown_service_field')).toBeUndefined();
  });

  it('skips drift check when fields list empty (no schema discovered)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: [] },
      outbound: [makeStaticBinding('typoField', 'x')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.code === 'unknown_service_field')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: messageType enum validation (rejects media variants)
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 3: messageType enum (rejects media)', () => {
  it.each(['image', 'audio', 'video', 'document'])('rejects messageType=%s suggesting sendMedia', (mt) => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('messageType', mt)],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) =>
      i.path === '$.outbound.messageType' && i.code === 'invalid_binding_source',
    );
    expect(err).toBeDefined();
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/Use message:sendMedia/);
  });

  it.each(['text', 'location', 'contacts'])('accepts messageType=%s', (mt) => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('messageType', mt)],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.messageType')).toBeUndefined();
  });

  it('rejects messageType=unknown', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('messageType', 'video_call')],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.messageType');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/Allowed: text, location, contacts/);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: mediaType + mediaSource enum validation (sendMedia)
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 4: sendMedia mediaType + mediaSource', () => {
  it('errors when mediaType missing', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeStaticBinding('phoneNumberId', '987'),
        makeStaticBinding('to', '+15555550100'),
        makeStaticBinding('mediaSource', 'link'),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) =>
      i.path === '$.outbound.mediaType' && i.code === 'missing_required_outbound',
    );
    expect(err).toBeDefined();
    expect(err?.severity).toBe('error');
  });

  it('errors when mediaSource missing', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [makeStaticBinding('mediaType', 'image')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.mediaSource')).toBeDefined();
  });

  it('errors on invalid mediaType static value', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeStaticBinding('mediaType', 'sticker'),
        makeStaticBinding('mediaSource', 'link'),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) =>
      i.path === '$.outbound.mediaType' && i.code === 'invalid_binding_source',
    );
    expect(err?.severity).toBe('error');
  });

  it('errors on invalid mediaSource static value', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeStaticBinding('mediaType', 'image'),
        makeStaticBinding('mediaSource', 'binary'),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) =>
      i.path === '$.outbound.mediaSource' && i.code === 'invalid_binding_source',
    );
    expect(err?.severity).toBe('error');
  });

  it('passes with valid mediaType + mediaSource', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [
        makeStaticBinding('phoneNumberId', '987'),
        makeStaticBinding('to', '+15555550100'),
        makeStaticBinding('mediaType', 'image'),
        makeStaticBinding('mediaSource', 'link'),
        makeStaticBinding('mediaLink', 'https://x'),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.filter((i) =>
      i.path === '$.outbound.mediaType' || i.path === '$.outbound.mediaSource'
    )).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: interactiveType enum validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 5: interactiveType enum', () => {
  it('errors when interactiveType missing', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [makeStaticBinding('to', '+15555550100')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.interactiveType' && i.code === 'missing_required_outbound',
    )).toBeDefined();
  });

  it.each(['button', 'list'])('accepts interactiveType=%s', (it) => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [makeStaticBinding('interactiveType', it)],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.interactiveType' && i.code === 'invalid_binding_source',
    )).toBeUndefined();
  });

  it('rejects unknown interactiveType', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [makeStaticBinding('interactiveType', 'flow')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.interactiveType' && i.code === 'invalid_binding_source',
    )?.severity).toBe('error');
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: text/caption/template-name length warnings
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 6: text/caption length caps', () => {
  it('errors when textBody static value exceeds 4096', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('textBody', 'a'.repeat(4097))],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.textBody');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/exceeds Cloud API cap/);
  });

  it('errors when caption exceeds 1024', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [makeStaticBinding('caption', 'b'.repeat(1025))],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.caption')?.severity).toBe('error');
  });

  it('errors when templateName exceeds 512', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendTemplate',
      schemaData: { fields: SEND_TEMPLATE_FIELDS },
      outbound: [makeStaticBinding('templateName', 'a'.repeat(513))],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.templateName')?.severity).toBe('error');
  });

  it('passes when within cap', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('textBody', 'short')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.textBody')).toBeUndefined();
  });

  it('skips length check on non-static binding sources', () => {
    const dynamicBinding: OutboundBinding = {
      serviceField:      'textBody',
      serviceNativeType: 'whatsapp:Text',
      required:          false,
      source: { kind: 'dynamic', expression: 'input.body' },
    } as unknown as OutboundBinding;
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [dynamicBinding],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.textBody')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: E.164 recipient phone validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 7: E.164 recipient phone', () => {
  it.each(['+15555550100', '15555550100', '+447911123456'])('accepts E.164 "%s"', (phone) => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('to', phone)],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.to')).toBeUndefined();
  });

  it.each([
    '0123456789',         // leading zero
    '+1 555-555-0100',    // formatted
    '+1(555)555-0100',    // parens
    '+12345',             // too short
    'not-a-phone',
  ])('rejects "%s"', (phone) => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('to', phone)],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.to');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/E\.164/);
  });

  it('skips when to binding is dynamic (runtime resolution)', () => {
    const dynamicBinding: OutboundBinding = {
      serviceField:      'to',
      serviceNativeType: 'whatsapp:RecipientPhoneE164',
      required:          true,
      source: { kind: 'dynamic', expression: 'input.recipient' },
    } as unknown as OutboundBinding;
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [dynamicBinding],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.to')).toBeUndefined();
  });

  it('skips empty/whitespace-only static value', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('to', '')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.to')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 8: Template component shape validation
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 8: template components shape', () => {
  it('reports invalid component type', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendTemplate',
      schemaData: { fields: SEND_TEMPLATE_FIELDS },
      outbound: [makeStaticBinding('components', [{ type: 'unknownType' }])],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.components[0]');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/component\.type must be one of/);
  });

  it('parses string-encoded JSON before validating', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendTemplate',
      schemaData: { fields: SEND_TEMPLATE_FIELDS },
      outbound: [makeStaticBinding('components',
        JSON.stringify([{ type: 'body', parameters: [{ type: 'text', text: 'a'.repeat(2000) }] }]),
      )],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) =>
      i.path === '$.outbound.components[0]' && i.message.includes('exceeds')
    );
    expect(err?.severity).toBe('error');
  });

  it('errors when components static value is malformed JSON string', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendTemplate',
      schemaData: { fields: SEND_TEMPLATE_FIELDS },
      outbound: [makeStaticBinding('components', '{not-json')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.components' && i.message.includes('not valid JSON'),
    )?.severity).toBe('error');
  });

  it('passes for clean components array', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendTemplate',
      schemaData: { fields: SEND_TEMPLATE_FIELDS },
      outbound: [makeStaticBinding('components', [
        { type: 'body', parameters: [{ type: 'text', text: 'John' }] },
      ])],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.filter((i) => i.path?.startsWith('$.outbound.components'))).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 9: Unsafe chars detection
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 9: unsafe chars (control / bidi-override)', () => {
  it('warns on textBody with NUL char', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('textBody', 'hello\x00world')],
    });
    const issues = validateWhatsAppBody(draft);
    const w = issues.find((i) =>
      i.path === '$.outbound.textBody' && i.message.includes('control or bidi-override'),
    );
    expect(w?.severity).toBe('warning');
  });

  it('warns on caption with bidi-override', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendMedia',
      schemaData: { fields: SEND_MEDIA_FIELDS },
      outbound: [makeStaticBinding('caption', 'normal‮evil')],
    });
    const issues = validateWhatsAppBody(draft);
    const w = issues.find((i) => i.path === '$.outbound.caption');
    expect(w?.severity).toBe('warning');
  });

  it('warns on InteractiveBody with control char', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [makeStaticBinding('body', 'hi\x07there')],
    });
    const issues = validateWhatsAppBody(draft);
    const w = issues.find((i) => i.path === '$.outbound.body');
    expect(w?.severity).toBe('warning');
  });

  it('does NOT warn on clean text', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: { fields: SEND_FIELDS },
      outbound: [makeStaticBinding('textBody', 'Hello, World!')],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) =>
      i.path === '$.outbound.textBody' && i.message.includes('control'),
    )).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 10: Interactive caps (>3 buttons / >10 sections)
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 10: interactive caps', () => {
  it('errors on >3 buttons (static array)', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [
        makeStaticBinding('interactiveType', 'button'),
        makeStaticBinding('buttons', [
          { type: 'reply', reply: { id: 'a', title: 'A' } },
          { type: 'reply', reply: { id: 'b', title: 'B' } },
          { type: 'reply', reply: { id: 'c', title: 'C' } },
          { type: 'reply', reply: { id: 'd', title: 'D' } },
        ]),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    const err = issues.find((i) => i.path === '$.outbound.buttons');
    expect(err?.severity).toBe('error');
    expect(err?.message).toMatch(/caps at 3/);
  });

  it('errors on >3 buttons (string-encoded JSON)', () => {
    const buttons = Array.from({ length: 4 }, (_, i) => ({
      type: 'reply', reply: { id: String(i), title: `B${i}` },
    }));
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [makeStaticBinding('buttons', JSON.stringify(buttons))],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.buttons')?.severity).toBe('error');
  });

  it('errors on >10 sections', () => {
    const sections = Array.from({ length: 11 }, (_, i) => ({
      title: `S${i}`, rows: [],
    }));
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [
        makeStaticBinding('interactiveType', 'list'),
        makeStaticBinding('sections', sections),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.sections')?.severity).toBe('error');
  });

  it('passes when within caps', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'sendInteractive',
      schemaData: { fields: SEND_INTERACTIVE_FIELDS },
      outbound: [
        makeStaticBinding('interactiveType', 'button'),
        makeStaticBinding('buttons', [
          { type: 'reply', reply: { id: 'a', title: 'A' } },
        ]),
      ],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) => i.path === '$.outbound.buttons')).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 11: missing required fields warning
// ──────────────────────────────────────────────────────────────────

describe('validateBody Rule 11: missing required fields', () => {
  it('warns when required field not bound', () => {
    const draft = makeDraft({
      resource: 'message', operation: 'send',
      schemaData: {
        fields: SEND_FIELDS,
        requiredFields: ['phoneNumberId', 'to', 'messageType'],
      },
      outbound: [makeStaticBinding('phoneNumberId', '987')],
    });
    const issues = validateWhatsAppBody(draft);
    const missing = issues.filter((i) => i.code === 'missing_required_outbound');
    expect(missing.length).toBeGreaterThanOrEqual(2);
    expect(missing.map((i) => i.message).join(' ')).toMatch(/'to'/);
    expect(missing.map((i) => i.message).join(' ')).toMatch(/'messageType'/);
  });

  it('exempts mediaId when media:get and identity provides it', () => {
    const draft = makeDraft({
      resource: 'media', operation: 'get',
      identity: { kind: 'externalId', value: 'media-1' } as any,
      schemaData: {
        fields: MEDIA_GET_FIELDS,
        requiredFields: ['mediaId'],
      },
      outbound: [],
    });
    const issues = validateWhatsAppBody(draft);
    expect(issues.find((i) =>
      i.code === 'missing_required_outbound' && i.message.includes('mediaId'),
    )).toBeUndefined();
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — non-handshake ops
// ──────────────────────────────────────────────────────────────────

describe('validateBody — non-handshake ops short-circuit', () => {
  it('returns [] for media:upload (governed)', () => {
    const draft = makeDraft({
      resource: 'media', operation: 'upload',
      schemaData: { fields: [] },
    });
    expect(validateWhatsAppBody(draft)).toEqual([]);
  });

  it('returns [] for unknown resource', () => {
    const draft = makeDraft({
      resource: 'foo', operation: 'send',
      schemaData: { fields: [] },
    });
    expect(validateWhatsAppBody(draft)).toEqual([]);
  });
});
