// ═══════════════════════════════════════════════════════════════════
// lib/handshake/adapters/telegram.test.ts — Fase 23.2
// ═══════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mock schema service antes del import del adapter — tests aislados.
vi.mock('@/lib/services/telegram/schema', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/services/telegram/schema')
  >('@/lib/services/telegram/schema');
  return {
    ...actual,
    getMe: vi.fn(),
  };
});

import {
  discriminateUpdate,
  escapeForParseMode,
  telegramHandshakeAdapter,
  telegramIdentityKindFor,
} from './telegram';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type ResolvedIdentity,
} from './types';
import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getMe,
  type TelegramBotInfo,
} from '@/lib/services/telegram/schema';

const mockGetMe = getMe as ReturnType<typeof vi.fn>;

const FAKE_TOKEN = '123456789:AAEhBP0av7ELfake_test_token_xyz_padding';
const FAKE_BOT_ID = 123456789;

const FAKE_CREDS: ServiceCredentials = { accessToken: FAKE_TOKEN };

const FAKE_BOT_INFO: TelegramBotInfo = {
  id: FAKE_BOT_ID,
  is_bot: true,
  first_name: 'Test Bot',
  username: 'testbot',
};

beforeEach(() => {
  mockGetMe.mockReset();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('telegramHandshakeAdapter — metadata', () => {
  it('service key is "telegram"', () => {
    expect(telegramHandshakeAdapter.service).toBe('telegram');
  });
  it('displayName is "Telegram"', () => {
    expect(telegramHandshakeAdapter.displayName).toBe('Telegram');
  });
  it('exposes 22 native types in catalog', () => {
    const types = telegramHandshakeAdapter.nativeTypes();
    expect(types.length).toBe(22);
  });
  it('all native types start with `telegram:` prefix', () => {
    for (const t of telegramHandshakeAdapter.nativeTypes()) {
      expect(t.nativeType.startsWith('telegram:')).toBe(true);
    }
  });
  it('has 3 system fields and 19 data fields', () => {
    const types = telegramHandshakeAdapter.nativeTypes();
    expect(types.filter((t) => t.systemField).length).toBe(3);
    expect(types.filter((t) => !t.systemField).length).toBe(19);
  });
  it('catalog is mutation-safe across calls', () => {
    const a = telegramHandshakeAdapter.nativeTypes();
    const b = telegramHandshakeAdapter.nativeTypes();
    expect(a).not.toBe(b);
  });
});

// ════════════════════════════════════════════════════════════════════
// nativeTypeToCanonical / canonicalToNativeType
// ════════════════════════════════════════════════════════════════════

describe('nativeTypeToCanonical', () => {
  it('maps identifier types', () => {
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:ChatId')).toBe('String');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:MessageId')).toBe('Long');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:UserId')).toBe('Long');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:ThreadId')).toBe('Long');
  });
  it('maps content types', () => {
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:Text')).toBe('Text');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:Caption')).toBe('Text');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:ParseMode')).toBe('Enum');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:Bool')).toBe('Boolean');
  });
  it('maps file/geo/composite/reference types', () => {
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:FileRef')).toBe('String');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:FileUrl')).toBe('URL');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:Latitude')).toBe('Double');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:InlineKeyboard')).toBe('Object');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:CallbackId')).toBe('String');
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:MediaType')).toBe('Enum');
  });
  it('returns null for unknown nativeType', () => {
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('telegram:does_not_exist')).toBeNull();
    expect(telegramHandshakeAdapter.nativeTypeToCanonical('postgres:integer')).toBeNull();
  });
});

describe('canonicalToNativeType', () => {
  it('String → telegram:ChatId (most common String use)', () => {
    expect(telegramHandshakeAdapter.canonicalToNativeType('String')).toBe('telegram:ChatId');
  });
  it('Text → telegram:Text', () => {
    expect(telegramHandshakeAdapter.canonicalToNativeType('Text')).toBe('telegram:Text');
  });
  it('Long → telegram:MessageId', () => {
    expect(telegramHandshakeAdapter.canonicalToNativeType('Long')).toBe('telegram:MessageId');
  });
  it('Boolean → telegram:Bool', () => {
    expect(telegramHandshakeAdapter.canonicalToNativeType('Boolean')).toBe('telegram:Bool');
  });
  it('Object → telegram:InlineKeyboard', () => {
    expect(telegramHandshakeAdapter.canonicalToNativeType('Object')).toBe('telegram:InlineKeyboard');
  });
  it('Geometry/Vector/Date → null (not native to Telegram)', () => {
    expect(telegramHandshakeAdapter.canonicalToNativeType('Geometry')).toBeNull();
    expect(telegramHandshakeAdapter.canonicalToNativeType('Vector')).toBeNull();
    expect(telegramHandshakeAdapter.canonicalToNativeType('Date')).toBeNull();
  });
});

