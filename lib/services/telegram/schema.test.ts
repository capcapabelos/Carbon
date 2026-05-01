// ═══════════════════════════════════════════════════════════════════
// lib/services/telegram/schema.test.ts — Fase 23.1
//
// Mockea `globalThis.fetch` (que `retryFetch` invoca por dentro de
// `getMe`) para cubrir token validation, op catalog, native types,
// update discrimination, y spoof detection.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  discriminateUpdate,
  extractBotId,
  getMe,
  getOperationSchema,
  getUpdateSchema,
  isValidBotToken,
  isValidTelegramOperation,
  listNativeTypes,
  listOperations,
  TelegramApiError,
  TelegramBotIdMismatchError,
  TELEGRAM_API_BASE,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_TOKEN = '123456789:AAEhBP0av7ELfake_test_token_xyz_padding';
const FAKE_BOT_ID = 123456789;

const FAKE_CREDS: ServiceCredentials = {
  accessToken: FAKE_TOKEN,
};

const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
  notJson?: boolean;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => {
      if (opts.notJson) throw new Error('not json');
      return opts.body ?? {};
    },
    text:    async () => typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? ''),
  } as unknown as Response;
}

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// isValidBotToken
// ════════════════════════════════════════════════════════════════════

describe('isValidBotToken', () => {
  it('accepts canonical Telegram token shape', () => {
    expect(isValidBotToken(FAKE_TOKEN)).toBe(true);
    expect(isValidBotToken('123456789:AAEhBP0av7ELfake_test_token_xyz_padding')).toBe(true);
  });
  it('accepts short bot_id (6 digits) and long (15)', () => {
    expect(isValidBotToken('123456:' + 'a'.repeat(35))).toBe(true);
    expect(isValidBotToken('123456789012345:' + 'a'.repeat(35))).toBe(true);
  });
  it('rejects too-short bot_id (5 digits)', () => {
    expect(isValidBotToken('12345:' + 'a'.repeat(35))).toBe(false);
  });
  it('rejects bot_id with non-digits', () => {
    expect(isValidBotToken('abc456:' + 'a'.repeat(35))).toBe(false);
  });
  it('rejects missing colon separator', () => {
    expect(isValidBotToken('123456789AAEhBP0av7ELfake_test_token_xyz_padding')).toBe(false);
  });
  it('rejects too-short secret (<35 chars)', () => {
    expect(isValidBotToken('123456789:' + 'a'.repeat(34))).toBe(false);
  });
  it('accepts secret with -_ chars (base64url)', () => {
    expect(isValidBotToken('123456789:' + 'A-z_0-9' + 'a'.repeat(28))).toBe(true);
  });
  it('rejects empty / non-string', () => {
    expect(isValidBotToken('')).toBe(false);
    expect(isValidBotToken(null as any)).toBe(false);
    expect(isValidBotToken(undefined as any)).toBe(false);
  });
  it('rejects whitespace-padded but accepts trim', () => {
    expect(isValidBotToken(`  ${FAKE_TOKEN}  `)).toBe(true);
  });
});

