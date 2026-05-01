// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/whatsapp.test.ts — Fase 28.2
//
// Test suite covers:
//   · discoverSchema happy path (5 ops + trigger) + WABA preflight
//     spoof detection
//   · actionProfile dispatch (6 keys; throws on unknown)
//   · nativeTypeToCanonical / canonicalToNativeType / isWritable / nativeTypes
//   · assembleRequest per-op:
//       - message:send (text/location/contacts) + media-type rejection
//       - message:sendMedia (4 collapsed types × 2 sources, caption rules,
//         filename document-only)
//       - message:sendTemplate (component sanitization + validation)
//       - message:sendInteractive (button/list with caps + footer/header)
//       - media:get (identity locator)
//       - trigger:webhook (assembler sentinel)
//   · parseResponse per-op:
//       - sendResponse parser captures WAMID + wa_id + messaging_product
//       - mediaGet parser flat surface
//       - parseWebhookUpdate flat-array semantics (incoming + status +
//         multi-entry + multi-changes + non-messages fields)
//   · validateOutboundBindingForWhatsApp (UnknownNativeTypeError +
//     UnsafeSerializationError)
//   · Auto-registration in barrel
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  discriminateMessageEvent,
  discriminateUpdate,
  parseWebhookUpdate,
  sanitizeTemplateComponents,
  whatsappHandshakeAdapter,
  whatsappIdentityKindFor,
} from './whatsapp';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AssembleRequestInput,
} from './types';
import type { WhatsAppSchemaData } from '../types';

const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

const FAKE_CREDS = {
  accessToken:       'EAA-fake-token',
  businessAccountId: '123456789012345',
  phoneNumberId:     '987654321098765',
  appSecret:         'app-secret-x',
};

// Build a snapshot post-discoverSchema for the assembleRequest tests
function snapshotFor(opName: string): WhatsAppSchemaData {
  const [resource, operation] = opName.split(':');
  globalThis.fetch = vi.fn(async () => makeRes({
    status: 200,
    body: { id: '123456789012345', name: 'Acme Corp' },
  })) as any;
  let snapshot: any = null;
  // Synchronously build via discoverSchema (returns Promise — handle in test)
  return {
    resource: resource!,
    operation: operation!,
    opDescriptor: undefined,
    fields: undefined,
    requiredFields: undefined,
    wabaInfo: undefined,
  } as WhatsAppSchemaData;
}

async function discover(opName: string): Promise<WhatsAppSchemaData> {
  const [resource, operation] = opName.split(':');
  globalThis.fetch = vi.fn(async () => makeRes({
    status: 200,
    body: { id: '123456789012345', name: 'Acme Corp' },
  })) as any;
  const snapshot = await whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, {
    resource: resource!, operation: operation!,
  } as any);
  return snapshot.serviceData!;
}

function profileFor(opName: string): ActionProfile {
  const [resource, operation] = opName.split(':');
  return whatsappHandshakeAdapter.actionProfile(resource!, operation!);
}

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema — happy path', () => {
  it.each([
    'message:send',
    'message:sendMedia',
    'message:sendTemplate',
    'message:sendInteractive',
    'media:get',
    'trigger:webhook',
  ])('returns schema snapshot for "%s"', async (op) => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: { id: '123456789012345', name: 'Acme Corp' },
    })) as any;
    const [resource, operation] = op.split(':');
    const snap = await whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: resource!, operation: operation!,
    } as any);
    expect(snap.service).toBe('whatsapp');
    expect(snap.version).toBe('cloud-api-v18');
    expect(snap.serviceData?.resource).toBe(resource);
    expect(snap.serviceData?.operation).toBe(operation);
    expect(snap.serviceData?.fields?.length).toBeGreaterThan(0);
  });

  it('attaches wabaInfo from getWABA preflight', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: {
        id: '123456789012345', name: 'Acme Corp',
        timezone_id: '7', message_template_namespace: 'ns-abc',
      },
    })) as any;
    const snap = await whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'message', operation: 'send',
    } as any);
    expect(snap.serviceData?.wabaInfo).toMatchObject({
      id:                          '123456789012345',
      name:                        'Acme Corp',
      timezone_id:                 '7',
      message_template_namespace:  'ns-abc',
    });
  });

  it('field descriptors carry nativeType + dataType + maxLength', async () => {
    const data = await discover('message:send');
    const text = data.fields!.find((f) => f.name === 'textBody');
    expect(text?.nativeType).toBe('whatsapp:Text');
    expect(text?.dataType).toBe('Text');
    expect(text?.maxLength).toBe(4096);
  });
});

