// ═══════════════════════════════════════════════════════════════════
// lib/services/whatsapp/schema.test.ts — Fase 28.1
//
// Test suite covers:
//   · Operation catalog enumeration (5 messaging + 1 trigger)
//   · Field descriptors per op (required/optional, enum values, max lengths)
//   · Native types catalog (29 entries)
//   · Format validation helpers (E.164, template name, language code,
//     WABA ID, phone number ID, media ID, WAMID)
//   · Update field discrimination (10 update types + 6 sub-types within
//     messages, deliveryStatuses)
//   · getWABA preflight + spoof detection (paridad Telegram bot.id Fase
//     23.1, Stripe livemode 21.1, Supabase host 22.1)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  WHATSAPP_API_BASE,
  WHATSAPP_API_VERSION,
  WhatsAppApiError,
  WhatsAppBusinessAccountMismatchError,
  buildUrl,
  discriminateMessageEvent,
  discriminateUpdate,
  getApiBase,
  getApiVersion,
  getBusinessAccountId,
  getOperationSchema,
  getUpdateSchema,
  getWABA,
  isValidE164,
  isValidLanguageCode,
  isValidMediaId,
  isValidPhoneNumberId,
  isValidTemplateName,
  isValidWABAId,
  isValidWAMID,
  isValidWhatsAppOperation,
  listNativeTypes,
  listOperations,
  type WhatsAppOperationName,
  type WhatsAppUpdateField,
} from './schema';

// ────────────────────────────────────────────────────────────────────
// fetch mock helpers
// ────────────────────────────────────────────────────────────────────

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
};

// ════════════════════════════════════════════════════════════════════
// Operation catalog
// ════════════════════════════════════════════════════════════════════

describe('listOperations', () => {
  it('returns 6 operations (5 messaging + 1 trigger)', () => {
    const ops = listOperations();
    expect(ops).toHaveLength(6);
    const names = ops.map((o) => o.name).sort();
    expect(names).toEqual([
      'media:get',
      'message:send',
      'message:sendInteractive',
      'message:sendMedia',
      'message:sendTemplate',
      'trigger:webhook',
    ]);
  });

  it('every op has resource + operation + contract + httpMethod + identityCapture', () => {
    for (const op of listOperations()) {
      expect(op.resource).toBeTruthy();
      expect(op.operation).toBeTruthy();
      expect(['reciprocal', 'outbound', 'inbound']).toContain(op.contract);
      expect(['POST', 'GET', 'DELETE']).toContain(op.httpMethod);
      expect(['response.messages[0].id', 'composite.update', 'none']).toContain(op.identityCapture);
    }
  });

  it('all 5 messaging ops use POST + /{phoneNumberId}/messages endpoint', () => {
    for (const opName of ['message:send', 'message:sendMedia', 'message:sendTemplate', 'message:sendInteractive'] as WhatsAppOperationName[]) {
      const op = getOperationSchema(opName);
      expect(op.httpMethod).toBe('POST');
      expect(op.endpointPath).toBe('/{phoneNumberId}/messages');
      expect(op.identityCapture).toBe('response.messages[0].id');
    }
  });

  it('trigger:webhook is inbound contract with composite identity', () => {
    const op = getOperationSchema('trigger:webhook');
    expect(op.contract).toBe('inbound');
    expect(op.identityCapture).toBe('composite.update');
    expect(op.hasInbound).toBe(true);
    expect(op.hasOutbound).toBe(false);
  });

  it('media:get is outbound with no identity capture (read-only)', () => {
    const op = getOperationSchema('media:get');
    expect(op.contract).toBe('outbound');
    expect(op.identityCapture).toBe('none');
    expect(op.httpMethod).toBe('GET');
  });
});

describe('getOperationSchema', () => {
  it('returns deep-cloned schema (mutation-safe)', () => {
    const a = getOperationSchema('message:send');
    const b = getOperationSchema('message:send');
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });

  it('throws on unknown op name', () => {
    expect(() => getOperationSchema('message:unknownOp')).toThrow(/unknown operation/);
  });
});