describe('isWritable', () => {
  it('returns true for known data + system types', () => {
    expect(telegramHandshakeAdapter.isWritable('telegram:Text')).toBe(true);
    expect(telegramHandshakeAdapter.isWritable('telegram:ChatId')).toBe(true);
    expect(telegramHandshakeAdapter.isWritable('telegram:Method')).toBe(true);
  });
  it('returns false for unknown', () => {
    expect(telegramHandshakeAdapter.isWritable('telegram:does_not_exist')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// actionProfile
// ════════════════════════════════════════════════════════════════════

describe('actionProfile', () => {
  it('message:sendMessage → reciprocal + Path A externalId', () => {
    const p = telegramHandshakeAdapter.actionProfile('message', 'sendMessage');
    expect(p).toMatchObject({
      service: 'telegram', resource: 'message', operation: 'sendMessage',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
  });
  it('message:sendMedia → reciprocal (paridad sendMessage)', () => {
    const p = telegramHandshakeAdapter.actionProfile('message', 'sendMedia');
    expect(p.contract).toBe('reciprocal');
    expect(p.identityKind).toBe('externalId');
  });
  it('message:editMessageText → outbound + identity required', () => {
    const p = telegramHandshakeAdapter.actionProfile('message', 'editMessageText');
    expect(p.contract).toBe('outbound');
    expect(p.needsIdentity).toBe(true);
    expect(p.hasInbound).toBe(false);
  });
  it('chat:get → inbound single + identity required', () => {
    const p = telegramHandshakeAdapter.actionProfile('chat', 'get');
    expect(p.contract).toBe('inbound');
    expect(p.needsIdentity).toBe(true);
    expect(p.batchInbound).toBe(false);
  });
  it('trigger:webhook → inbound batch + insertOnly', () => {
    const p = telegramHandshakeAdapter.actionProfile('trigger', 'webhook');
    expect(p.contract).toBe('inbound');
    expect(p.batchInbound).toBe(true);
    expect(p.identityKind).toBe('insertOnly');
  });
  it('throws for unsupported operations (legacy governed)', () => {
    expect(() => telegramHandshakeAdapter.actionProfile('message', 'deleteMessage'))
      .toThrow(UnsupportedOperationError);
    expect(() => telegramHandshakeAdapter.actionProfile('chat', 'administrators'))
      .toThrow(UnsupportedOperationError);
    expect(() => telegramHandshakeAdapter.actionProfile('callback', 'answerQuery'))
      .toThrow(UnsupportedOperationError);
  });
  it('telegramIdentityKindFor wraps actionProfile', () => {
    expect(telegramIdentityKindFor('message', 'sendMessage')).toBe('externalId');
    expect(telegramIdentityKindFor('trigger', 'webhook')).toBe('insertOnly');
  });
});

// ════════════════════════════════════════════════════════════════════
// discoverSchema
// ════════════════════════════════════════════════════════════════════

describe('discoverSchema', () => {
  it('returns TelegramSchemaSnapshot with op descriptor + fields + bot info', async () => {
    mockGetMe.mockResolvedValueOnce(FAKE_BOT_INFO);
    const snap = await telegramHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'message', operation: 'sendMessage',
    });
    expect(snap.service).toBe('telegram');
    expect(snap.serviceData.resource).toBe('message');
    expect(snap.serviceData.operation).toBe('sendMessage');
    expect(snap.serviceData.opDescriptor?.identityCapture).toBe('response.message_id');
    expect(snap.serviceData.fields?.length).toBeGreaterThan(0);
    expect(snap.serviceData.requiredFields).toEqual(['chat_id', 'text']);
    expect(snap.serviceData.botInfo?.id).toBe(FAKE_BOT_ID);
    expect(snap.serviceData.botInfo?.username).toBe('testbot');
  });

  it('captures sendMedia mediaTypeMethods discriminator map', async () => {
    mockGetMe.mockResolvedValueOnce(FAKE_BOT_INFO);
    const snap = await telegramHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'message', operation: 'sendMedia',
    });
    expect(snap.serviceData.opDescriptor?.mediaTypeMethods).toBeDefined();
    expect(snap.serviceData.opDescriptor!.mediaTypeMethods!.photo).toBe('sendPhoto');
  });

  it('throws on missing resource', async () => {
    await expect(telegramHandshakeAdapter.discoverSchema(FAKE_CREDS, {} as any))
      .rejects.toThrow(SchemaDiscoveryError);
  });

  it('throws on unsupported operation', async () => {
    await expect(telegramHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'message', operation: 'deleteMessage',
    })).rejects.toThrow(/unsupported operation/);
  });

  it('throws on missing accessToken', async () => {
    await expect(telegramHandshakeAdapter.discoverSchema({}, {
      resource: 'message', operation: 'sendMessage',
    })).rejects.toThrow(/accessToken credential is required/);
  });

  it('throws on malformed token', async () => {
    await expect(telegramHandshakeAdapter.discoverSchema(
      { accessToken: 'garbage' } as ServiceCredentials,
      { resource: 'message', operation: 'sendMessage' },
    )).rejects.toThrow(/format invalid/);
  });

  it('wraps schema-layer errors in SchemaDiscoveryError', async () => {
    mockGetMe.mockRejectedValueOnce(new Error('unauthorized'));
    await expect(telegramHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'message', operation: 'sendMessage',
    })).rejects.toThrow(SchemaDiscoveryError);
  });

  it('preserves original error as cause', async () => {
    const original = new Error('auth fail');
    mockGetMe.mockRejectedValueOnce(original);
    const err = await telegramHandshakeAdapter.discoverSchema(FAKE_CREDS, {
      resource: 'message', operation: 'sendMessage',
    }).catch((e) => e);
    expect((err as SchemaDiscoveryError).cause).toBe(original);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — fixtures + helpers
// ════════════════════════════════════════════════════════════════════

function makeProfile(resource: string, operation: string): ActionProfile {
  return telegramHandshakeAdapter.actionProfile(resource, operation);
}

function snapshotFor(opName: string): any {
  // Reuse the schema layer's catalog by mock-import + map
  const allFields: Record<string, any[]> = {
    'message:sendMessage': [
      { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
      { name: 'text', nativeType: 'telegram:Text', dataType: 'Text', required: true, markupEscaped: true, maxLength: 4096 },
      { name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, markupEscaped: false, enumValues: ['MarkdownV2', 'HTML', 'Markdown'] },
      { name: 'disable_web_page_preview', nativeType: 'telegram:Bool', dataType: 'Bool', required: false, markupEscaped: false },
      { name: 'disable_notification', nativeType: 'telegram:Bool', dataType: 'Bool', required: false, markupEscaped: false },
      { name: 'reply_to_message_id', nativeType: 'telegram:MessageId', dataType: 'MessageId', required: false, markupEscaped: false },
      { name: 'message_thread_id', nativeType: 'telegram:ThreadId', dataType: 'ThreadId', required: false, markupEscaped: false },
      { name: 'reply_markup', nativeType: 'telegram:InlineKeyboard', dataType: 'InlineKeyboard', required: false, markupEscaped: false },
    ],
    'message:sendMedia': [
      { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
      { name: 'mediaType', nativeType: 'telegram:MediaType', dataType: 'MediaType', required: true, markupEscaped: false, enumValues: ['photo', 'document', 'audio', 'video', 'animation', 'sticker'] },
      { name: 'file', nativeType: 'telegram:FileRef', dataType: 'FileRef', required: true, markupEscaped: false },
      { name: 'caption', nativeType: 'telegram:Caption', dataType: 'Caption', required: false, markupEscaped: true, maxLength: 1024 },
      { name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, markupEscaped: false },
      { name: 'disable_notification', nativeType: 'telegram:Bool', dataType: 'Bool', required: false, markupEscaped: false },
      { name: 'reply_to_message_id', nativeType: 'telegram:MessageId', dataType: 'MessageId', required: false, markupEscaped: false },
      { name: 'reply_markup', nativeType: 'telegram:InlineKeyboard', dataType: 'InlineKeyboard', required: false, markupEscaped: false },
    ],
    'message:editMessageText': [
      { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
      { name: 'message_id', nativeType: 'telegram:MessageId', dataType: 'MessageId', required: true, markupEscaped: false },
      { name: 'text', nativeType: 'telegram:Text', dataType: 'Text', required: true, markupEscaped: true, maxLength: 4096 },
      { name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, markupEscaped: false },
      { name: 'disable_web_page_preview', nativeType: 'telegram:Bool', dataType: 'Bool', required: false, markupEscaped: false },
      { name: 'reply_markup', nativeType: 'telegram:InlineKeyboard', dataType: 'InlineKeyboard', required: false, markupEscaped: false },
    ],
    'chat:get': [
      { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
    ],
    'trigger:webhook': [
      { name: 'update_id', nativeType: 'telegram:MessageId', dataType: 'MessageId', required: true, markupEscaped: false },
    ],
  };
  const [resource, operation] = opName.split(':');
  const fields = allFields[opName] ?? [];
  const opDescriptor: any = {
    name: opName,
    apiMethod: opName === 'message:sendMedia' ? 'sendMedia (collapsed)' : opName.split(':')[1],
    resource, operation,
    identityCapture: opName === 'message:sendMessage' || opName === 'message:sendMedia'
      ? 'response.message_id'
      : opName === 'message:editMessageText' ? 'externalId.message_id'
      : opName === 'trigger:webhook' ? 'composite.update' : 'none',
    hasInbound: true, hasOutbound: opName !== 'chat:get' && opName !== 'trigger:webhook',
  };
  if (opName === 'message:sendMedia') {
    opDescriptor.mediaTypeMethods = {
      photo: 'sendPhoto', document: 'sendDocument', audio: 'sendAudio',
      video: 'sendVideo', animation: 'sendAnimation', sticker: 'sendSticker',
    };
  }
  return { resource, operation, opDescriptor, fields, requiredFields: fields.filter((f) => f.required).map((f) => f.name) };
}

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:sendMessage
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:sendMessage', () => {
  it('builds payload with chat_id + text + apiMethod', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: '@channel', text: 'Hello' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    });
    expect(r.resource).toBe('message');
    expect(r.operation).toBe('sendMessage');
    expect(r.apiMethod).toBe('sendMessage');
    expect(r.chat_id).toBe('@channel');
    expect(r.text).toBe('Hello');
    expect(r.useExactFieldNames).toBe(true);
  });

  it('preserves optional fields (parse_mode, disable_*)', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: {
        chat_id: 123, text: 'Hello',
        parse_mode: 'MarkdownV2',
        disable_web_page_preview: true,
        disable_notification: false,
      },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    });
    expect(r.parse_mode).toBe('MarkdownV2');
    expect(r.disable_web_page_preview).toBe(true);
    expect(r.disable_notification).toBe(false);
  });

  it('drops unknown fields (drift safety)', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: 'X', removed_field: 'leak' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    });
    expect((r as any).removed_field).toBeUndefined();
  });

  it('AUTO-ESCAPES text when parse_mode=MarkdownV2', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: 'Hello.world!', parse_mode: 'MarkdownV2' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    });
    expect(r.text).toBe('Hello\\.world\\!');
  });

  it('AUTO-ESCAPES text with HTML mode', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: 'Hello <b>bold</b> & friends', parse_mode: 'HTML' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    });
    expect(r.text).toBe('Hello &lt;b&gt;bold&lt;/b&gt; &amp; friends');
  });

  it('does NOT escape when parse_mode is undefined', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: 'Hello.world!' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    });
    expect(r.text).toBe('Hello.world!');
  });

  it('throws on missing chat_id', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { text: 'Hello' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).toThrow(/chat_id is required/);
  });

  it('throws on missing text', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1 },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).toThrow(/text is required/);
  });

  it('throws on missing serviceSchemaSnapshot', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: undefined as any,
      resolvedOutbound: {},
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).toThrow(/missing serviceSchemaSnapshot/);
  });

  it('throws on snapshot without fields (re-discover hint)', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { resource: 'message', operation: 'sendMessage' } as any,
      resolvedOutbound: { chat_id: 1, text: 'X' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).toThrow(/missing fields/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:sendMedia (collapsed dispatch)
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:sendMedia', () => {
  it('dispatches mediaType=photo → apiMethod=sendPhoto', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: { chat_id: 1, mediaType: 'photo', file: 'https://x.com/photo.jpg' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    });
    expect(r.apiMethod).toBe('sendPhoto');
    expect(r.mediaType).toBe('photo');
    expect(r.file).toBe('https://x.com/photo.jpg');
  });

  it('dispatches all 6 mediaType variants', () => {
    const expectations: Record<string, string> = {
      photo: 'sendPhoto',
      document: 'sendDocument',
      audio: 'sendAudio',
      video: 'sendVideo',
      animation: 'sendAnimation',
      sticker: 'sendSticker',
    };
    for (const [type, method] of Object.entries(expectations)) {
      const r = telegramHandshakeAdapter.assembleRequest({
        serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
        resolvedOutbound: { chat_id: 1, mediaType: type, file: 'x' },
        identity: { kind: 'none' } as ResolvedIdentity,
        profile: makeProfile('message', 'sendMedia'),
      });
      expect(r.apiMethod).toBe(method);
    }
  });

  it('case-insensitive mediaType (PHOTO → sendPhoto)', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: { chat_id: 1, mediaType: 'PHOTO', file: 'x' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    });
    expect(r.apiMethod).toBe('sendPhoto');
  });

  it('AUTO-ESCAPES caption when parse_mode set', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: {
        chat_id: 1, mediaType: 'photo', file: 'x',
        caption: 'Look at this *cool* image!',
        parse_mode: 'MarkdownV2',
      },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    });
    expect(r.caption).toBe('Look at this \\*cool\\* image\\!');
  });

  it('throws on invalid mediaType', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: { chat_id: 1, mediaType: 'voice', file: 'x' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    })).toThrow(/invalid or missing mediaType/);
  });

  it('throws on missing mediaType', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: { chat_id: 1, file: 'x' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    })).toThrow(/invalid or missing mediaType/);
  });

  it('throws on missing chat_id', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: { mediaType: 'photo', file: 'x' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    })).toThrow(/chat_id is required/);
  });

  it('throws on missing file', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMedia'),
      resolvedOutbound: { chat_id: 1, mediaType: 'photo' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMedia'),
    })).toThrow(/file is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — message:editMessageText
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — message:editMessageText', () => {
  it('builds payload with externalId message_id from identity', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { chat_id: 1, text: 'Updated' },
      identity: { kind: 'externalId', value: 42, serviceField: 'message_id' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    });
    expect(r.message_id).toBe(42);
    expect(r.text).toBe('Updated');
    expect(r.apiMethod).toBe('editMessageText');
  });

  it('AUTO-ESCAPES text when parse_mode set', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { chat_id: 1, text: 'New.text!', parse_mode: 'MarkdownV2' },
      identity: { kind: 'externalId', value: 42, serviceField: 'message_id' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    });
    expect(r.text).toBe('New\\.text\\!');
  });

  it('strips message_id from body — identity wins', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { chat_id: 1, text: 'X', message_id: 999 },
      identity: { kind: 'externalId', value: 42, serviceField: 'message_id' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    });
    expect(r.message_id).toBe(42);
  });

  it('throws when identity not externalId', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { chat_id: 1, text: 'X' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    })).toThrow(/requires externalId identity/);
  });

  it('throws on empty identity value', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { chat_id: 1, text: 'X' },
      identity: { kind: 'externalId', value: '', serviceField: 'message_id' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    })).toThrow(/identity.value/);
  });

  it('throws on missing chat_id', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { text: 'X' },
      identity: { kind: 'externalId', value: 42, serviceField: 'message_id' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    })).toThrow(/chat_id is required/);
  });

  it('throws on missing text', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:editMessageText'),
      resolvedOutbound: { chat_id: 1 },
      identity: { kind: 'externalId', value: 42, serviceField: 'message_id' } as ResolvedIdentity,
      profile: makeProfile('message', 'editMessageText'),
    })).toThrow(/text is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — chat:get
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — chat:get', () => {
  it('builds payload with chat_id from identity', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('chat:get'),
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: '@channel', serviceField: 'chat_id' } as ResolvedIdentity,
      profile: makeProfile('chat', 'get'),
    });
    expect(r.apiMethod).toBe('getChat');
    expect(r.chat_id).toBe('@channel');
  });

  it('accepts numeric chat_id', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('chat:get'),
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: -1001234567890, serviceField: 'chat_id' } as ResolvedIdentity,
      profile: makeProfile('chat', 'get'),
    });
    expect(r.chat_id).toBe(-1001234567890);
  });

  it('throws when identity not externalId', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('chat:get'),
      resolvedOutbound: {},
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('chat', 'get'),
    })).toThrow(/requires externalId identity/);
  });

  it('throws on empty identity value', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('chat:get'),
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: '', serviceField: 'chat_id' } as ResolvedIdentity,
      profile: makeProfile('chat', 'get'),
    })).toThrow(/identity.value/);
  });
});

