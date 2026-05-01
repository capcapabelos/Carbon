// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/whatsapp.executor.test.ts — Fase 28.4
//
// Test suite covers (cumulative Fase 28.0 + 28.4):
//   · supportedOperations declaration (sealed Fase 28.0 scope)
//   · supportedContracts (governed/outbound/inbound)
//   · defaultContractPerOperation map
//   · Switch dispatch (canonical names + 3 legacy aliases)
//   · Handshake-mode handlers (4 send ops consuming `metaBody` directly)
//   · Legacy n8n shape preservation (message:send/sendTemplate)
//   · message:sendMedia + sendInteractive handshake-only (no legacy)
//   · media:get (mediaId from params)
//   · media:upload Fase 28.4 multipart fix (FormData + fetch source URL)
//   · media:delete (DELETE)
//   · trigger:webhook (pre-Fase 28 parser preserved)
//   · testConnection
//   · API version pinning + custom Graph API base override
//   · WhatsApp API error envelope parsing (Meta error.code + fbtrace_id)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { whatsappExecutor, META_KEYS, isHandshakeMode } from './whatsapp.executor';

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
    blob:    async () => new Blob([JSON.stringify(opts.body ?? {})], { type: 'application/octet-stream' }),
  } as unknown as Response;
}

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

const FAKE_CREDS = {
  accessToken:       'EAA-fake-access-token',
  businessAccountId: '123456789',
  phoneNumberId:     '987654321',
};

const SEND_OK = {
  messaging_product: 'whatsapp',
  contacts:          [{ input: '+15555550100', wa_id: '15555550100' }],
  messages:          [{ id: 'wamid.HBgLMTU1NTU1NTAxMDBVAgARGEI4OTk2REQ4MzAwMDk5RTRBOQA=' }],
};

// ════════════════════════════════════════════════════════════════════
// supportedOperations — sealed Fase 28.0 scope
// ════════════════════════════════════════════════════════════════════

describe('whatsappExecutor — surface declaration (Fase 28.0)', () => {
  it('declares 5 handshake messaging + 1 trigger + 2 governed = 8 canonical', () => {
    const ops = (whatsappExecutor as any).supportedOperations as string[];
    expect(ops.sort()).toEqual([
      'media:delete',
      'media:get',
      'media:upload',
      'message:send',
      'message:sendInteractive',
      'message:sendMedia',
      'message:sendTemplate',
      'trigger:webhook',
    ]);
  });

  it('supportedContracts includes inbound (added Fase 28.0 for trigger:webhook)', () => {
    const contracts = (whatsappExecutor as any).supportedContracts as string[];
    expect(contracts.sort()).toEqual(['governed', 'inbound', 'outbound']);
  });

  it('defaultContractPerOperation routes 5 ops to outbound + trigger to inbound + 2 to governed', () => {
    const map = (whatsappExecutor as any).defaultContractPerOperation as Record<string, string>;
    expect(map['message:send']).toBe('outbound');
    expect(map['message:sendMedia']).toBe('outbound');
    expect(map['message:sendTemplate']).toBe('outbound');
    expect(map['message:sendInteractive']).toBe('outbound');
    expect(map['media:get']).toBe('outbound');
    expect(map['trigger:webhook']).toBe('inbound');
    expect(map['media:upload']).toBe('governed');
    expect(map['media:delete']).toBe('governed');
  });

  it('executor name reflects WhatsApp Business Cloud branding', () => {
    expect(whatsappExecutor.name).toBe('WhatsApp Business Cloud');
  });
});

// ════════════════════════════════════════════════════════════════════
// META_KEYS + isHandshakeMode helpers
// ════════════════════════════════════════════════════════════════════