describe('isValidWhatsAppOperation', () => {
  it.each([
    'message:send',
    'message:sendMedia',
    'message:sendTemplate',
    'message:sendInteractive',
    'media:get',
    'trigger:webhook',
  ])('accepts canonical op "%s"', (op) => {
    expect(isValidWhatsAppOperation(op)).toBe(true);
  });

  it.each(['', 'message:foo', 'media:upload', 'media:delete', 'unknown:op'])(
    'rejects "%s"',
    (op) => {
      expect(isValidWhatsAppOperation(op)).toBe(false);
    },
  );
});

// ════════════════════════════════════════════════════════════════════
// Field descriptors per op
// ════════════════════════════════════════════════════════════════════

describe('message:send fields', () => {
  it('declares messageType discriminator with text/location/contacts enum', () => {
    const op = getOperationSchema('message:send');
    const msgType = op.fields.find((f) => f.name === 'messageType');
    expect(msgType?.required).toBe(true);
    expect(msgType?.enumValues).toEqual(['text', 'location', 'contacts']);
  });

  it('text body has 4096 char max length', () => {
    const op = getOperationSchema('message:send');
    const text = op.fields.find((f) => f.name === 'textBody');
    expect(text?.maxLength).toBe(4096);
  });

  it('phoneNumberId + to are required; textBody is optional (depends on messageType)', () => {
    const op = getOperationSchema('message:send');
    const required = op.fields.filter((f) => f.required).map((f) => f.name);
    expect(required).toContain('phoneNumberId');
    expect(required).toContain('to');
    expect(required).toContain('messageType');
    expect(required).not.toContain('textBody');  // depends on messageType=text
  });
});

describe('message:sendMedia fields', () => {
  it('declares mediaType + mediaSource discriminators', () => {
    const op = getOperationSchema('message:sendMedia');
    const mediaType = op.fields.find((f) => f.name === 'mediaType');
    expect(mediaType?.required).toBe(true);
    expect(mediaType?.enumValues).toEqual(['image', 'audio', 'video', 'document']);

    const mediaSource = op.fields.find((f) => f.name === 'mediaSource');
    expect(mediaSource?.required).toBe(true);
    expect(mediaSource?.enumValues).toEqual(['link', 'id']);
  });

  it('mediaTypeBodyKey maps 4 media types to body keys', () => {
    const op = getOperationSchema('message:sendMedia');
    expect(op.mediaTypeBodyKey).toEqual({
      image:    'image',
      audio:    'audio',
      video:    'video',
      document: 'document',
    });
  });

  it('caption has 1024 char max length per Meta spec', () => {
    const op = getOperationSchema('message:sendMedia');
    const caption = op.fields.find((f) => f.name === 'caption');
    expect(caption?.maxLength).toBe(1024);
  });
});

describe('message:sendTemplate fields', () => {
  it('templateName + languageCode are required (Meta-mandated)', () => {
    const op = getOperationSchema('message:sendTemplate');
    const required = op.fields.filter((f) => f.required).map((f) => f.name);
    expect(required).toContain('templateName');
    expect(required).toContain('languageCode');
  });

  it('templateName has 512 char max length', () => {
    const op = getOperationSchema('message:sendTemplate');
    const name = op.fields.find((f) => f.name === 'templateName');
    expect(name?.maxLength).toBe(512);
  });
});