// ════════════════════════════════════════════════════════════════════
// assembleRequest — trigger:webhook
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — trigger:webhook', () => {
  it('emits webhook sentinel for executor dispatch', () => {
    const r = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('trigger:webhook'),
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' } as ResolvedIdentity,
      profile: makeProfile('trigger', 'webhook'),
    });
    expect(r.resource).toBe('trigger');
    expect(r.operation).toBe('webhook');
    expect(r.apiMethod).toBe('webhook');
  });
});

// ════════════════════════════════════════════════════════════════════
// outbound binding validation
// ════════════════════════════════════════════════════════════════════

describe('assembleRequest — binding validation', () => {
  it('throws UnknownNativeTypeError for unmapped native', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: 'X' },
      outboundBindings: [
        { serviceField: 'text', serviceNativeType: 'telegram:fictional', required: true },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).toThrow(UnknownNativeTypeError);
  });

  it('throws UnsafeSerializationError when object value goes to text', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: { foo: 'bar' } },
      outboundBindings: [
        { serviceField: 'text', serviceNativeType: 'telegram:Text', required: true },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).toThrow(UnsafeSerializationError);
  });

  it('allows object value for InlineKeyboard native', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: {
        chat_id: 1, text: 'Pick:',
        reply_markup: { inline_keyboard: [[{ text: 'A', callback_data: 'a' }]] },
      },
      outboundBindings: [
        { serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard', required: false },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).not.toThrow();
  });

  it('skips validation for null values', () => {
    expect(() => telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: snapshotFor('message:sendMessage'),
      resolvedOutbound: { chat_id: 1, text: 'X', reply_markup: null },
      outboundBindings: [
        { serviceField: 'reply_markup', serviceNativeType: 'telegram:InlineKeyboard', required: false },
      ],
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: makeProfile('message', 'sendMessage'),
    })).not.toThrow();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — sendMessage / sendMedia
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — sendMessage', () => {
  it('extracts identity from result.message_id', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          message_id: 42,
          chat: { id: -100123, type: 'supergroup' },
          from: { id: 999, username: 'testbot', is_bot: true },
          date: 1730000000,
          text: 'Hello',
        },
      },
      makeProfile('message', 'sendMessage'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.identity).toEqual({ externalId: '42' });
    expect(items[0]!.fields._externalId).toBe('42');
    expect(items[0]!.fields.message_id).toBe(42);
  });

  it('flattens chat.id and chat.type into fields', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { success: true, data: { message_id: 1, chat: { id: -100, type: 'group' } } },
      makeProfile('message', 'sendMessage'),
    );
    expect(items[0]!.fields.chat_id).toBe(-100);
    expect(items[0]!.fields.chat_type).toBe('group');
  });

  it('flattens from.id and from.username', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { success: true, data: { message_id: 1, from: { id: 99, username: 'bot' } } },
      makeProfile('message', 'sendMessage'),
    );
    expect(items[0]!.fields.from_id).toBe(99);
    expect(items[0]!.fields.from_username).toBe('bot');
  });

  it('returns null identity when message_id missing', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { success: true, data: { text: 'X' } },
      makeProfile('message', 'sendMessage'),
    );
    expect(items[0]!.identity).toBeNull();
  });

  it('handles raw response (no envelope)', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { message_id: 7 },
      makeProfile('message', 'sendMessage'),
    );
    expect(items[0]!.identity).toEqual({ externalId: '7' });
  });

  it('returns empty array on null', () => {
    const items = telegramHandshakeAdapter.parseResponse(null, makeProfile('message', 'sendMessage'));
    expect(items).toEqual([]);
  });
});