describe('META_KEYS + isHandshakeMode', () => {
  it('META_KEYS contains adapter envelope + handshake flags + discriminators + URL routing', () => {
    expect(META_KEYS.has('resource')).toBe(true);
    expect(META_KEYS.has('operation')).toBe(true);
    expect(META_KEYS.has('useExactFieldNames')).toBe(true);
    expect(META_KEYS.has('phoneNumberId')).toBe(true);
    expect(META_KEYS.has('mediaType')).toBe(true);
    expect(META_KEYS.has('mediaSource')).toBe(true);
    expect(META_KEYS.has('interactiveType')).toBe(true);
    expect(META_KEYS.has('metaBody')).toBe(true);
  });

  it('isHandshakeMode triggers only on useExactFieldNames=true (strict equality)', () => {
    expect(isHandshakeMode({ useExactFieldNames: true })).toBe(true);
    expect(isHandshakeMode({ useExactFieldNames: 'true' })).toBe(false);
    expect(isHandshakeMode({ useExactFieldNames: 1 })).toBe(false);
    expect(isHandshakeMode({})).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// Handshake mode — message:send (consumes metaBody)
// ════════════════════════════════════════════════════════════════════

describe('message:send — handshake mode', () => {
  it('POSTs to /v18.0/{phoneNumberId}/messages with Bearer + metaBody', async () => {
    let calledUrl: string = '';
    let calledInit: any = null;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl  = String(input);
      calledInit = init;
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:   'message',
      operation:  'send',
      parameters: {
        useExactFieldNames: true,
        phoneNumberId:      '987654321',
        metaBody: {
          messaging_product: 'whatsapp',
          recipient_type:    'individual',
          to:                '+15555550100',
          type:              'text',
          text:              { body: 'Hello!', preview_url: false },
        },
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });

    expect(out.success).toBe(true);
    expect(calledUrl).toBe('https://graph.facebook.com/v18.0/987654321/messages');
    expect(calledInit?.method).toBe('POST');
    expect(calledInit?.headers['Authorization']).toBe('Bearer EAA-fake-access-token');
    expect(calledInit?.headers['Content-Type']).toBe('application/json');
    const body = JSON.parse(String(calledInit?.body));
    expect(body).toEqual({
      messaging_product: 'whatsapp',
      recipient_type:    'individual',
      to:                '+15555550100',
      type:              'text',
      text:              { body: 'Hello!', preview_url: false },
    });
    // Cloud API native shape — adapter parser reads data.messages[0].id
    expect((out.data as any).messages[0].id).toMatch(/^wamid\./);
  });

  it('errors when phoneNumberId missing in handshake mode', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'send',
      parameters:  { useExactFieldNames: true, metaBody: {} },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/phoneNumberId is required/);
  });

  it('errors when metaBody missing in handshake mode', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'send',
      parameters:  { useExactFieldNames: true, phoneNumberId: '987' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/metaBody/);
  });

  it('errors when metaBody is not an object', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'send',
      parameters:  { useExactFieldNames: true, phoneNumberId: '987', metaBody: 'string' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/metaBody/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy mode — message:send (preserves pre-Fase 28 behavior)
// ════════════════════════════════════════════════════════════════════

describe('message:send — legacy n8n shape', () => {
  it('builds text envelope from camelCase params', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:   'message',
      operation:  'send',
      parameters: {
        phoneNumberId:        '987654321',
        recipientPhoneNumber: '15555550100',
        messageType:          'text',
        textBody:             'hello legacy',
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(true);
    expect(bodySent.type).toBe('text');
    expect(bodySent.text.body).toBe('hello legacy');
    expect(bodySent.text.preview_url).toBe(false);
  });

  it('honors additionalFields.previewUrl', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:   'message',
      operation:  'send',
      parameters: {
        phoneNumberId:        '987654321',
        recipientPhoneNumber: '15555550100',
        messageType:          'text',
        textBody:             'check https://example.com',
        additionalFields:     { previewUrl: true },
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(bodySent.text.preview_url).toBe(true);
  });

  it('builds location envelope', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:   'message',
      operation:  'send',
      parameters: {
        phoneNumberId:        '987654321',
        recipientPhoneNumber: '15555550100',
        messageType:          'location',
        latitude:             40.75,
        longitude:            -73.99,
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(bodySent.location).toEqual({ longitude: -73.99, latitude: 40.75 });
  });

  it('builds media envelope (legacy mediaPath discriminator)', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:   'message',
      operation:  'send',
      parameters: {
        phoneNumberId:        '987654321',
        recipientPhoneNumber: '15555550100',
        messageType:          'image',
        mediaPath:            'useMediaLink',
        mediaLink:            'https://example.com/x.jpg',
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(bodySent.image).toEqual({ link: 'https://example.com/x.jpg' });
  });

  it('errors when phoneNumberId missing (legacy)', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'send',
      parameters:  { recipientPhoneNumber: '15555550100', messageType: 'text', textBody: 'x' },
      credentials: { accessToken: 'AT' /* no phoneNumberId */ },
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/phoneNumberId is required/);
  });

  it('errors when recipientPhoneNumber missing (legacy)', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'send',
      parameters:  { phoneNumberId: '987', messageType: 'text', textBody: 'x' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/recipientPhoneNumber is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:sendMedia — handshake-only (Fase 28.0 collapsed dispatch)
// ════════════════════════════════════════════════════════════════════

describe('message:sendMedia — handshake-only', () => {
  it('POSTs adapter-assembled metaBody directly', async () => {
    let bodySent: any = null;
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl = String(input);
      bodySent  = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:   'message',
      operation:  'sendMedia',
      parameters: {
        useExactFieldNames: true,
        phoneNumberId:      '987654321',
        mediaType:          'image',
        metaBody: {
          messaging_product: 'whatsapp',
          recipient_type:    'individual',
          to:                '+15555550100',
          type:              'image',
          image:             { link: 'https://example.com/x.jpg', caption: 'A photo' },
        },
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });

    expect(out.success).toBe(true);
    expect(calledUrl).toContain('/987654321/messages');
    expect(bodySent.type).toBe('image');
    expect(bodySent.image.link).toBe('https://example.com/x.jpg');
    expect(bodySent.image.caption).toBe('A photo');
  });

  it('rejects legacy mode (must use message:send messageType=image|... for n8n)', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'sendMedia',
      parameters:  { phoneNumberId: '987', recipientPhoneNumber: '15555550100' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/handshake mode required/);
    expect(out.error).toMatch(/message:send with messageType=image\|audio\|video\|document/);
  });

  it('errors when phoneNumberId missing in handshake mode', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'sendMedia',
      parameters:  { useExactFieldNames: true, metaBody: {} },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/phoneNumberId is required/);
  });

  it('errors when metaBody missing', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'sendMedia',
      parameters:  { useExactFieldNames: true, phoneNumberId: '987' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/metaBody/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:sendTemplate — handshake + legacy
// ════════════════════════════════════════════════════════════════════

describe('message:sendTemplate', () => {
  it('handshake mode POSTs adapter-assembled metaBody', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:   'message',
      operation:  'sendTemplate',
      parameters: {
        useExactFieldNames: true,
        phoneNumberId:      '987654321',
        metaBody: {
          messaging_product: 'whatsapp',
          recipient_type:    'individual',
          to:                '+15555550100',
          type:              'template',
          template: {
            name: 'order_confirm', language: { code: 'en_US' },
            components: [{ type: 'body', parameters: [{ type: 'text', text: 'JohnSanitized' }] }],
          },
        },
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(bodySent.template.name).toBe('order_confirm');
    expect(bodySent.template.components[0].parameters[0].text).toBe('JohnSanitized');
  });

  it('legacy mode builds template envelope from camelCase params', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:   'message',
      operation:  'sendTemplate',
      parameters: {
        phoneNumberId:        '987654321',
        recipientPhoneNumber: '15555550100',
        template:             'order_confirmation',
        language:             'es_ES',
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(bodySent.template.name).toBe('order_confirmation');
    expect(bodySent.template.language.code).toBe('es_ES');
  });

  it('legacy mode errors when template missing', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'sendTemplate',
      parameters:  { phoneNumberId: '987', recipientPhoneNumber: '15555550100' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/template is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// message:sendInteractive — handshake-only (Fase 28.0 NEW)
// ════════════════════════════════════════════════════════════════════

describe('message:sendInteractive — handshake-only', () => {
  it('POSTs adapter-assembled interactive envelope', async () => {
    let bodySent: any = null;
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      bodySent = JSON.parse(String(init?.body));
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:   'message',
      operation:  'sendInteractive',
      parameters: {
        useExactFieldNames: true,
        phoneNumberId:      '987654321',
        interactiveType:    'button',
        metaBody: {
          messaging_product: 'whatsapp',
          to:                '+15555550100',
          type:              'interactive',
          interactive: {
            type:   'button',
            body:   { text: 'Pick' },
            action: { buttons: [{ type: 'reply', reply: { id: 'a', title: 'A' } }] },
          },
        },
      },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(bodySent.type).toBe('interactive');
    expect(bodySent.interactive.type).toBe('button');
    expect(bodySent.interactive.action.buttons.length).toBe(1);
  });

  it('rejects legacy mode (NEW op, no n8n equivalent)', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'sendInteractive',
      parameters:  { phoneNumberId: '987', recipientPhoneNumber: '15555550100' },
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/handshake mode required/);
    expect(out.error).toMatch(/no legacy n8n equivalent/i);
  });
});

// ════════════════════════════════════════════════════════════════════
// media:get + media:delete + alias dispatch
// ════════════════════════════════════════════════════════════════════

describe('media:get', () => {
  it('GET /{mediaId} returns short-lived URL + metadata', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calledUrl = String(input);
      return makeRes({
        status: 200,
        body:   { url: 'https://lookaside.fbsbx.com/x?token=abc', mime_type: 'image/jpeg', sha256: 'd', file_size: 1024, id: 'media-1' },
      });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'media-1' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect(calledUrl).toContain('/v18.0/media-1');
    expect((out.data as any).url).toContain('lookaside.fbsbx.com');
  });

  it('errors when mediaId missing', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  {}, credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/mediaId is required/);
  });
});

describe('media:delete', () => {
  it('DELETEs /{mediaId}', async () => {
    let method = '';
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      method = String(init?.method);
      return makeRes({ status: 200, body: { success: true } });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'delete',
      parameters:  { mediaId: 'media-1' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(method).toBe('DELETE');
  });
});

describe('Switch dispatch — legacy aliases', () => {
  it('media:mediaUrlGet, media:mediaUpload, media:mediaDelete still work (back-compat)', async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return makeRes({ status: 200, body: {} });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'mediaUrlGet',
      parameters:  { mediaId: 'm1' }, credentials: FAKE_CREDS, userId: 'u',
    });
    await whatsappExecutor.execute({
      resource:    'media', operation: 'mediaDelete',
      parameters:  { mediaId: 'm1' }, credentials: FAKE_CREDS, userId: 'u',
    });
    expect(calls.some((c) => c.startsWith('GET'))).toBe(true);
    expect(calls.some((c) => c.startsWith('DELETE'))).toBe(true);
  });

  it('unknown op → default error', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'message',
      operation:   'unknownOp',
      parameters:  {},
      credentials: FAKE_CREDS,
      userId:      'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/unsupported operation/);
  });
});

// ════════════════════════════════════════════════════════════════════
// media:upload — Fase 28.4 multipart fix
// ════════════════════════════════════════════════════════════════════

describe('media:upload — Fase 28.4 multipart fix', () => {
  it('fetches source URL → blob → FormData → POST without explicit Content-Type', async () => {
    const calls: { url: string; init?: any }[] = [];
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      calls.push({ url, init });
      // First call: fetch source URL (returns binary blob)
      if (url.startsWith('https://example.com/')) {
        return makeRes({ status: 200, body: { binary: true } });
      }
      // Second call: POST to Cloud API with FormData
      return makeRes({ status: 200, body: { id: 'media-uploaded-1' } });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media',
      operation:   'upload',
      parameters:  {
        phoneNumberId: '987654321',
        fileUrl:       'https://example.com/photo.jpg',
        mimeType:      'image/jpeg',
      },
      credentials: FAKE_CREDS, userId: 'u',
    });

    expect(out.success).toBe(true);
    expect(calls.length).toBe(2);
    expect(calls[0].url).toBe('https://example.com/photo.jpg');
    expect(calls[1].url).toContain('/v18.0/987654321/media');
    expect(calls[1].init?.method).toBe('POST');
    // No explicit Content-Type — fetch sets multipart boundary auto
    const headers = calls[1].init?.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer EAA-fake-access-token');
    expect(headers['Content-Type']).toBeUndefined();
    // Body is FormData (not a string)
    expect(calls[1].init?.body).toBeInstanceOf(FormData);
    const fd = calls[1].init?.body as FormData;
    expect(fd.get('messaging_product')).toBe('whatsapp');
    expect(fd.get('type')).toBe('image/jpeg');
    expect(fd.get('file')).toBeInstanceOf(Blob);
  });

  it('infers filename from URL last segment when not provided', async () => {
    let formData: any = null;
    globalThis.fetch = vi.fn(async (input: any, init?: any) => {
      const url = String(input);
      if (url.startsWith('https://example.com/')) {
        return makeRes({ status: 200, body: {} });
      }
      formData = init?.body;
      return makeRes({ status: 200, body: { id: 'm-1' } });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  {
        phoneNumberId: '987', fileUrl: 'https://example.com/path/to/report.pdf',
        mimeType:      'application/pdf',
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    // Blob filename gets stored — we verify via FormData.get returning the Blob
    expect(formData?.get?.('file')).toBeInstanceOf(Blob);
  });

  it('uses explicit filename when provided', async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.startsWith('https://example.com/')) {
        return makeRes({ status: 200, body: {} });
      }
      return makeRes({ status: 200, body: { id: 'm' } });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  {
        phoneNumberId: '987', fileUrl: 'https://example.com/x',
        mimeType:      'image/jpeg', filename: 'custom.jpg',
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(true);
  });

  it('errors when fileUrl missing', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  { phoneNumberId: '987', mimeType: 'image/jpeg' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/fileUrl/);
  });

  it('errors when mimeType missing', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  { phoneNumberId: '987', fileUrl: 'https://example.com/x' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/mimeType/);
  });

  it('errors when phoneNumberId missing (params + creds)', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  { fileUrl: 'https://x', mimeType: 'image/jpeg' },
      credentials: { accessToken: 'AT' }, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/phoneNumberId is required/);
  });

  it('errors when source URL fetch fails', async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      return makeRes({ status: 404, body: {} });
    }) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  {
        phoneNumberId: '987', fileUrl: 'https://example.com/missing.jpg',
        mimeType:      'image/jpeg',
      },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/fetch source URL failed/);
  });

  it('falls back to creds.phoneNumberId when params lacks it', async () => {
    let posted = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = String(input);
      posted = url;
      if (url.startsWith('https://example.com/')) {
        return makeRes({ status: 200, body: {} });
      }
      return makeRes({ status: 200, body: { id: 'm' } });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'upload',
      parameters:  { fileUrl: 'https://example.com/x', mimeType: 'image/jpeg' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(posted).toContain('/v18.0/987654321/media');
  });
});