describe('message:sendInteractive fields', () => {
  it('declares interactiveType (button/list) discriminator', () => {
    const op = getOperationSchema('message:sendInteractive');
    const t = op.fields.find((f) => f.name === 'interactiveType');
    expect(t?.required).toBe(true);
    expect(t?.enumValues).toEqual(['button', 'list']);
  });

  it('body has 1024 char max length, header/footer 60', () => {
    const op = getOperationSchema('message:sendInteractive');
    expect(op.fields.find((f) => f.name === 'body')?.maxLength).toBe(1024);
    expect(op.fields.find((f) => f.name === 'header')?.maxLength).toBe(60);
    expect(op.fields.find((f) => f.name === 'footer')?.maxLength).toBe(60);
    expect(op.fields.find((f) => f.name === 'listButtonText')?.maxLength).toBe(20);
  });
});

describe('media:get fields', () => {
  it('mediaId is the only required field', () => {
    const op = getOperationSchema('media:get');
    expect(op.fields).toHaveLength(1);
    expect(op.fields[0].name).toBe('mediaId');
    expect(op.fields[0].required).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Native types catalog
// ════════════════════════════════════════════════════════════════════

describe('listNativeTypes', () => {
  it('returns 29 native types namespaced whatsapp:', () => {
    const types = listNativeTypes();
    expect(types).toHaveLength(29);
    expect(types.every((t) => t.nativeType.startsWith('whatsapp:'))).toBe(true);
  });

  it('every type has a canonical resolution', () => {
    const validCanonical = ['String', 'Integer', 'Long', 'Double', 'Boolean', 'Text', 'Enum', 'URL', 'Object'];
    for (const t of listNativeTypes()) {
      expect(validCanonical).toContain(t.canonical);
    }
  });

  it('includes all 5 identifier types', () => {
    const names = listNativeTypes().map((t) => t.nativeType);
    expect(names).toContain('whatsapp:PhoneNumberId');
    expect(names).toContain('whatsapp:RecipientPhoneE164');
    expect(names).toContain('whatsapp:MessageId');
    expect(names).toContain('whatsapp:WAMID');
    expect(names).toContain('whatsapp:MediaId');
  });

  it('media types use Enum or URL canonical', () => {
    const types = listNativeTypes();
    expect(types.find((t) => t.nativeType === 'whatsapp:MediaType')?.canonical).toBe('Enum');
    expect(types.find((t) => t.nativeType === 'whatsapp:MediaSource')?.canonical).toBe('Enum');
    expect(types.find((t) => t.nativeType === 'whatsapp:MediaLink')?.canonical).toBe('URL');
  });

  it('interactive types include 4 entries', () => {
    const interactive = listNativeTypes().filter((t) =>
      t.nativeType.startsWith('whatsapp:Interactive')
    );
    expect(interactive).toHaveLength(4);
  });
});

// ════════════════════════════════════════════════════════════════════
// Format validation helpers
// ════════════════════════════════════════════════════════════════════

describe('isValidE164', () => {
  it.each([
    '+15555550100',
    '15555550100',          // optional leading +
    '+447911123456',         // UK
    '+34666123456',          // Spain
    '+8613800138000',        // China 13-digit
    '+5491134567890',        // Argentina mobile (long)
  ])('accepts valid E.164 "%s"', (phone) => {
    expect(isValidE164(phone)).toBe(true);
  });

  it.each([
    '',                      // empty
    '   ',                   // whitespace
    '0123456789',            // starts with 0
    '+0555550100',           // starts with +0
    '+1 555-555-0100',       // contains spaces/dashes
    '+1(555)555-0100',       // contains parens
    'phone',                 // alpha
    '+1234',                 // too short (< 7 digits total)
    '+12345678901234567',    // too long (> 15 digits total)
    '12345',                 // too short
  ])('rejects "%s"', (phone) => {
    expect(isValidE164(phone)).toBe(false);
  });

  it('rejects non-string inputs', () => {
    expect(isValidE164(null as any)).toBe(false);
    expect(isValidE164(undefined as any)).toBe(false);
    expect(isValidE164(123 as any)).toBe(false);
    expect(isValidE164({} as any)).toBe(false);
  });
});

describe('isValidTemplateName', () => {
  it.each([
    'order_confirmation',
    'welcome_message',
    'a',                     // 1 char minimum
    'abc123_xyz',
    '_underscore_first',     // underscore-only OK
    '0',                     // single digit OK
    'a'.repeat(512),         // max length
  ])('accepts valid template name "%s"', (name) => {
    expect(isValidTemplateName(name)).toBe(true);
  });

  it.each([
    '',                      // empty
    'a'.repeat(513),         // too long
    'Order_Confirmation',    // uppercase rejected
    'order-confirmation',    // hyphen rejected
    'order confirmation',    // space rejected
    'order.confirmation',    // dot rejected
    'name@email',            // special chars
  ])('rejects "%s"', (name) => {
    expect(isValidTemplateName(name)).toBe(false);
  });
});

describe('isValidLanguageCode', () => {
  it.each([
    'en', 'es', 'fr',        // 2-letter
    'eng', 'spa', 'fra',     // 3-letter
    'en_US', 'es_MX', 'pt_BR', 'zh_CN', 'pt_PT',
    'en-US',                 // hyphen variant rejected — Meta uses underscore
  ])('case "%s"', (code) => {
    const expected = code === 'en-US' ? false : true;
    expect(isValidLanguageCode(code)).toBe(expected);
  });

  it.each([
    '',
    'a',                     // too short
    'abcd',                  // 4 letters
    '12_US',                 // numeric primary
    'en_USA1',               // region too long? — actually 4 chars OK (USA1 is 4)
  ])('rejects edge cases "%s"', (code) => {
    if (code === 'en_USA1') {
      expect(isValidLanguageCode(code)).toBe(false); // region ≤3 chars
    } else {
      expect(isValidLanguageCode(code)).toBe(false);
    }
  });
});

describe('isValidWABAId', () => {
  it.each(['1', '12345', '12345678901234567890'])('accepts numeric "%s"', (id) => {
    expect(isValidWABAId(id)).toBe(true);
  });

  it.each([
    '',
    '01234',                       // leading zero
    'abc',
    '1.5',
    '123456789012345678901',       // 21 digits (1 + 20 more)
    '123 456',
  ])('rejects "%s"', (id) => {
    expect(isValidWABAId(id)).toBe(false);
  });
});

describe('isValidPhoneNumberId', () => {
  it('uses same rules as WABA ID', () => {
    expect(isValidPhoneNumberId('123456789012345')).toBe(true);
    expect(isValidPhoneNumberId('012345')).toBe(false);
    expect(isValidPhoneNumberId('abc')).toBe(false);
  });
});

describe('isValidMediaId', () => {
  it.each([
    '1234567890',            // 10 chars min
    'abcDEF_-1234567890',
    'A'.repeat(50),
    'A'.repeat(256),         // max
  ])('accepts "%s"', (id) => {
    expect(isValidMediaId(id)).toBe(true);
  });

  it.each([
    '',
    'short',                 // too short
    'A'.repeat(257),         // too long
    'invalid char!',
    'with space',
  ])('rejects "%s"', (id) => {
    expect(isValidMediaId(id)).toBe(false);
  });
});

describe('isValidWAMID', () => {
  it.each([
    'wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=',
    'wamid.ABCdef0123456789012345==',
  ])('accepts real-world wamid shape "%s"', (wamid) => {
    expect(isValidWAMID(wamid)).toBe(true);
  });

  it.each([
    '',
    'wamid.',                       // empty payload
    'wamid.short',                   // too short payload
    'WAMID.HBgL...',                 // wrong prefix case
    'msg.HBgL12345678901234567890',  // wrong prefix
  ])('rejects "%s"', (wamid) => {
    expect(isValidWAMID(wamid)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Update schema + discrimination
// ════════════════════════════════════════════════════════════════════

describe('getUpdateSchema', () => {
  it('declares 10 update fields per Meta spec', () => {
    const s = getUpdateSchema();
    expect(s.updateFields).toHaveLength(10);
    expect(s.updateFields).toContain('messages');
    expect(s.updateFields).toContain('message_template_status_update');
    expect(s.updateFields).toContain('account_review_update');
  });

  it('declares 2 message event sub-types (incoming/status)', () => {
    const s = getUpdateSchema();
    expect(s.messageEventTypes).toEqual(['incoming', 'status']);
  });

  it('declares 5 delivery statuses', () => {
    const s = getUpdateSchema();
    // Alphabetic sort: 'delete' < 'deliver' (idx 4: 'e' < 'i')
    expect([...s.deliveryStatuses].sort()).toEqual(['deleted', 'delivered', 'failed', 'read', 'sent']);
  });

  it('exposes flatFields for OT inbound binding', () => {
    const s = getUpdateSchema();
    const names = s.flatFields.map((f) => f.name);
    expect(names).toContain('field');
    expect(names).toContain('entryId');
    expect(names).toContain('wamid');
    expect(names).toContain('senderPhone');
    expect(names).toContain('text');
    expect(names).toContain('status');
  });
});

describe('discriminateUpdate', () => {
  it.each([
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
  ])('discriminates "%s" field correctly', (f) => {
    expect(discriminateUpdate({ field: f, value: {} })).toBe(f as WhatsAppUpdateField);
  });

  it('returns "unknown" for unrecognized field', () => {
    expect(discriminateUpdate({ field: 'new_field_meta_added_later', value: {} })).toBe('unknown');
  });

  it('returns "unknown" for null/non-object/missing field', () => {
    expect(discriminateUpdate(null)).toBe('unknown');
    expect(discriminateUpdate(undefined)).toBe('unknown');
    expect(discriminateUpdate({})).toBe('unknown');
    expect(discriminateUpdate({ field: 123 })).toBe('unknown');
  });
});

describe('discriminateMessageEvent', () => {
  it('returns "incoming" when value.messages is non-empty array', () => {
    expect(discriminateMessageEvent({ messages: [{ id: 'wamid.x' }] })).toBe('incoming');
  });

  it('returns "status" when value.statuses is non-empty array', () => {
    expect(discriminateMessageEvent({ statuses: [{ id: 'wamid.y', status: 'delivered' }] })).toBe('status');
  });

  it('returns "unknown" when both empty/missing', () => {
    expect(discriminateMessageEvent({})).toBe('unknown');
    expect(discriminateMessageEvent({ messages: [] })).toBe('unknown');
    expect(discriminateMessageEvent({ statuses: [] })).toBe('unknown');
    expect(discriminateMessageEvent(null)).toBe('unknown');
  });

  it('prefers incoming when both present (defensive — Meta specs forbid this)', () => {
    expect(discriminateMessageEvent({
      messages: [{ id: 'wamid.x' }],
      statuses: [{ id: 'wamid.y', status: 'sent' }],
    })).toBe('incoming');
  });
});

// ════════════════════════════════════════════════════════════════════
// Auth helpers
// ════════════════════════════════════════════════════════════════════

describe('auth helpers', () => {
  it('getApiBase returns Graph API host by default', () => {
    expect(getApiBase({})).toBe(WHATSAPP_API_BASE);
    expect(WHATSAPP_API_BASE).toBe('https://graph.facebook.com');
  });

  it('getApiBase respects creds.graphApiBaseUrl override', () => {
    expect(getApiBase({ graphApiBaseUrl: 'https://my-proxy/graph' })).toBe('https://my-proxy/graph');
  });

  it('getApiBase strips trailing slash', () => {
    expect(getApiBase({ graphApiBaseUrl: 'https://x.com/' })).toBe('https://x.com');
  });

  it('getApiVersion returns default v18.0', () => {
    expect(getApiVersion({})).toBe('v18.0');
    expect(WHATSAPP_API_VERSION).toBe('v18.0');
  });

  it('getApiVersion respects valid creds.apiVersion', () => {
    expect(getApiVersion({ apiVersion: 'v19.0' })).toBe('v19.0');
    expect(getApiVersion({ apiVersion: 'v20.0' })).toBe('v20.0');
  });

  it('getApiVersion rejects invalid format and falls back to default', () => {
    expect(getApiVersion({ apiVersion: '19.0' })).toBe('v18.0'); // missing v
    expect(getApiVersion({ apiVersion: 'invalid' })).toBe('v18.0');
    expect(getApiVersion({ apiVersion: 'v19' })).toBe('v18.0');  // missing minor
  });

  it('getBusinessAccountId reads businessAccountId or wabaId fallback', () => {
    expect(getBusinessAccountId({ businessAccountId: '123' })).toBe('123');
    expect(getBusinessAccountId({ wabaId: '456' })).toBe('456');
    expect(getBusinessAccountId({})).toBe('');
  });

  it('buildUrl constructs full URL with default version', () => {
    expect(buildUrl({}, '/messages')).toBe('https://graph.facebook.com/v18.0/messages');
    expect(buildUrl({}, 'messages')).toBe('https://graph.facebook.com/v18.0/messages'); // no leading slash
  });

  it('buildUrl honors creds.apiVersion + creds.graphApiBaseUrl overrides', () => {
    expect(buildUrl(
      { graphApiBaseUrl: 'https://proxy.io', apiVersion: 'v19.0' },
      '/123/messages',
    )).toBe('https://proxy.io/v19.0/123/messages');
  });
});

// ════════════════════════════════════════════════════════════════════
// getWABA — preflight + spoof detection
// ════════════════════════════════════════════════════════════════════

describe('getWABA — happy path', () => {
  it('GETs /{businessAccountId} with Bearer + fields query', async () => {
    let calledUrl    = '';
    let authHeader   = '';
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrl = String(input);
      const h = init?.headers as Record<string, string>;
      authHeader = h['Authorization'];
      return makeRes({
        status: 200,
        body: { id: '123456789012345', name: 'Acme Corp', timezone_id: '1' },
      });
    }) as any;

    const out = await getWABA(FAKE_CREDS);
    expect(out.id).toBe('123456789012345');
    expect(out.name).toBe('Acme Corp');
    expect(calledUrl).toContain('/v18.0/123456789012345');
    expect(calledUrl).toContain('fields=name,id,timezone_id,message_template_namespace');
    expect(authHeader).toBe('Bearer EAA-fake-token');
  });

  it('returns full WhatsAppBusinessAccount shape', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        id: '123456789012345',
        name: 'Acme Corp',
        timezone_id: '7',
        message_template_namespace: 'abcdef-1234',
      },
    })) as any;

    const out = await getWABA(FAKE_CREDS);
    expect(out).toMatchObject({
      id: '123456789012345',
      name: 'Acme Corp',
      timezone_id: '7',
      message_template_namespace: 'abcdef-1234',
    });
  });
});

describe('getWABA — credential validation', () => {
  it('throws when accessToken missing', async () => {
    await expect(getWABA({ businessAccountId: '123' })).rejects.toThrow(
      /accessToken credential is required/,
    );
  });

  it('throws when businessAccountId missing', async () => {
    await expect(getWABA({ accessToken: 'AT' })).rejects.toThrow(
      /businessAccountId credential is required/,
    );
  });

  it('throws when businessAccountId format invalid', async () => {
    await expect(getWABA({ accessToken: 'AT', businessAccountId: 'abc' })).rejects.toThrow(
      /businessAccountId format invalid/,
    );
    await expect(getWABA({ accessToken: 'AT', businessAccountId: '0123' })).rejects.toThrow(
      /businessAccountId format invalid/,
    );
  });
});

describe('getWABA — error handling', () => {
  it('throws WhatsAppApiError on 4xx', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 401,
      body: { error: { message: 'Invalid OAuth access token', code: 190, type: 'OAuthException', fbtrace_id: 'AaBbCc' } },
    })) as any;

    await expect(getWABA(FAKE_CREDS)).rejects.toMatchObject({
      name: 'WhatsAppApiError',
      status: 401,
      message: expect.stringMatching(/Invalid OAuth access token/),
      errorCode: 190,
      errorType: 'OAuthException',
      fbtraceId: 'AaBbCc',
    });
  });

  it('throws WhatsAppApiError on 5xx without error body', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 503,
      body: {},
    })) as any;

    await expect(getWABA(FAKE_CREDS)).rejects.toMatchObject({
      name: 'WhatsAppApiError',
      status: 503,
    });
  });

  it('throws WhatsAppApiError on JSON parse failure', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false, status: 502,
      headers: { get: () => null },
      json: async () => { throw new Error('Unexpected token <'); },
      text: async () => '<html>...</html>',
    } as unknown as Response)) as any;

    await expect(getWABA(FAKE_CREDS)).rejects.toThrow(/invalid JSON response/);
  });

  it('throws WhatsAppApiError when 200 but missing id field', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200, body: { name: 'Acme' /* no id */ },
    })) as any;

    await expect(getWABA(FAKE_CREDS)).rejects.toThrow(/getWABA response missing id/);
  });
});