describe('extractBotId', () => {
  it('extracts numeric bot_id', () => {
    expect(extractBotId(FAKE_TOKEN)).toBe(FAKE_BOT_ID);
  });
  it('returns null for invalid token', () => {
    expect(extractBotId('garbage')).toBeNull();
    expect(extractBotId('')).toBeNull();
    expect(extractBotId(null as any)).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// listOperations / getOperationSchema
// ════════════════════════════════════════════════════════════════════

describe('listOperations', () => {
  it('returns 5 handshake-driven operations', () => {
    const ops = listOperations();
    expect(ops).toHaveLength(5);
    expect(ops.map((o) => o.name).sort()).toEqual([
      'chat:get',
      'message:editMessageText',
      'message:sendMedia',
      'message:sendMessage',
      'trigger:webhook',
    ]);
  });

  it('every entry has name + apiMethod + contract + identityCapture + fields', () => {
    for (const op of listOperations()) {
      expect(op.name).toBeTruthy();
      expect(op.apiMethod).toBeTruthy();
      expect(['reciprocal', 'outbound', 'inbound']).toContain(op.contract);
      expect(op.identityCapture).toBeTruthy();
      expect(op.fields.length).toBeGreaterThan(0);
    }
  });

  it('sendMessage / sendMedia → reciprocal contract', () => {
    expect(getOperationSchema('message:sendMessage').contract).toBe('reciprocal');
    expect(getOperationSchema('message:sendMedia').contract).toBe('reciprocal');
  });
  it('sendMessage / sendMedia capture response.message_id', () => {
    expect(getOperationSchema('message:sendMessage').identityCapture).toBe('response.message_id');
    expect(getOperationSchema('message:sendMedia').identityCapture).toBe('response.message_id');
  });
  it('editMessageText → outbound + externalId.message_id', () => {
    const s = getOperationSchema('message:editMessageText');
    expect(s.contract).toBe('outbound');
    expect(s.identityCapture).toBe('externalId.message_id');
  });
  it('chat:get → inbound + identityCapture=none', () => {
    const s = getOperationSchema('chat:get');
    expect(s.contract).toBe('inbound');
    expect(s.identityCapture).toBe('none');
  });
  it('trigger:webhook → inbound + composite.update', () => {
    const s = getOperationSchema('trigger:webhook');
    expect(s.contract).toBe('inbound');
    expect(s.identityCapture).toBe('composite.update');
  });

  it('sendMedia exposes mediaTypeMethods discriminator map', () => {
    const s = getOperationSchema('message:sendMedia');
    expect(s.mediaTypeMethods).toBeDefined();
    expect(s.mediaTypeMethods!.photo).toBe('sendPhoto');
    expect(s.mediaTypeMethods!.document).toBe('sendDocument');
    expect(s.mediaTypeMethods!.audio).toBe('sendAudio');
    expect(s.mediaTypeMethods!.video).toBe('sendVideo');
    expect(s.mediaTypeMethods!.animation).toBe('sendAnimation');
    expect(s.mediaTypeMethods!.sticker).toBe('sendSticker');
  });

  it('sendMessage requires chat_id + text', () => {
    const s = getOperationSchema('message:sendMessage');
    const required = s.fields.filter((f) => f.required).map((f) => f.name);
    expect(required).toEqual(['chat_id', 'text']);
  });

  it('sendMedia requires chat_id + mediaType + file', () => {
    const s = getOperationSchema('message:sendMedia');
    const required = s.fields.filter((f) => f.required).map((f) => f.name);
    expect(required).toEqual(['chat_id', 'mediaType', 'file']);
  });

  it('editMessageText requires chat_id + message_id + text', () => {
    const s = getOperationSchema('message:editMessageText');
    const required = s.fields.filter((f) => f.required).map((f) => f.name);
    expect(required).toEqual(['chat_id', 'message_id', 'text']);
  });

  it('text/caption fields marked markupEscaped', () => {
    const send = getOperationSchema('message:sendMessage');
    const text = send.fields.find((f) => f.name === 'text')!;
    expect(text.markupEscaped).toBe(true);
    expect(text.maxLength).toBe(4096);

    const media = getOperationSchema('message:sendMedia');
    const caption = media.fields.find((f) => f.name === 'caption')!;
    expect(caption.markupEscaped).toBe(true);
    expect(caption.maxLength).toBe(1024);
  });

  it('parse_mode field has enumValues', () => {
    const s = getOperationSchema('message:sendMessage');
    const pm = s.fields.find((f) => f.name === 'parse_mode')!;
    expect(pm.enumValues).toEqual(['MarkdownV2', 'HTML', 'Markdown']);
  });

  it('mediaType field exposes 6 enum values', () => {
    const s = getOperationSchema('message:sendMedia');
    const mt = s.fields.find((f) => f.name === 'mediaType')!;
    expect(mt.enumValues).toEqual(['photo', 'document', 'audio', 'video', 'animation', 'sticker']);
  });

  it('returns deep-cloned op (mutation-safe)', () => {
    const a = getOperationSchema('message:sendMessage');
    const b = getOperationSchema('message:sendMessage');
    expect(a).not.toBe(b);
  });

  it('throws on unknown op', () => {
    expect(() => getOperationSchema('message:unknown')).toThrow(/unknown operation/);
    expect(() => getOperationSchema('garbage')).toThrow(/Supported:/);
  });

  it('isValidTelegramOperation accepts only the 5', () => {
    expect(isValidTelegramOperation('message:sendMessage')).toBe(true);
    expect(isValidTelegramOperation('message:sendMedia')).toBe(true);
    expect(isValidTelegramOperation('chat:get')).toBe(true);
    expect(isValidTelegramOperation('trigger:webhook')).toBe(true);
    expect(isValidTelegramOperation('message:deleteMessage')).toBe(false); // governed
    expect(isValidTelegramOperation('chat:administrators')).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// listNativeTypes
// ════════════════════════════════════════════════════════════════════

describe('listNativeTypes', () => {
  it('returns 22 native types', () => {
    expect(listNativeTypes()).toHaveLength(22);
  });
  it('all entries namespaced with telegram:', () => {
    for (const t of listNativeTypes()) {
      expect(t.nativeType.startsWith('telegram:')).toBe(true);
    }
  });
  it('ChatId maps to canonical String (poly Long-or-String safe-encoding)', () => {
    const t = listNativeTypes().find((x) => x.nativeType === 'telegram:ChatId')!;
    expect(t.canonical).toBe('String');
  });
  it('MessageId/UserId/ThreadId map to Long', () => {
    const types = listNativeTypes();
    expect(types.find((x) => x.nativeType === 'telegram:MessageId')!.canonical).toBe('Long');
    expect(types.find((x) => x.nativeType === 'telegram:UserId')!.canonical).toBe('Long');
    expect(types.find((x) => x.nativeType === 'telegram:ThreadId')!.canonical).toBe('Long');
  });
  it('Latitude/Longitude map to Double', () => {
    const types = listNativeTypes();
    expect(types.find((x) => x.nativeType === 'telegram:Latitude')!.canonical).toBe('Double');
    expect(types.find((x) => x.nativeType === 'telegram:Longitude')!.canonical).toBe('Double');
  });
  it('InlineKeyboard maps to Object (composite)', () => {
    const t = listNativeTypes().find((x) => x.nativeType === 'telegram:InlineKeyboard')!;
    expect(t.canonical).toBe('Object');
  });
  it('ParseMode/MediaType map to Enum', () => {
    const types = listNativeTypes();
    expect(types.find((x) => x.nativeType === 'telegram:ParseMode')!.canonical).toBe('Enum');
    expect(types.find((x) => x.nativeType === 'telegram:MediaType')!.canonical).toBe('Enum');
  });
});

// ════════════════════════════════════════════════════════════════════
// getUpdateSchema / discriminateUpdate
// ════════════════════════════════════════════════════════════════════

describe('getUpdateSchema', () => {
  it('exposes 9 known update types', () => {
    const s = getUpdateSchema();
    expect(s.updateTypes).toHaveLength(9);
    expect(s.updateTypes).toContain('message');
    expect(s.updateTypes).toContain('callback_query');
    expect(s.updateTypes).toContain('inline_query');
  });
  it('flatFields include update_id (always present)', () => {
    const s = getUpdateSchema();
    expect(s.flatFields.find((f) => f.name === 'update_id')).toBeDefined();
  });
});

describe('discriminateUpdate', () => {
  it('discriminates message', () => {
    expect(discriminateUpdate({ update_id: 1, message: { text: 'hi' } })).toBe('message');
  });
  it('discriminates callback_query', () => {
    expect(discriminateUpdate({ update_id: 1, callback_query: { id: 'x' } })).toBe('callback_query');
  });
  it('discriminates inline_query', () => {
    expect(discriminateUpdate({ update_id: 1, inline_query: {} })).toBe('inline_query');
  });
  it('discriminates edited_message / channel_post / edited_channel_post', () => {
    expect(discriminateUpdate({ edited_message: {} })).toBe('edited_message');
    expect(discriminateUpdate({ channel_post: {} })).toBe('channel_post');
    expect(discriminateUpdate({ edited_channel_post: {} })).toBe('edited_channel_post');
  });
  it('discriminates poll / pre_checkout_query / shipping_query', () => {
    expect(discriminateUpdate({ poll: {} })).toBe('poll');
    expect(discriminateUpdate({ pre_checkout_query: {} })).toBe('pre_checkout_query');
    expect(discriminateUpdate({ shipping_query: {} })).toBe('shipping_query');
  });
  it('returns unknown for empty / null / non-object', () => {
    expect(discriminateUpdate({})).toBe('unknown');
    expect(discriminateUpdate(null)).toBe('unknown');
    expect(discriminateUpdate('string')).toBe('unknown');
  });
  it('prioritizes message over edited_message when both present (defensive)', () => {
    expect(discriminateUpdate({ message: {}, edited_message: {} })).toBe('message');
  });
});

// ════════════════════════════════════════════════════════════════════
// getMe — preflight + spoof detection
// ════════════════════════════════════════════════════════════════════

describe('getMe — happy path', () => {
  it('fetches /bot<TOKEN>/getMe and returns bot info', async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeRes({
      body: {
        ok: true,
        result: {
          id: FAKE_BOT_ID,
          is_bot: true,
          first_name: 'Test Bot',
          username: 'testbot',
          can_join_groups: true,
          supports_inline_queries: false,
        },
      },
    }));
    globalThis.fetch = fetchMock as any;

    const info = await getMe(FAKE_CREDS);
    expect(info.id).toBe(FAKE_BOT_ID);
    expect(info.username).toBe('testbot');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = fetchMock.mock.calls[0]![0] as string;
    expect(url).toBe(`${TELEGRAM_API_BASE}/bot${FAKE_TOKEN}/getMe`);
  });

  it('honors custom baseUrl override (self-hosted Bot API)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeRes({
      body: { ok: true, result: { id: FAKE_BOT_ID, is_bot: true, first_name: 'X', username: 'x' } },
    }));
    globalThis.fetch = fetchMock as any;

    await getMe({ ...FAKE_CREDS, baseUrl: 'https://my-bot-api.example.com' });
    expect(fetchMock.mock.calls[0]![0]).toContain('https://my-bot-api.example.com');
  });

  it('strips trailing slash from baseUrl', async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeRes({
      body: { ok: true, result: { id: FAKE_BOT_ID, is_bot: true, first_name: 'X', username: 'x' } },
    }));
    globalThis.fetch = fetchMock as any;
    await getMe({ ...FAKE_CREDS, baseUrl: 'https://api.telegram.org/' });
    expect(fetchMock.mock.calls[0]![0]).not.toContain('//bot');  // no double slash
  });
});

