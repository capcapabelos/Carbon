// ═══════════════════════════════════════════════════════════════════
// lib/nodes/credentials/testers/telegram.tester.test.ts — Fase 23.5
//
// Tests del tester upgrade real-preflight (Fase 23.5 mini-hardening).
// Pre-23.5 era raw fetch al `/getMe` sin friendly-error mapping ni spoof
// detection. Esta suite cubre:
//   · validateFormat — token shape vía isValidBotToken (schema layer),
//     baseUrl URL well-formed.
//   · Format-only mode vía `TELEGRAM_TESTER_FORMAT_ONLY=1`.
//   · Real preflight 200 — bot info parsing (id/username/first_name/
//     capability flags) + spoof detection delegada.
//   · Real preflight 401/403/404/429/5xx → friendly errors.
//   · Network errors (ECONNREFUSED, ETIMEDOUT, ENOTFOUND).
//   · Bot ID mismatch (token prefix vs response.id) → spoof guidance.
//   · normalizeCredentialType — accepts variants (telegram, telegramApi,
//     accessToken, telegramBot).
//   · TestResult shape canonical.
//
// Pattern: mock `globalThis.fetch` (lo que el schema layer invoca via
// retryFetch dentro de `getMe`). Paridad con stripe.tester.test Fase 21.5
// y supabase.tester.test Fase 22.5.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { telegramTester } from './telegram.tester';

const realFetch = globalThis.fetch;
const FAKE_TOKEN = '123456789:AAEhBP0av7ELfake_test_token_xyz_padding';
const FAKE_BOT_ID = 123456789;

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
    statusText: 'OK',
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => opts.body ?? {},
    text:    async () => JSON.stringify(opts.body ?? {}),
  } as unknown as Response;
}

const FAKE_CREDS = { accessToken: FAKE_TOKEN };

const FAKE_VALID_BOT_INFO = {
  ok: true,
  result: {
    id: FAKE_BOT_ID,
    is_bot: true,
    first_name: 'Test Bot',
    username: 'testbot',
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_inline_queries: true,
  },
};

beforeEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.TELEGRAM_TESTER_FORMAT_ONLY;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.TELEGRAM_TESTER_FORMAT_ONLY;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// service / supportedTypes shape
// ════════════════════════════════════════════════════════════════════

describe('TelegramTester shape', () => {
  it('exposes service = "telegram"', () => {
    expect(telegramTester.service).toBe('telegram');
  });
  it('exposes canonical supportedTypes', () => {
    expect(telegramTester.supportedTypes).toContain('telegram');
    expect(telegramTester.supportedTypes).toContain('telegramApi');
    expect(telegramTester.supportedTypes).toContain('accessToken');
  });
});

// ════════════════════════════════════════════════════════════════════
// normalizeCredentialType
// ════════════════════════════════════════════════════════════════════