describe('getWABA — spoof detection', () => {
  it('throws WhatsAppBusinessAccountMismatchError when response.id differs from creds.businessAccountId', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: {
        id: '999999999999999',  // ≠ creds.businessAccountId 123456789012345
        name: 'Spoofed Account',
      },
    })) as any;

    await expect(getWABA(FAKE_CREDS)).rejects.toMatchObject({
      name: 'WhatsAppBusinessAccountMismatchError',
      credsBusinessAccountId:    '123456789012345',
      responseBusinessAccountId: '999999999999999',
    });
  });

  it('passes when response.id matches creds.businessAccountId exactly', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { id: '123456789012345', name: 'Acme Corp' },
    })) as any;

    const out = await getWABA(FAKE_CREDS);
    expect(out.id).toBe('123456789012345');
  });

  it('mismatch error message includes both IDs for forensic trace', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 200,
      body: { id: '999999999999999', name: 'Spoof' },
    })) as any;

    try {
      await getWABA(FAKE_CREDS);
      expect.fail('expected throw');
    } catch (err) {
      expect((err as Error).message).toMatch(/123456789012345/);
      expect((err as Error).message).toMatch(/999999999999999/);
      expect((err as Error).message).toMatch(/cross-tenant/);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// Error classes
// ════════════════════════════════════════════════════════════════════

describe('error classes', () => {
  it('WhatsAppBusinessAccountMismatchError carries both IDs as fields', () => {
    const e = new WhatsAppBusinessAccountMismatchError('cred-1', 'resp-2');
    expect(e.name).toBe('WhatsAppBusinessAccountMismatchError');
    expect(e.credsBusinessAccountId).toBe('cred-1');
    expect(e.responseBusinessAccountId).toBe('resp-2');
    expect(e.message).toMatch(/cred-1/);
    expect(e.message).toMatch(/resp-2/);
  });

  it('WhatsAppApiError preserves all Meta error fields', () => {
    const e = new WhatsAppApiError(401, 'Invalid token', 190, 'OAuthException', 'fbtrace-x');
    expect(e.name).toBe('WhatsAppApiError');
    expect(e.status).toBe(401);
    expect(e.message).toMatch(/Invalid token/);
    expect(e.errorCode).toBe(190);
    expect(e.errorType).toBe('OAuthException');
    expect(e.fbtraceId).toBe('fbtrace-x');
  });

  it('WhatsAppApiError optional fields default to undefined', () => {
    const e = new WhatsAppApiError(500, 'Server error');
    expect(e.errorCode).toBeUndefined();
    expect(e.errorType).toBeUndefined();
    expect(e.fbtraceId).toBeUndefined();
  });
});