describe('getMe — error mapping', () => {
  it('throws on missing token', async () => {
    await expect(getMe({})).rejects.toThrow(/accessToken credential is required/);
  });
  it('throws on malformed token', async () => {
    await expect(getMe({ accessToken: 'garbage' })).rejects.toThrow(/format invalid/);
  });

  it('throws TelegramApiError on 401 unauthorized', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' },
    })) as any;
    const err = await getMe(FAKE_CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.status).toBe(401);
    expect(err.description).toMatch(/Unauthorized/);
    expect(err.errorCode).toBe(401);
  });

  it('throws TelegramApiError on 404', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 404, body: { ok: false, description: 'Not Found' },
    })) as any;
    const err = await getMe(FAKE_CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
  });

  it('throws on JSON parse failure', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ notJson: true })) as any;
    const err = await getMe(FAKE_CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.description).toMatch(/invalid JSON/);
  });

  it('throws on missing result.id', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { ok: true, result: { is_bot: true } },  // missing id
    })) as any;
    const err = await getMe(FAKE_CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramApiError);
    expect(err.description).toMatch(/missing result.id/);
  });
});

describe('getMe — spoof detection', () => {
  it('throws TelegramBotIdMismatchError when response.id mismatches token prefix', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        ok: true,
        result: { id: 999999, is_bot: true, first_name: 'Spoofed', username: 'spoofed' },
      },
    })) as any;
    const err = await getMe(FAKE_CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(TelegramBotIdMismatchError);
    expect(err.tokenBotId).toBe(FAKE_BOT_ID);
    expect(err.responseBotId).toBe(999999);
  });

  it('does NOT throw when bot_id matches exactly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { ok: true, result: { id: FAKE_BOT_ID, is_bot: true, first_name: 'X', username: 'x' } },
    })) as any;
    const info = await getMe(FAKE_CREDS);
    expect(info.id).toBe(FAKE_BOT_ID);
  });
});