describe('discoverSchema — failure modes', () => {
  it('throws on missing resource', async () => {
    await expect(
      whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: '', operation: 'send' } as any),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('throws on missing operation', async () => {
    await expect(
      whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'message', operation: '' } as any),
    ).rejects.toBeInstanceOf(SchemaDiscoveryError);
  });

  it('throws on unsupported op', async () => {
    await expect(
      whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'media', operation: 'upload' } as any),
    ).rejects.toThrow(/unsupported operation/);
  });

  it('throws on missing accessToken', async () => {
    await expect(
      whatsappHandshakeAdapter.discoverSchema({ businessAccountId: '123' }, { resource: 'message', operation: 'send' } as any),
    ).rejects.toThrow(/accessToken credential is required/);
  });

  it('throws on missing businessAccountId', async () => {
    await expect(
      whatsappHandshakeAdapter.discoverSchema({ accessToken: 'AT' }, { resource: 'message', operation: 'send' } as any),
    ).rejects.toThrow(/businessAccountId credential is required/);
  });

  it('throws on businessAccountId format invalid', async () => {
    await expect(
      whatsappHandshakeAdapter.discoverSchema(
        { accessToken: 'AT', businessAccountId: 'abc' },
        { resource: 'message', operation: 'send' } as any,
      ),
    ).rejects.toThrow(/businessAccountId format invalid/);
  });

  it('wraps WABA spoof mismatch in SchemaDiscoveryError', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: { id: '999999999999999', name: 'Spoofed' },
    })) as any;
    await expect(
      whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'message', operation: 'send' } as any),
    ).rejects.toMatchObject({
      name: 'SchemaDiscoveryError',
      message: expect.stringMatching(/cross-tenant|mismatch/i),
    });
  });

  it('wraps Meta API error in SchemaDiscoveryError', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { error: { message: 'Invalid token', code: 190, type: 'OAuthException' } },
    })) as any;
    await expect(
      whatsappHandshakeAdapter.discoverSchema(FAKE_CREDS, { resource: 'message', operation: 'send' } as any),
    ).rejects.toThrow(/Invalid token/);
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile', () => {
  it.each([
    ['message',     'send',            'reciprocal', false, 'externalId', false],
    ['message',     'sendMedia',       'reciprocal', false, 'externalId', false],
    ['message',     'sendTemplate',    'reciprocal', false, 'externalId', false],
    ['message',     'sendInteractive', 'reciprocal', false, 'externalId', false],
    ['media',       'get',             'outbound',   true,  'externalId', false],
    ['trigger',     'webhook',         'inbound',    false, 'insertOnly', true ],
  ])('%s:%s → contract=%s needs=%s id=%s batch=%s', (resource, operation, contract, needsIdentity, identityKind, batchInbound) => {
    const profile = whatsappHandshakeAdapter.actionProfile(resource, operation);
    expect(profile.service).toBe('whatsapp');
    expect(profile.contract).toBe(contract);
    expect(profile.needsIdentity).toBe(needsIdentity);
    expect(profile.identityKind).toBe(identityKind);
    expect(profile.batchInbound).toBe(batchInbound);
  });

  it('throws UnsupportedOperationError on unknown op', () => {
    expect(() => whatsappHandshakeAdapter.actionProfile('foo', 'bar'))
      .toThrow(UnsupportedOperationError);
  });

  it('whatsappIdentityKindFor exposes the kind', () => {
    expect(whatsappIdentityKindFor('message', 'send')).toBe('externalId');
    expect(whatsappIdentityKindFor('trigger', 'webhook')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// Native type catalog
// ════════════════════════════════════════════════════════════════════

describe('nativeTypes', () => {
  it('returns 29 entries', () => {
    expect(whatsappHandshakeAdapter.nativeTypes()).toHaveLength(29);
  });

  it('every entry has writable + systemField flags', () => {
    for (const m of whatsappHandshakeAdapter.nativeTypes()) {
      expect(m.writable).toBe(true);
      expect(typeof m.systemField).toBe('boolean');
    }
  });

  it('System types are flagged systemField=true', () => {
    const types = whatsappHandshakeAdapter.nativeTypes();
    expect(types.find((t) => t.nativeType === 'whatsapp:Method')?.systemField).toBe(true);
    expect(types.find((t) => t.nativeType === 'whatsapp:WABAId')?.systemField).toBe(true);
    expect(types.find((t) => t.nativeType === 'whatsapp:Limit')?.systemField).toBe(true);
  });

  it('non-system types are systemField=false', () => {
    const types = whatsappHandshakeAdapter.nativeTypes();
    expect(types.find((t) => t.nativeType === 'whatsapp:Text')?.systemField).toBe(false);
    expect(types.find((t) => t.nativeType === 'whatsapp:RecipientPhoneE164')?.systemField).toBe(false);
  });

  it('nativeTypeToCanonical resolves correctly', () => {
    expect(whatsappHandshakeAdapter.nativeTypeToCanonical('whatsapp:Text')).toBe('Text');
    expect(whatsappHandshakeAdapter.nativeTypeToCanonical('whatsapp:Latitude')).toBe('Double');
    expect(whatsappHandshakeAdapter.nativeTypeToCanonical('whatsapp:MediaLink')).toBe('URL');
    expect(whatsappHandshakeAdapter.nativeTypeToCanonical('whatsapp:Bool')).toBe('Boolean');
  });

  it('nativeTypeToCanonical returns null for unknown', () => {
    expect(whatsappHandshakeAdapter.nativeTypeToCanonical('unknown:type')).toBeNull();
  });

  it('canonicalToNativeType preferences', () => {
    expect(whatsappHandshakeAdapter.canonicalToNativeType('Text')).toBe('whatsapp:Text');
    expect(whatsappHandshakeAdapter.canonicalToNativeType('URL')).toBe('whatsapp:MediaLink');
    expect(whatsappHandshakeAdapter.canonicalToNativeType('Boolean')).toBe('whatsapp:Bool');
  });

  it('isWritable flips on/off correctly', () => {
    expect(whatsappHandshakeAdapter.isWritable('whatsapp:Text')).toBe(true);
    expect(whatsappHandshakeAdapter.isWritable('whatsapp:WABAId')).toBe(true); // system but writable
    expect(whatsappHandshakeAdapter.isWritable('unknown:type')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateOutboundBindingForWhatsApp (via assembleRequest)
// ════════════════════════════════════════════════════════════════════

describe('outbound binding validation', () => {
  it('throws UnknownNativeTypeError on unknown native type', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { textBody: 'hi' },
      outboundBindings:      [{ serviceField: 'textBody', serviceNativeType: 'whatsapp:Bogus', required: true }],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError when array given to text-class type', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { textBody: ['array', 'value'] },
      outboundBindings:      [{ serviceField: 'textBody', serviceNativeType: 'whatsapp:Text', required: true }],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(UnsafeSerializationError);
  });

  it('allows objects on Composite types (TemplateComponent etc.)', async () => {
    const data = await discover('message:sendTemplate');
    const profile = profileFor('message:sendTemplate');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987654321098765',
        to:            '+15555550100',
        templateName:  'order_confirm',
        languageCode:  'en_US',
        components:    [{ type: 'body', parameters: [{ type: 'text', text: 'X' }] }],
      },
      outboundBindings:      [
        { serviceField: 'components', serviceNativeType: 'whatsapp:TemplateComponent', required: false },
      ],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:send (polymorphic text/location/contacts)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:send (text)', () => {
  it('builds Cloud API envelope with text type', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987654321098765',
        to:            '+15555550100',
        messageType:   'text',
        textBody:      'Hello!',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.resource).toBe('message');
    expect(out.operation).toBe('send');
    expect(out.phoneNumberId).toBe('987654321098765');
    expect(out.useExactFieldNames).toBe(true);
    expect((out.metaBody as any)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type:    'individual',
      to:                '+15555550100',
      type:              'text',
      text:              { body: 'Hello!', preview_url: false },
    });
  });

  it('previewUrl=true forwards correctly', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987654321098765',
        to:            '+15555550100',
        messageType:   'text',
        textBody:      'Check https://example.com',
        previewUrl:    true,
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).text.preview_url).toBe(true);
  });

  it('throws when messageType=image/audio/video/document (forwarded to sendMedia)', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    for (const t of ['image', 'audio', 'video', 'document']) {
      expect(() => whatsappHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
        resolvedOutbound:      {
          phoneNumberId: '987654321098765',
          to:            '+15555550100',
          messageType:   t,
        },
        outboundBindings:      [],
        identity:              { kind: 'externalId', value: '' },
        profile,
      } as unknown as AssembleRequestInput)).toThrow(/use message:sendMedia/);
    }
  });

  it('throws when messageType missing or unknown', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { phoneNumberId: '987', to: '+15555550100' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/messageType is required/);
  });

  it('throws when phoneNumberId missing', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { to: '+15555550100', messageType: 'text', textBody: 'x' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/phoneNumberId is required/);
  });

  it('throws when recipient invalid E.164', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { phoneNumberId: '987', to: 'not-a-phone', messageType: 'text', textBody: 'x' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/E\.164/);
  });

  it('throws when text missing for text type', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { phoneNumberId: '987', to: '+15555550100', messageType: 'text' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/textBody is required/);
  });
});

