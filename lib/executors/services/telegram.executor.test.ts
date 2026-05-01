// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/telegram.executor.test.ts — Fase 23.4
//
// Cubre:
//   · Dispatch: 5 handshake ops + 21 governed legacy
//   · Handshake-driven mode: useExactFieldNames + META_KEYS strip + Bot
//     API snake_case shape directo + sendMedia file → mediaKey remap
//   · Legacy n8n shape preservation: chatId/messageId camelCase +
//     additionalFields nested
//   · E2E adapter→executor regression: 5 ops handshake-path validados
//     end-to-end (lección 16.6 M.2 desde día 1)
//   · handleWebhook (trigger:webhook) — preserved + handshake-aware
//   · testConnection (getMe smoke)
//   · Error paths: missing chat_id/text/file, invalid mediaType, network
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { telegramExecutor } from './telegram.executor';
import { telegramHandshakeAdapter } from '@/lib/handshake/adapters/telegram';
import type { ResolvedIdentity } from '@/lib/handshake/adapters/types';

const FAKE_TOKEN = '123456789:AAEhBP0av7ELfake_test_token_xyz_padding';
const FAKE_CREDS: any = { accessToken: FAKE_TOKEN };

// ─────────────────────── fetch mocking utilities ───────────────────────

interface FetchCall {
  url:    string;
  method: string;
  body?:  unknown;
}

let fetchLog: FetchCall[] = [];
let responseQueue: Array<{ status?: number; body?: unknown; throwError?: Error }> = [];
const realFetch = globalThis.fetch;