describe('parseResponse — sendMedia (paridad sendMessage)', () => {
  it('uses same parser as sendMessage', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { success: true, data: { message_id: 5, photo: [{ file_id: 'abc' }] } },
      makeProfile('message', 'sendMedia'),
    );
    expect(items[0]!.identity).toEqual({ externalId: '5' });
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — editMessageText
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — editMessageText', () => {
  it('returns Message fields when result is object', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { success: true, data: { message_id: 42, text: 'Updated' } },
      makeProfile('message', 'editMessageText'),
    );
    expect(items[0]!.identity).toBeNull();
    expect(items[0]!.fields.text).toBe('Updated');
  });

  it('handles boolean result (inline message edit)', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { success: true, data: true },
      makeProfile('message', 'editMessageText'),
    );
    expect(items[0]!.fields._edited).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — chat:get
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — chat:get', () => {
  it('flattens Chat object into fields', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      {
        success: true,
        data: {
          id: -100123,
          type: 'supergroup',
          title: 'My Group',
          description: 'Test group',
          member_count: 42,
        },
      },
      makeProfile('chat', 'get'),
    );
    expect(items[0]!.fields.title).toBe('My Group');
    expect(items[0]!.fields.member_count).toBe(42);
    expect(items[0]!.identity).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// parseResponse — trigger:webhook (Update discriminated parser)