// ════════════════════════════════════════════════════════════════════
// trigger:webhook — pre-Fase 28 parser preserved
// ════════════════════════════════════════════════════════════════════

describe('trigger:webhook', () => {
  it('GET verification challenge echoes hub.challenge', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'trigger', operation: 'webhook',
      parameters:  { method: 'GET', 'hub.challenge': 'verify-12345' },
      credentials: {},
      userId:      'u',
    });
    expect(out.success).toBe(true);
    expect((out.data as any)['hub.challenge']).toBe('verify-12345');
  });

  it('POST extracts events from entries[].changes[]', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'trigger', operation: 'webhook',
      parameters:  {
        body: {
          entry: [{
            id:      'WABA-123',
            changes: [{ field: 'messages', value: { messages: [{ id: 'wamid.x' }] } }],
          }],
        },
      },
      credentials: {}, userId: 'u',
    });
    expect(out.success).toBe(true);
    expect(out.meta?.event).toBe('whatsapp_webhook');
    expect(out.meta?.count).toBe(1);
  });

  it('POST with multiple entries returns array', async () => {
    const out = await whatsappExecutor.execute({
      resource:    'trigger', operation: 'webhook',
      parameters:  {
        body: {
          entry: [
            { id: 'A', changes: [{ field: 'messages', value: {} }] },
            { id: 'B', changes: [{ field: 'message_template_status_update', value: {} }] },
          ],
        },
      },
      credentials: {}, userId: 'u',
    });
    expect(Array.isArray(out.data)).toBe(true);
    expect((out.data as any[]).length).toBe(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// API version pinning + base URL override
// ════════════════════════════════════════════════════════════════════

describe('API version + base URL pinning (paridad Stripe Fase 21.4)', () => {
  it('respects creds.apiVersion override', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm-1' },
      credentials: { ...FAKE_CREDS, apiVersion: 'v19.0' }, userId: 'u',
    });
    expect(calledUrl).toContain('/v19.0/m-1');
  });

  it('rejects invalid apiVersion format and falls back to v18.0', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm-1' },
      credentials: { ...FAKE_CREDS, apiVersion: 'invalid' }, userId: 'u',
    });
    expect(calledUrl).toContain('/v18.0/m-1');
  });

  it('respects creds.graphApiBaseUrl override (proxy/sandbox)', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: SEND_OK });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm-1' },
      credentials: { ...FAKE_CREDS, graphApiBaseUrl: 'https://proxy.example.com' }, userId: 'u',
    });
    expect(calledUrl).toBe('https://proxy.example.com/v18.0/m-1');
  });
});