function makeRes(opts: { status?: number; body?: unknown } = {}): Response {
  const status = opts.status ?? 200;
  return {
    ok:      status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers: new Headers({ 'content-type': 'application/json' }),
    json:    async () => opts.body ?? { ok: true, result: {} },
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

function installMockFetch() {
  globalThis.fetch = vi.fn(async (input: any, init: any = {}) => {
    const url    = typeof input === 'string' ? input : input?.url ?? String(input);
    const method = init.method ?? 'GET';
    let body: unknown = init.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { /* leave */ }
    }
    fetchLog.push({ url, method, body });

    const next = responseQueue.shift();
    if (!next) return makeRes({ body: { ok: true, result: {} } });
    if (next.throwError) throw next.throwError;
    return makeRes(next);
  }) as any;
}

beforeEach(() => {
  fetchLog = [];
  responseQueue = [];
  installMockFetch();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// adapter metadata
// ════════════════════════════════════════════════════════════════════

describe('telegramExecutor — metadata', () => {
  it('name is "Telegram"', () => {
    expect(telegramExecutor.name).toBe('Telegram');
  });
  it('supports 25 operations (24 legacy + 1 collapsed sendMedia)', () => {
    expect(telegramExecutor.supportedOperations!.length).toBe(25);
    expect(telegramExecutor.supportedOperations).toContain('message:sendMedia');
  });
  it('supports 4 contracts (governed/reciprocal/inbound/outbound)', () => {
    expect(telegramExecutor.supportedContracts).toEqual([
      'governed', 'reciprocal', 'inbound', 'outbound',
    ]);
  });
  it('5 ops have explicit non-governed contract (handshake-driven)', () => {
    expect(telegramExecutor.defaultContractPerOperation).toEqual({
      'message:sendMessage':     'reciprocal',
      'message:sendMedia':       'reciprocal',
      'message:editMessageText': 'outbound',
      'chat:get':                'inbound',
      'trigger:webhook':         'inbound',
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// dispatch — error paths
// ════════════════════════════════════════════════════════════════════

describe('execute dispatch', () => {
  it('returns error on unsupported operation', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'unknown', parameters: {}, credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unsupported operation/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:sendMessage — handshake mode
// ════════════════════════════════════════════════════════════════════

describe('message:sendMessage handshake mode', () => {
  it('POSTs to /bot<TOKEN>/sendMessage with snake_case body', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 42, chat: { id: 1, type: 'private' } } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, text: 'Hello',
      },
      credentials: FAKE_CREDS,
    } as any);

    const call = fetchLog[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toBe(`https://api.telegram.org/bot${FAKE_TOKEN}/sendMessage`);
    expect(call.body).toEqual({ chat_id: 1, text: 'Hello' });
  });

  it('strips ALL meta keys from body (resource/operation/apiMethod/useExactFieldNames/mediaType)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: {
        useExactFieldNames: true,
        resource: 'message', operation: 'sendMessage', apiMethod: 'sendMessage',
        mediaType: 'leak',
        chat_id: 1, text: 'Hello',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchLog[0]!.body).toEqual({ chat_id: 1, text: 'Hello' });
  });

  it('preserves optional handshake fields (parse_mode, disable_*, reply_to_message_id)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, text: 'Hello',
        parse_mode: 'MarkdownV2',
        disable_web_page_preview: true,
        disable_notification: false,
        reply_to_message_id: 99,
        message_thread_id: 5,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchLog[0]!.body).toMatchObject({
      chat_id: 1, text: 'Hello',
      parse_mode: 'MarkdownV2',
      disable_web_page_preview: true,
      disable_notification: false,
      reply_to_message_id: 99,
      message_thread_id: 5,
    });
  });

  it('preserves reply_markup composite from handshake', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    const kb = { inline_keyboard: [[{ text: 'OK', callback_data: 'ok' }]] };
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, text: 'Pick:',
        reply_markup: kb,
      },
      credentials: FAKE_CREDS,
    } as any);
    expect((fetchLog[0]!.body as any).reply_markup).toEqual(kb);
  });

  it('errors on missing chat_id', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: { useExactFieldNames: true, text: 'Hello' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/chat_id is required/);
  });

  it('errors on missing text', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: { useExactFieldNames: true, chat_id: 1 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/text is required/);
  });

  it('returns Bot API result as data (envelope unwrapped)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 42, text: 'Hello' } } });
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: { useExactFieldNames: true, chat_id: 1, text: 'Hello' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.data).toEqual({ message_id: 42, text: 'Hello' });
  });

  it('propagates Bot API error description', async () => {
    responseQueue.push({ body: { ok: false, description: 'Bad Request: chat not found', error_code: 400 } });
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: { useExactFieldNames: true, chat_id: 999, text: 'Hello' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/chat not found/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:sendMessage — legacy mode (back-compat)
// ════════════════════════════════════════════════════════════════════

describe('message:sendMessage legacy mode', () => {
  it('translates camelCase chatId → snake_case chat_id', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: { chatId: 1, text: 'Hello' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.body).toEqual({ chat_id: 1, text: 'Hello' });
  });

  it('flattens additionalFields nested object', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: {
        chatId: 1, text: 'Hello',
        additionalFields: {
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_to_message_id: 99,
        },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.body).toMatchObject({
      chat_id: 1, text: 'Hello',
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_to_message_id: 99,
    });
  });

  it('errors on legacy missing chatId', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: { text: 'Hello' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/chatId is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:sendMedia — handshake collapsed dispatch
// ════════════════════════════════════════════════════════════════════

describe('message:sendMedia handshake mode', () => {
  it('photo dispatches to /sendPhoto with file → photo remap', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, mediaType: 'photo',
        file: 'https://x.com/photo.jpg',
        caption: 'Look',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchLog[0]!.url).toContain('/sendPhoto');
    const body = fetchLog[0]!.body as any;
    expect(body.chat_id).toBe(1);
    expect(body.photo).toBe('https://x.com/photo.jpg');
    expect(body.caption).toBe('Look');
    // file should NOT appear (remapped)
    expect(body.file).toBeUndefined();
  });

  it('dispatches all 6 mediaType variants with correct mediaKey remap', async () => {
    const expectations: Array<[string, string, string]> = [
      ['photo',     'sendPhoto',     'photo'],
      ['document',  'sendDocument',  'document'],
      ['audio',     'sendAudio',     'audio'],
      ['video',     'sendVideo',     'video'],
      ['animation', 'sendAnimation', 'animation'],
      ['sticker',   'sendSticker',   'sticker'],
    ];
    for (const [mediaType, expectedUrl, mediaKey] of expectations) {
      fetchLog = [];
      responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
      await telegramExecutor.execute({
        resource: 'message', operation: 'sendMedia',
        parameters: {
          useExactFieldNames: true,
          chat_id: 1, mediaType,
          file: 'file_123',
        },
        credentials: FAKE_CREDS,
      } as any);
      expect(fetchLog[0]!.url).toContain(`/${expectedUrl}`);
      expect((fetchLog[0]!.body as any)[mediaKey]).toBe('file_123');
    }
  });

  it('case-insensitive mediaType (PHOTO → sendPhoto)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, mediaType: 'PHOTO',
        file: 'x',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('/sendPhoto');
  });

  it('strips mediaType from body (consumed by collapsed dispatcher)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, mediaType: 'photo', file: 'x',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect((fetchLog[0]!.body as any).mediaType).toBeUndefined();
  });

  it('errors on missing mediaType', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: { useExactFieldNames: true, chat_id: 1, file: 'x' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/mediaType is required/);
  });

  it('errors on invalid mediaType', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: { useExactFieldNames: true, chat_id: 1, mediaType: 'voice', file: 'x' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/invalid mediaType/);
  });

  it('errors on missing chat_id', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: { useExactFieldNames: true, mediaType: 'photo', file: 'x' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/chat_id is required/);
  });

  it('errors on missing file', async () => {
    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: { useExactFieldNames: true, chat_id: 1, mediaType: 'photo' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/file is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:editMessageText — handshake mode
// ════════════════════════════════════════════════════════════════════

describe('message:editMessageText handshake mode', () => {
  it('POSTs to /editMessageText with chat_id + message_id + text', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 42, text: 'Updated' } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'editMessageText',
      parameters: {
        useExactFieldNames: true,
        chat_id: 1, message_id: 42, text: 'Updated',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchLog[0]!.url).toContain('/editMessageText');
    expect(fetchLog[0]!.body).toMatchObject({
      chat_id: 1, message_id: 42, text: 'Updated',
    });
  });

  it('errors on missing chat_id / message_id / text', async () => {
    const cases = [
      { body: { useExactFieldNames: true, message_id: 1, text: 'X' }, expected: /chat_id is required/ },
      { body: { useExactFieldNames: true, chat_id: 1, text: 'X' }, expected: /message_id is required/ },
      { body: { useExactFieldNames: true, chat_id: 1, message_id: 1 }, expected: /text is required/ },
    ];
    for (const c of cases) {
      const res = await telegramExecutor.execute({
        resource: 'message', operation: 'editMessageText',
        parameters: c.body, credentials: FAKE_CREDS,
      } as any);
      expect(res.success).toBe(false);
      expect(res.error).toMatch(c.expected);
    }
  });

  it('legacy mode preserved (chatId/messageId/text)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'editMessageText',
      parameters: { chatId: 1, messageId: 42, text: 'Updated', additionalFields: { parse_mode: 'HTML' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.body).toMatchObject({
      chat_id: 1, message_id: 42, text: 'Updated', parse_mode: 'HTML',
    });
  });
});

// ════════════════════════════════════════════════════════════════════
// chat:get — handshake mode
// ════════════════════════════════════════════════════════════════════

describe('chat:get handshake mode', () => {
  it('POSTs to /getChat with chat_id', async () => {
    responseQueue.push({ body: { ok: true, result: { id: 1, type: 'private' } } });
    await telegramExecutor.execute({
      resource: 'chat', operation: 'get',
      parameters: { useExactFieldNames: true, chat_id: '@channel' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('/getChat');
    expect(fetchLog[0]!.body).toEqual({ chat_id: '@channel' });
  });

  it('errors on missing chat_id', async () => {
    const res = await telegramExecutor.execute({
      resource: 'chat', operation: 'get',
      parameters: { useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/chat_id is required/);
  });

  it('legacy mode preserved (chatId)', async () => {
    responseQueue.push({ body: { ok: true, result: { id: 1, type: 'private' } } });
    await telegramExecutor.execute({
      resource: 'chat', operation: 'get',
      parameters: { chatId: -1001234 },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.body).toEqual({ chat_id: -1001234 });
  });
});

// ════════════════════════════════════════════════════════════════════
// trigger:webhook — preserved (handshake inbound batch)
// ════════════════════════════════════════════════════════════════════

describe('trigger:webhook', () => {
  it('discriminates message update', async () => {
    const update = { update_id: 100, message: { message_id: 1, chat: { id: -100, type: 'group' }, text: 'Hi' } };
    const res = await telegramExecutor.execute({
      resource: 'trigger', operation: 'webhook',
      parameters: { body: update },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.event).toBe('message');
    expect(res.meta?.updateId).toBe(100);
  });

  it('discriminates callback_query update', async () => {
    const update = { update_id: 200, callback_query: { id: 'cb', data: 'btn' } };
    const res = await telegramExecutor.execute({
      resource: 'trigger', operation: 'webhook',
      parameters: { body: update },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.event).toBe('callback_query');
  });

  it('returns unknown for unrecognized update', async () => {
    const res = await telegramExecutor.execute({
      resource: 'trigger', operation: 'webhook',
      parameters: { body: { update_id: 1, custom: {} } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.event).toBe('unknown');
  });

  it('accepts raw payload (no body wrapper)', async () => {
    const update = { update_id: 1, message: {} };
    const res = await telegramExecutor.execute({
      resource: 'trigger', operation: 'webhook',
      parameters: update,
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.event).toBe('message');
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy ops preserved (governed back-compat)
// ════════════════════════════════════════════════════════════════════

describe('legacy governed ops preservation', () => {
  it('message:deleteMessage', async () => {
    responseQueue.push({ body: { ok: true, result: true } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'deleteMessage',
      parameters: { chatId: 1, messageId: 42 },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('/deleteMessage');
    expect(fetchLog[0]!.body).toEqual({ chat_id: 1, message_id: 42 });
  });

  it('message:sendPhoto (legacy individual op)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });
    await telegramExecutor.execute({
      resource: 'message', operation: 'sendPhoto',
      parameters: {
        chatId: 1, file: 'https://x.com/photo.jpg',
        additionalFields: { caption: 'Hello' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('/sendPhoto');
    expect(fetchLog[0]!.body).toMatchObject({ chat_id: 1, photo: 'https://x.com/photo.jpg', caption: 'Hello' });
  });

  it('chat:administrators', async () => {
    responseQueue.push({ body: { ok: true, result: [] } });
    await telegramExecutor.execute({
      resource: 'chat', operation: 'administrators',
      parameters: { chatId: 1 },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('/getChatAdministrators');
  });

  it('callback:answerQuery', async () => {
    responseQueue.push({ body: { ok: true, result: true } });
    await telegramExecutor.execute({
      resource: 'callback', operation: 'answerQuery',
      parameters: { callbackQueryId: 'cb-1', text: 'Got it' },
      credentials: FAKE_CREDS,
    } as any);
    expect(fetchLog[0]!.url).toContain('/answerCallbackQuery');
    expect(fetchLog[0]!.body).toEqual({ callback_query_id: 'cb-1', text: 'Got it' });
  });

  it('file:get with download flag adds downloadUrl', async () => {
    responseQueue.push({ body: { ok: true, result: { file_id: 'abc', file_path: 'photos/file_1.jpg' } } });
    const res = await telegramExecutor.execute({
      resource: 'file', operation: 'get',
      parameters: { fileId: 'abc', download: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.data?.downloadUrl).toBe(`https://api.telegram.org/file/bot${FAKE_TOKEN}/photos/file_1.jpg`);
  });
});

// ════════════════════════════════════════════════════════════════════
// E2E adapter→executor regression (lección 16.6 M.2 desde día 1)
// ════════════════════════════════════════════════════════════════════

const SNAPSHOT_SEND: any = {
  resource: 'message', operation: 'sendMessage',
  fields: [
    { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
    { name: 'text', nativeType: 'telegram:Text', dataType: 'Text', required: true, markupEscaped: true, maxLength: 4096 },
    { name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, markupEscaped: false, enumValues: ['MarkdownV2', 'HTML', 'Markdown'] },
    { name: 'reply_markup', nativeType: 'telegram:InlineKeyboard', dataType: 'InlineKeyboard', required: false, markupEscaped: false },
  ],
  requiredFields: ['chat_id', 'text'],
  opDescriptor: { name: 'message:sendMessage', apiMethod: 'sendMessage', resource: 'message', operation: 'sendMessage', identityCapture: 'response.message_id', hasInbound: true, hasOutbound: true },
};

const SNAPSHOT_MEDIA: any = {
  resource: 'message', operation: 'sendMedia',
  fields: [
    { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
    { name: 'mediaType', nativeType: 'telegram:MediaType', dataType: 'MediaType', required: true, markupEscaped: false, enumValues: ['photo', 'document', 'audio', 'video', 'animation', 'sticker'] },
    { name: 'file', nativeType: 'telegram:FileRef', dataType: 'FileRef', required: true, markupEscaped: false },
    { name: 'caption', nativeType: 'telegram:Caption', dataType: 'Caption', required: false, markupEscaped: true, maxLength: 1024 },
    { name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, markupEscaped: false },
  ],
  requiredFields: ['chat_id', 'mediaType', 'file'],
  opDescriptor: {
    name: 'message:sendMedia', apiMethod: 'sendMedia (collapsed)', resource: 'message', operation: 'sendMedia',
    identityCapture: 'response.message_id', hasInbound: true, hasOutbound: true,
    mediaTypeMethods: { photo: 'sendPhoto', document: 'sendDocument', audio: 'sendAudio', video: 'sendVideo', animation: 'sendAnimation', sticker: 'sendSticker' },
  },
};

const SNAPSHOT_EDIT: any = {
  resource: 'message', operation: 'editMessageText',
  fields: [
    { name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false },
    { name: 'message_id', nativeType: 'telegram:MessageId', dataType: 'MessageId', required: true, markupEscaped: false },
    { name: 'text', nativeType: 'telegram:Text', dataType: 'Text', required: true, markupEscaped: true, maxLength: 4096 },
    { name: 'parse_mode', nativeType: 'telegram:ParseMode', dataType: 'ParseMode', required: false, markupEscaped: false },
  ],
  requiredFields: ['chat_id', 'message_id', 'text'],
  opDescriptor: { name: 'message:editMessageText', apiMethod: 'editMessageText', resource: 'message', operation: 'editMessageText', identityCapture: 'externalId.message_id', hasInbound: false, hasOutbound: true },
};

const SNAPSHOT_CHAT: any = {
  resource: 'chat', operation: 'get',
  fields: [{ name: 'chat_id', nativeType: 'telegram:ChatId', dataType: 'ChatId', required: true, markupEscaped: false }],
  requiredFields: ['chat_id'],
  opDescriptor: { name: 'chat:get', apiMethod: 'getChat', resource: 'chat', operation: 'get', identityCapture: 'none', hasInbound: true, hasOutbound: false },
};

describe('E2E adapter→executor regression', () => {
  it('message:sendMessage — adapter assemble → executor → identity Path A', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 99, chat: { id: -100, type: 'group' }, text: 'Hello' } } });

    const params = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_SEND,
      resolvedOutbound: { chat_id: -100, text: 'Hello' },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: telegramHandshakeAdapter.actionProfile('message', 'sendMessage'),
    });

    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchLog[0]!.body).toMatchObject({ chat_id: -100, text: 'Hello' });

    // Adapter parser extracts identity from raw Bot API result
    const parsed = telegramHandshakeAdapter.parseResponse(
      res, telegramHandshakeAdapter.actionProfile('message', 'sendMessage'),
    );
    expect(parsed[0]!.identity).toEqual({ externalId: '99' });
    expect(parsed[0]!.fields._externalId).toBe('99');
    expect(parsed[0]!.fields.chat_id).toBe(-100);
  });

  it('message:sendMessage — auto-escape integration (parse_mode triggers escape)', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 1 } } });

    const params = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_SEND,
      resolvedOutbound: {
        chat_id: 1,
        text: 'Hello.world!',
        parse_mode: 'MarkdownV2',
      },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: telegramHandshakeAdapter.actionProfile('message', 'sendMessage'),
    });

    await telegramExecutor.execute({
      resource: 'message', operation: 'sendMessage',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    // Adapter pre-escaped the text before passing to executor
    expect((fetchLog[0]!.body as any).text).toBe('Hello\\.world\\!');
  });

  it('message:sendMedia — adapter resolves apiMethod → executor remaps file → mediaKey', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 7 } } });

    const params = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_MEDIA,
      resolvedOutbound: {
        chat_id: 1, mediaType: 'photo',
        file: 'https://x.com/photo.jpg',
        caption: 'Hello',
      },
      identity: { kind: 'none' } as ResolvedIdentity,
      profile: telegramHandshakeAdapter.actionProfile('message', 'sendMedia'),
    });

    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'sendMedia',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchLog[0]!.url).toContain('/sendPhoto');
    expect(fetchLog[0]!.body).toMatchObject({
      chat_id: 1,
      photo: 'https://x.com/photo.jpg',
      caption: 'Hello',
    });
    expect((fetchLog[0]!.body as any).file).toBeUndefined();
    expect((fetchLog[0]!.body as any).mediaType).toBeUndefined();
  });

  it('message:editMessageText — externalId message_id locator', async () => {
    responseQueue.push({ body: { ok: true, result: { message_id: 42, text: 'Updated' } } });

    const params = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_EDIT,
      resolvedOutbound: { chat_id: 1, text: 'Updated' },
      identity: { kind: 'externalId', value: 42, serviceField: 'message_id' } as ResolvedIdentity,
      profile: telegramHandshakeAdapter.actionProfile('message', 'editMessageText'),
    });

    const res = await telegramExecutor.execute({
      resource: 'message', operation: 'editMessageText',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchLog[0]!.body).toMatchObject({
      chat_id: 1, message_id: 42, text: 'Updated',
    });
  });

  it('chat:get — externalId chat_id locator → flat Chat fields', async () => {
    responseQueue.push({ body: { ok: true, result: { id: -100, type: 'supergroup', title: 'Group', member_count: 42 } } });

    const params = telegramHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: SNAPSHOT_CHAT,
      resolvedOutbound: {},
      identity: { kind: 'externalId', value: -100, serviceField: 'chat_id' } as ResolvedIdentity,
      profile: telegramHandshakeAdapter.actionProfile('chat', 'get'),
    });

    const res = await telegramExecutor.execute({
      resource: 'chat', operation: 'get',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchLog[0]!.body).toEqual({ chat_id: -100 });

    const parsed = telegramHandshakeAdapter.parseResponse(
      res, telegramHandshakeAdapter.actionProfile('chat', 'get'),
    );
    expect(parsed[0]!.fields.title).toBe('Group');
    expect(parsed[0]!.fields.member_count).toBe(42);
    expect(parsed[0]!.identity).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('returns success on getMe 200 ok=true', async () => {
    responseQueue.push({ body: { ok: true, result: { id: 1, is_bot: true, username: 'bot' } } });
    const r = await telegramExecutor.testConnection!(FAKE_CREDS);
    expect(r.success).toBe(true);
  });

  it('returns failure on Bot API ok=false', async () => {
    responseQueue.push({ body: { ok: false, description: 'Unauthorized', error_code: 401 } });
    const r = await telegramExecutor.testConnection!(FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Unauthorized/);
  });
});