describe('normalizeCredentialType (via test() routing)', () => {
  beforeEach(() => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
  });

  it('accepts "telegram"', async () => {
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
  it('accepts "telegramApi"', async () => {
    const r = await telegramTester.test('telegramApi', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
  it('accepts "accessToken" (alias)', async () => {
    const r = await telegramTester.test('accessToken', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
  it('accepts "telegramBot" alias', async () => {
    const r = await telegramTester.test('telegramBot', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
  it('case-insensitive variants', async () => {
    const r1 = await telegramTester.test('TelegramApi', FAKE_CREDS);
    expect(r1.success).toBe(true);
    const r2 = await telegramTester.test('TELEGRAM', FAKE_CREDS);
    expect(r2.success).toBe(true);
  });
  it('rejects unknown credential types', async () => {
    const r = await telegramTester.test('slack', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Unsupported credential type/);
  });
});

// ════════════════════════════════════════════════════════════════════
// validateFormat (token)
// ════════════════════════════════════════════════════════════════════

describe('validateFormat (accessToken)', () => {
  it('rejects missing accessToken', async () => {
    const r = await telegramTester.test('telegram', {});
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Bot token es obligatorio/);
  });

  it('rejects malformed token (too short)', async () => {
    const r = await telegramTester.test('telegram', { accessToken: 'garbage' });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/format invalid/);
  });

  it('rejects token without colon separator', async () => {
    const r = await telegramTester.test('telegram', {
      accessToken: '123456789AAEhBP0av7ELfake_test_token_xyz_padding',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/format invalid/);
  });

  it('rejects token with non-numeric bot_id', async () => {
    const r = await telegramTester.test('telegram', {
      accessToken: 'abc456:' + 'a'.repeat(35),
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/format invalid/);
  });

  it('rejects too-short secret part (<35 chars)', async () => {
    const r = await telegramTester.test('telegram', {
      accessToken: '123456789:' + 'a'.repeat(34),
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/format invalid/);
  });

  it('accepts token alias for accessToken', async () => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
    const r = await telegramTester.test('telegram', { token: FAKE_TOKEN });
    expect(r.success).toBe(true);
  });

  it('accepts botToken alias', async () => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
    const r = await telegramTester.test('telegram', { botToken: FAKE_TOKEN });
    expect(r.success).toBe(true);
  });
});

describe('validateFormat (baseUrl)', () => {
  it('accepts valid baseUrl override', async () => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
    const r = await telegramTester.test('telegram', {
      ...FAKE_CREDS, baseUrl: 'https://my-bot-api.example.com',
    });
    expect(r.success).toBe(true);
  });

  it('rejects malformed baseUrl', async () => {
    const r = await telegramTester.test('telegram', {
      ...FAKE_CREDS, baseUrl: 'not a url',
    });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Base URL invalid/);
  });

  it('accepts empty/missing baseUrl (uses default)', async () => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Format-only mode
// ════════════════════════════════════════════════════════════════════

describe('format-only mode (TELEGRAM_TESTER_FORMAT_ONLY=1)', () => {
  beforeEach(() => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
  });

  it('skips network call and returns format OK', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.note).toMatch(/skipped/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('config exposes botId extracted from token', async () => {
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.data?.config?.botId).toBe(FAKE_BOT_ID);
  });

  it('config exposes default baseUrl when not provided', async () => {
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.data?.config?.baseUrl).toBe('https://api.telegram.org');
  });

  it('config exposes custom baseUrl override', async () => {
    const r = await telegramTester.test('telegram', {
      ...FAKE_CREDS, baseUrl: 'https://my-bot-api.example.com',
    });
    expect(r.data?.config?.baseUrl).toBe('https://my-bot-api.example.com');
  });

  it('config exposes defaultParseMode when set', async () => {
    const r = await telegramTester.test('telegram', {
      ...FAKE_CREDS, defaultParseMode: 'MarkdownV2',
    });
    expect(r.data?.config?.defaultParseMode).toBe('MarkdownV2');
  });

  it('flags hasAccessToken true', async () => {
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.data?.config?.hasAccessToken).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — happy path
// ════════════════════════════════════════════════════════════════════

describe('real preflight — 200 OK', () => {
  it('returns success with bot info + capabilities', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: FAKE_VALID_BOT_INFO })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.botId).toBe(FAKE_BOT_ID);
    expect(r.data?.botName).toBe('Test Bot');
    expect(r.data?.username).toBe('testbot');
    expect(r.data?.capabilities).toEqual({
      canJoinGroups:           true,
      canReadAllGroupMessages: false,
      supportsInlineQueries:   true,
    });
  });

  it('renders message with bot username + ID', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: FAKE_VALID_BOT_INFO })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.data?.message).toMatch(/@testbot/);
    expect(r.data?.message).toMatch(/123456789/);
  });

  it('exposes baseUrl in success data', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: FAKE_VALID_BOT_INFO })) as any;
    const r = await telegramTester.test('telegram', {
      ...FAKE_CREDS, baseUrl: 'https://my-bot-api.example.com',
    });
    expect(r.data?.baseUrl).toBe('https://my-bot-api.example.com');
  });

  it('handles missing capability flags gracefully', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      body: { ok: true, result: { id: FAKE_BOT_ID, is_bot: true, first_name: 'X', username: 'x' } },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data?.capabilities?.canJoinGroups).toBe(false);
    expect(r.data?.capabilities?.supportsInlineQueries).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Real preflight — error mapping
// ════════════════════════════════════════════════════════════════════

describe('real preflight — friendly error mapping', () => {
  it('401 → invalid bot token guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Invalid bot token/);
    expect(r.error).toMatch(/BotFather/);
  });

  it('403 → forbidden guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 403, body: { ok: false, error_code: 403, description: 'Forbidden' },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Forbidden/);
  });

  it('404 → endpoint not found guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 404, body: { ok: false, description: 'Not Found' },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Endpoint not found/);
  });

  it('429 → rate limit / flood control guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 429, body: { ok: false, description: 'Too Many Requests: retry after 30' },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/flood control|Rate limited/i);
  });

  it('500/502/503/504 → service error guidance', async () => {
    for (const status of [500, 502, 503, 504]) {
      globalThis.fetch = vi.fn(async () => makeRes({
        status, body: { ok: false, description: 'Server Error' },
      })) as any;
      const r = await telegramTester.test('telegram', FAKE_CREDS);
      expect(r.success).toBe(false);
      expect(r.error).toMatch(/service error/i);
    }
  }, 120_000);

  it('invalid result shape → guidance', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      body: { ok: true, result: { is_bot: true, first_name: 'X' } },  // no id
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/missing bot info/);
  });
});

describe('real preflight — network errors', () => {
  it('ECONNREFUSED → connection refused guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('fetch failed: ECONNREFUSED'); }) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/connection refused/);
  }, 30_000);

  it('ETIMEDOUT → timeout guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('ETIMEDOUT'); }) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/timed out/);
  }, 30_000);

  it('ENOTFOUND → DNS guidance', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('getaddrinfo ENOTFOUND api.telegram.org'); }) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/host not found|DNS/);
  }, 30_000);
});

// ════════════════════════════════════════════════════════════════════
// Spoof detection — bot.id mismatch
// ════════════════════════════════════════════════════════════════════

describe('real preflight — bot.id mismatch (spoof detection)', () => {
  it('returns specific error when response.id mismatches token prefix', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      body: {
        ok: true,
        result: { id: 999999, is_bot: true, first_name: 'Spoofed', username: 'spoofed' },
      },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/Bot ID mismatch/);
    expect(r.error).toMatch(/123456789/);
    expect(r.error).toMatch(/999999/);
  });

  it('does NOT trigger when bot.id matches exactly', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      body: { ok: true, result: { id: FAKE_BOT_ID, is_bot: true, first_name: 'X', username: 'x' } },
    })) as any;
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// TestResult shape canonical
// ════════════════════════════════════════════════════════════════════

describe('TestResult shape', () => {
  it('success result has data + no error', async () => {
    process.env.TELEGRAM_TESTER_FORMAT_ONLY = '1';
    const r = await telegramTester.test('telegram', FAKE_CREDS);
    expect(r.success).toBe(true);
    expect(r.data).toBeTruthy();
    expect(r.error).toBeUndefined();
  });

  it('failure result has error + no data', async () => {
    const r = await telegramTester.test('telegram', { accessToken: '' });
    expect(r.success).toBe(false);
    expect(typeof r.error).toBe('string');
    expect(r.data).toBeUndefined();
  });
});