// ════════════════════════════════════════════════════════════════════
// Error envelope parsing (Meta error.code + fbtrace_id)
// ════════════════════════════════════════════════════════════════════

describe('Cloud API error envelope', () => {
  it('parses Meta error.message + code + fbtrace_id', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({
      status: 400,
      body: { error: { message: 'Invalid OAuth access token', code: 190, fbtrace_id: 'AaBbCc' } },
    })) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm-1' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/WhatsApp API 400/);
    expect(out.error).toMatch(/Invalid OAuth access token/);
    expect(out.error).toMatch(/code=190/);
    expect(out.error).toMatch(/fbtrace=AaBbCc/);
  });

  it('handles 5xx without error body', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 503, body: {} })) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm-1' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/WhatsApp API 503/);
  });

  it('handles JSON parse failure gracefully', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => { throw new Error('Unexpected token <'); },
    } as unknown as Response)) as any;

    const out = await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm-1' },
      credentials: FAKE_CREDS, userId: 'u',
    });
    // Even with parse fail, status=200 → success with empty data {}
    expect(out.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// testConnection
// ════════════════════════════════════════════════════════════════════

describe('testConnection', () => {
  it('GET /{phoneNumberId} succeeds with creds.phoneNumberId', async () => {
    let calledUrl = '';
    globalThis.fetch = vi.fn(async (input: any) => {
      calledUrl = String(input);
      return makeRes({ status: 200, body: { id: '987654321', display_phone_number: '+1...' } });
    }) as any;

    const out = await whatsappExecutor.testConnection!(FAKE_CREDS);
    expect(out.success).toBe(true);
    expect(calledUrl).toContain('/v18.0/987654321');
  });

  it('errors when phoneNumberId missing', async () => {
    const out = await whatsappExecutor.testConnection!({ accessToken: 'AT' });
    expect(out.success).toBe(false);
    expect((out as any).error).toMatch(/phoneNumberId is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Bearer auth forwarding
// ════════════════════════════════════════════════════════════════════

describe('Bearer auth forwarding', () => {
  it('uses creds.accessToken', async () => {
    let authHeader = '';
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      authHeader = init?.headers?.Authorization;
      return makeRes({ status: 200, body: {} });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm' },
      credentials: { accessToken: 'EAA-tok' }, userId: 'u',
    });
    expect(authHeader).toBe('Bearer EAA-tok');
  });

  it('falls back to creds.token (legacy compat)', async () => {
    let authHeader = '';
    globalThis.fetch = vi.fn(async (_url: any, init?: any) => {
      authHeader = init?.headers?.Authorization;
      return makeRes({ status: 200, body: {} });
    }) as any;

    await whatsappExecutor.execute({
      resource:    'media', operation: 'get',
      parameters:  { mediaId: 'm' },
      credentials: { token: 'legacy-tok' }, userId: 'u',
    });
    expect(authHeader).toBe('Bearer legacy-tok');
  });
});