describe('assembleRequest — message:send (location)', () => {
  it('builds location envelope with name + address', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        messageType:   'location',
        latitude:      40.75, longitude: -73.99,
        locationName:  'HQ', locationAddress: '350 5th Ave',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).location).toEqual({
      latitude: 40.75, longitude: -73.99, name: 'HQ', address: '350 5th Ave',
    });
  });

  it('throws when lat/lng missing', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        messageType:   'location', latitude: 40.75 /* no longitude */,
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/latitude \+ longitude/);
  });
});

describe('assembleRequest — message:send (contacts)', () => {
  it('forwards contacts array', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        messageType:   'contacts',
        contacts:      [{ name: { formatted_name: 'John' }, phones: [{ phone: '+1' }] }],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).contacts).toEqual([
      { name: { formatted_name: 'John' }, phones: [{ phone: '+1' }] },
    ]);
  });

  it('throws when contacts empty', async () => {
    const data = await discover('message:send');
    const profile = profileFor('message:send');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100', messageType: 'contacts', contacts: [],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/contacts array is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:sendMedia (collapsed dispatch)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:sendMedia', () => {
  it.each([
    ['image',    'link', { mediaLink: 'https://example.com/x.jpg' }, 'image',    { link: 'https://example.com/x.jpg' }],
    ['audio',    'link', { mediaLink: 'https://example.com/x.mp3' }, 'audio',    { link: 'https://example.com/x.mp3' }],
    ['video',    'id',   { mediaId:   'media-abc-123_456' },         'video',    { id:   'media-abc-123_456' }],
    ['document', 'id',   { mediaId:   'media-doc-123_456' },         'document', { id:   'media-doc-123_456' }],
  ])('mediaType=%s mediaSource=%s builds correctly', async (mediaType, mediaSource, sourceField, expectedKey, expectedSub) => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType, mediaSource, ...sourceField,
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.mediaType).toBe(mediaType);
    expect((out.metaBody as any)[expectedKey]).toEqual(expectedSub);
    expect((out.metaBody as any).type).toBe(mediaType);
  });

  it('caption added for image/video/document; rejected for audio', async () => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');

    const ok = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'image', mediaSource: 'link', mediaLink: 'https://x', caption: 'A caption',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((ok.metaBody as any).image.caption).toBe('A caption');

    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'audio', mediaSource: 'link', mediaLink: 'https://x.mp3', caption: 'no audio caption',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/caption not supported for audio/);
  });

  it('filename only on document mediaType', async () => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'document', mediaSource: 'id', mediaId: 'media-doc-1234567', filename: 'report.pdf',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).document.filename).toBe('report.pdf');
  });

  it('throws on invalid mediaType', async () => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'sticker', mediaSource: 'link', mediaLink: 'https://x',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/invalid or missing mediaType/);
  });

  it('throws on invalid mediaSource', async () => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'image', mediaSource: 'binary', mediaLink: 'https://x',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/mediaSource is required/);
  });

  it('throws when mediaLink missing for link source', async () => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'image', mediaSource: 'link',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/mediaLink is required/);
  });

  it('throws when mediaId missing for id source', async () => {
    const data = await discover('message:sendMedia');
    const profile = profileFor('message:sendMedia');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        mediaType: 'video', mediaSource: 'id',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/mediaId is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:sendTemplate
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:sendTemplate', () => {
  it('builds template envelope with name + language', async () => {
    const data = await discover('message:sendTemplate');
    const profile = profileFor('message:sendTemplate');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        templateName:  'order_confirmation', languageCode: 'es_ES',
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).template).toEqual({
      name: 'order_confirmation', language: { code: 'es_ES' },
    });
  });

  it('sanitizes components — strips control chars from text params', async () => {
    const data = await discover('message:sendTemplate');
    const profile = profileFor('message:sendTemplate');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        templateName:  'order_confirm', languageCode: 'en_US',
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'John\x00Doe' }] }],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).template.components[0].parameters[0].text).toBe('JohnDoe');
  });

  it('strips bidi-override chars from template params', async () => {
    const data = await discover('message:sendTemplate');
    const profile = profileFor('message:sendTemplate');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        templateName:  'order_confirm', languageCode: 'en_US',
        components: [{ type: 'body', parameters: [{ type: 'text', text: 'normal‮reversed' }] }],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).template.components[0].parameters[0].text).toBe('normalreversed');
  });

  it('throws when templateName missing', async () => {
    const data = await discover('message:sendTemplate');
    const profile = profileFor('message:sendTemplate');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { phoneNumberId: '987', to: '+15555550100', languageCode: 'en_US' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/templateName is required/);
  });

  it('throws when languageCode missing', async () => {
    const data = await discover('message:sendTemplate');
    const profile = profileFor('message:sendTemplate');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      { phoneNumberId: '987', to: '+15555550100', templateName: 'x' },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/languageCode is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:sendInteractive
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:sendInteractive', () => {
  it('builds button envelope with up to 3 buttons', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'button', body: 'Pick one',
        buttons: [
          { type: 'reply', reply: { id: 'a', title: 'A' } },
          { type: 'reply', reply: { id: 'b', title: 'B' } },
        ],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect(((out.metaBody as any).interactive.action.buttons as any[]).length).toBe(2);
    expect((out.metaBody as any).interactive.body.text).toBe('Pick one');
  });

  it('throws on > 3 buttons', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'button', body: 'Pick',
        buttons: Array.from({ length: 4 }, (_, i) => ({ type: 'reply', reply: { id: String(i), title: `B${i}` } })),
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/max 3 buttons/);
  });

  it('builds list envelope with sections + listButtonText', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'list', body: 'Pick from list',
        listButtonText: 'Open',
        sections: [
          { title: 'Section 1', rows: [{ id: 'r1', title: 'R1' }] },
        ],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).interactive.type).toBe('list');
    expect((out.metaBody as any).interactive.action.button).toBe('Open');
  });

  it('throws on > 10 sections', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'list', body: 'Pick',
        listButtonText: 'Open',
        sections: Array.from({ length: 11 }, (_, i) => ({ title: `S${i}`, rows: [] })),
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/max 10 sections/);
  });

  it('throws on missing listButtonText for list type', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'list', body: 'Pick',
        sections: [{ title: 'S1', rows: [] }],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/listButtonText is required/);
  });

  it('throws on missing body text', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'button',
        buttons: [{ type: 'reply', reply: { id: 'a', title: 'A' } }],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/body text is required/);
  });

  it('header text is wrapped into proper envelope', async () => {
    const data = await discover('message:sendInteractive');
    const profile = profileFor('message:sendInteractive');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {
        phoneNumberId: '987', to: '+15555550100',
        interactiveType: 'button', body: 'Pick',
        header: 'Header text',
        buttons: [{ type: 'reply', reply: { id: 'a', title: 'A' } }],
      },
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect((out.metaBody as any).interactive.header).toEqual({ type: 'text', text: 'Header text' });
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — media:get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — media:get', () => {
  it('uses identity locator', async () => {
    const data = await discover('media:get');
    const profile = profileFor('media:get');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {},
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: 'media-1234567890' },
      profile,
    } as unknown as AssembleRequestInput);
    expect(out.mediaId).toBe('media-1234567890');
  });

  it('throws on empty identity', async () => {
    const data = await discover('media:get');
    const profile = profileFor('media:get');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {},
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/mediaId.*empty/);
  });

  it('throws on non-externalId identity', async () => {
    const data = await discover('media:get');
    const profile = profileFor('media:get');
    expect(() => whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {},
      outboundBindings:      [],
      identity:              { kind: 'fieldMatch', fields: { id: 'x' } } as any,
      profile,
    } as unknown as AssembleRequestInput)).toThrow(/requires externalId identity/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — trigger:webhook (sentinel)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — trigger:webhook', () => {
  it('emits sentinel envelope', async () => {
    const data = await discover('trigger:webhook');
    const profile = profileFor('trigger:webhook');
    const out = whatsappHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: data as unknown as Record<string, unknown>,
      resolvedOutbound:      {},
      outboundBindings:      [],
      identity:              { kind: 'externalId', value: '' },
      profile,
    } as unknown as AssembleRequestInput);
    expect(out).toEqual({
      resource: 'trigger',
      operation: 'webhook',
      useExactFieldNames: true,
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — sendResponse parser (WAMID capture)
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — send (text/media/template/interactive)', () => {
  const sendResponse = {
    messaging_product: 'whatsapp',
    contacts: [{ input: '+15555550100', wa_id: '15555550100' }],
    messages: [{ id: 'wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=' }],
  };

  it.each([
    'message:send', 'message:sendMedia', 'message:sendTemplate', 'message:sendInteractive',
  ])('captures WAMID identity for %s', (op) => {
    const profile = profileFor(op);
    const items = whatsappHandshakeAdapter.parseResponse(sendResponse, profile);
    expect(items).toHaveLength(1);
    expect(items[0].identity).toEqual({ externalId: 'wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=' });
    expect(items[0].fields._externalId).toBe('wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=');
    expect(items[0].fields.wamid).toBe('wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=');
    expect(items[0].fields.wa_id).toBe('15555550100');
    expect(items[0].fields.input).toBe('+15555550100');
    expect(items[0].fields.messaging_product).toBe('whatsapp');
  });

  it('handles ExecuteResponse envelope wrapping', () => {
    const profile = profileFor('message:send');
    const items = whatsappHandshakeAdapter.parseResponse({ success: true, data: sendResponse }, profile);
    expect(items[0].identity).toEqual({ externalId: 'wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=' });
  });

  it('returns null identity when messages[] is empty', () => {
    const profile = profileFor('message:send');
    const items = whatsappHandshakeAdapter.parseResponse({ messaging_product: 'whatsapp', messages: [] }, profile);
    expect(items[0].identity).toBeNull();
  });

  it('returns empty list for null/undefined response', () => {
    const profile = profileFor('message:send');
    expect(whatsappHandshakeAdapter.parseResponse(null, profile)).toEqual([]);
    expect(whatsappHandshakeAdapter.parseResponse(undefined, profile)).toEqual([]);
  });

  it('returns empty list for envelope with null data', () => {
    const profile = profileFor('message:send');
    expect(whatsappHandshakeAdapter.parseResponse({ success: true, data: null }, profile)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — media:get parser
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — media:get', () => {
  it('flattens fields without identity', () => {
    const profile = profileFor('media:get');
    const items = whatsappHandshakeAdapter.parseResponse({
      url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments?token=x',
      mime_type: 'image/jpeg',
      sha256: 'abc',
      file_size: 1024,
      id: 'media-1234567890',
      messaging_product: 'whatsapp',
    }, profile);
    expect(items).toHaveLength(1);
    expect(items[0].identity).toBeNull();
    expect(items[0].fields.url).toContain('lookaside.fbsbx.com');
    expect(items[0].fields.mime_type).toBe('image/jpeg');
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — trigger:webhook (parseWebhookUpdate)
// ════════════════════════════════════════════════════════════════════

describe('parseWebhookUpdate', () => {
  it('flattens incoming text message → 1 ParsedResponseItem with senderPhone + text', () => {
    const items = parseWebhookUpdate({
      object: 'whatsapp_business_account',
      entry: [{
        id: 'WABA-123',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '+1...', phone_number_id: '987654321098765' },
            messages: [{
              id: 'wamid.X', from: '15555550100', type: 'text',
              text: { body: 'hello' }, timestamp: '1700000000',
            }],
          },
        }],
      }],
    });
    expect(items).toHaveLength(1);
    const f = items[0].fields;
    expect(f.field).toBe('messages');
    expect(f.eventType).toBe('incoming');
    expect(f.entryId).toBe('WABA-123');
    expect(f.phoneNumberId).toBe('987654321098765');
    expect(f.wamid).toBe('wamid.X');
    expect(f.senderPhone).toBe('15555550100');
    expect(f.messageType).toBe('text');
    expect(f.text).toBe('hello');
  });

  it('flattens status events → 1 ParsedResponseItem per status with status field', () => {
    const items = parseWebhookUpdate({
      entry: [{
        id: 'WABA-1',
        changes: [{
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { phone_number_id: '987' },
            statuses: [
              { id: 'wamid.A', status: 'sent',      recipient_id: '15555550100', timestamp: '1' },
              { id: 'wamid.A', status: 'delivered', recipient_id: '15555550100', timestamp: '2' },
              { id: 'wamid.A', status: 'read',      recipient_id: '15555550100', timestamp: '3' },
            ],
          },
        }],
      }],
    });
    expect(items).toHaveLength(3);
    expect(items[0].fields.status).toBe('sent');
    expect(items[1].fields.status).toBe('delivered');
    expect(items[2].fields.status).toBe('read');
    expect(items[0].fields.eventType).toBe('status');
  });

  it('captures interactive button_reply.id as buttonPayload', () => {
    const items = parseWebhookUpdate({
      entry: [{
        id: 'WABA',
        changes: [{
          field: 'messages',
          value: {
            metadata: { phone_number_id: '987' },
            messages: [{
              id: 'wamid.X', from: '15555550100', type: 'interactive',
              interactive: { type: 'button_reply', button_reply: { id: 'btn-yes', title: 'Yes' } },
            }],
          },
        }],
      }],
    });
    expect(items[0].fields.buttonPayload).toBe('btn-yes');
  });

  it('captures interactive list_reply.id as buttonPayload', () => {
    const items = parseWebhookUpdate({
      entry: [{
        id: 'WABA',
        changes: [{
          field: 'messages',
          value: {
            messages: [{
              id: 'wamid.X', from: '15555550100', type: 'interactive',
              interactive: { type: 'list_reply', list_reply: { id: 'list-row-3', title: 'Option 3' } },
            }],
          },
        }],
      }],
    });
    expect(items[0].fields.buttonPayload).toBe('list-row-3');
  });

  it('captures legacy button.payload (template button)', () => {
    const items = parseWebhookUpdate({
      entry: [{
        id: 'WABA',
        changes: [{
          field: 'messages',
          value: {
            messages: [{
              id: 'wamid.X', from: '15555550100', type: 'button',
              button: { text: 'CTA', payload: 'cta-payload-1' },
            }],
          },
        }],
      }],
    });
    expect(items[0].fields.buttonPayload).toBe('cta-payload-1');
  });

  it('handles non-messages fields (template status update)', () => {
    const items = parseWebhookUpdate({
      entry: [{
        id: 'WABA',
        changes: [{
          field: 'message_template_status_update',
          value: {
            event: 'APPROVED',
            message_template_id: '1234',
            message_template_name: 'order_confirm',
            message_template_language: 'en_US',
          },
        }],
      }],
    });
    expect(items).toHaveLength(1);
    expect(items[0].fields.field).toBe('message_template_status_update');
    expect(items[0].fields.event).toBe('APPROVED');
    expect(items[0].fields.message_template_name).toBe('order_confirm');
  });

  it('handles multiple entries × multiple changes (true batch)', () => {
    const items = parseWebhookUpdate({
      entry: [
        {
          id: 'WABA-1',
          changes: [
            { field: 'messages', value: { messages: [{ id: 'wamid.A', from: '+1', type: 'text', text: { body: 'hi' } }] } },
            { field: 'messages', value: { statuses: [{ id: 'wamid.B', status: 'sent', recipient_id: '+1' }] } },
          ],
        },
        {
          id: 'WABA-2',
          changes: [
            { field: 'phone_number_quality_update', value: { quality_score: 'GREEN' } },
          ],
        },
      ],
    });
    expect(items).toHaveLength(3);
    expect(items[0].fields.eventType).toBe('incoming');
    expect(items[1].fields.eventType).toBe('status');
    expect(items[2].fields.field).toBe('phone_number_quality_update');
  });

  it('returns [] for null/undefined/non-object', () => {
    expect(parseWebhookUpdate(null)).toEqual([]);
    expect(parseWebhookUpdate(undefined)).toEqual([]);
    expect(parseWebhookUpdate('string')).toEqual([]);
    expect(parseWebhookUpdate({})).toEqual([]);
    expect(parseWebhookUpdate({ entry: 'not-array' })).toEqual([]);
  });

  it('handles empty entries array', () => {
    expect(parseWebhookUpdate({ entry: [] })).toEqual([]);
  });

  it('handles entry without changes array', () => {
    expect(parseWebhookUpdate({ entry: [{ id: 'X' }] })).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// Re-exports + barrel registration
// ════════════════════════════════════════════════════════════════════

describe('module exports', () => {
  it('re-exports discriminator helpers from schema', () => {
    expect(typeof discriminateUpdate).toBe('function');
    expect(typeof discriminateMessageEvent).toBe('function');
    expect(typeof sanitizeTemplateComponents).toBe('function');
  });

  it('adapter is registered in barrel registry', async () => {
    // Importing the barrel triggers side-effect registration of all adapters
    const { getAdapter } = await import('./registry');
    await import('./index');
    const reg = getAdapter('whatsapp');
    expect(reg).toBeDefined();
    expect(reg?.service).toBe('whatsapp');
    expect(reg?.displayName).toBe('WhatsApp Business Cloud');
  });
});