// ════════════════════════════════════════════════════════════════════

describe('parseResponse — trigger:webhook', () => {
  it('discriminates message update', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      {
        update_id: 100,
        message: {
          message_id: 42,
          chat: { id: -100, type: 'group' },
          from: { id: 99, username: 'alice' },
          text: 'Hello bot',
        },
      },
      makeProfile('trigger', 'webhook'),
    );
    expect(items).toHaveLength(1);
    expect(items[0]!.fields._updateType).toBe('message');
    expect(items[0]!.fields.update_id).toBe(100);
    expect(items[0]!.fields.message_id).toBe(42);
    expect(items[0]!.fields.chat_id).toBe(-100);
    expect(items[0]!.fields.user_id).toBe(99);
    expect(items[0]!.fields.text).toBe('Hello bot');
    expect(items[0]!.identity).toBeNull();
  });

  it('discriminates callback_query update', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      {
        update_id: 200,
        callback_query: {
          id: 'cb-1',
          from: { id: 99, username: 'alice' },
          message: { message_id: 42, chat: { id: -100, type: 'group' } },
          data: 'btn_clicked',
        },
      },
      makeProfile('trigger', 'webhook'),
    );
    expect(items[0]!.fields._updateType).toBe('callback_query');
    expect(items[0]!.fields.callback_data).toBe('btn_clicked');
    expect(items[0]!.fields.user_id).toBe(99);
  });

  it('discriminates inline_query update', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      {
        update_id: 300,
        inline_query: { id: 'iq-1', from: { id: 99 }, query: 'search term' },
      },
      makeProfile('trigger', 'webhook'),
    );
    expect(items[0]!.fields._updateType).toBe('inline_query');
    expect(items[0]!.fields.query).toBe('search term');
  });

  it('handles unknown update type defensively', () => {
    const items = telegramHandshakeAdapter.parseResponse(
      { update_id: 999 },
      makeProfile('trigger', 'webhook'),
    );
    expect(items[0]!.fields._updateType).toBe('unknown');
    expect(items[0]!.fields.update_id).toBe(999);
  });

  it('returns empty array on null', () => {
    expect(telegramHandshakeAdapter.parseResponse(null, makeProfile('trigger', 'webhook'))).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// extractContinuationToken (no batch pagination)
// ════════════════════════════════════════════════════════════════════

describe('extractContinuationToken', () => {
  it('is undefined (no pagination support)', () => {
    expect(telegramHandshakeAdapter.extractContinuationToken).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// utility re-exports
// ════════════════════════════════════════════════════════════════════

describe('utility re-exports', () => {
  it('discriminateUpdate is re-exported from schema', () => {
    expect(typeof discriminateUpdate).toBe('function');
    expect(discriminateUpdate({ message: {} })).toBe('message');
  });
  it('escapeForParseMode is re-exported from markup guard', () => {
    expect(typeof escapeForParseMode).toBe('function');
    expect(escapeForParseMode('a.b', 'MarkdownV2')).toBe('a\\.b');
  });
});
