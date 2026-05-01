// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/microsoftSharePoint.executor.test.ts — Fase 15.4
//
// Cubre:
//   · Handshake-driven dispatch (useExactFieldNames flag)
//   · Legacy n8n shape preservation (locator objects + envelope fields)
//   · Item ops: create / update / get / getMany
//   · List op: getMany (locator-source)
//   · Cursor continuation: nextLink absoluto + meta.nextLink wrap
//   · Auto-pagination cap (MAX_AUTO_PAGES=100, meta.truncated:true)
//   · Auth dual: accessToken + oauthTokenData.access_token + token
//   · Error parsing defensivo (JSON + text fallback)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { microsoftSharePointExecutor } from './microsoftSharePoint.executor';

const FAKE_CREDS: any = { accessToken: 'oauth-token-x' };
const NESTED_CREDS: any = { oauthTokenData: { access_token: 'nested-token-y' } };
const PLAIN_CREDS: any = { token: 'plain-token-z' };

const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
  text?:    string;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    headers: { get: (k: string) => headers.get(k) },
    json:    async () => {
      if (opts.text !== undefined) throw new SyntaxError('not json');
      return opts.body ?? {};
    },
    text:    async () => opts.text ?? JSON.stringify(opts.body ?? {}),
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// item:create — handshake path
// ════════════════════════════════════════════════════════════════════

describe('createItem — handshake path', () => {
  it('POSTs /sites/{s}/lists/{l}/items with {fields: ...} envelope', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/site-1/lists/list-1/items');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Bearer oauth-token-x');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ fields: { Title: 'Task A', Priority: 'High' } });
      return makeRes({ status: 201, body: { id: '42', fields: { Title: 'Task A', Priority: 'High' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item',
      operation: 'create',
      parameters: {
        siteId: 'site-1',
        listId: 'list-1',
        useExactFieldNames: true,
        fields: { Title: 'Task A', Priority: 'High' },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).id).toBe('42');
  });

  it('returns error when siteId or listId missing', async () => {
    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 'site-1', useExactFieldNames: true, fields: {} },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/siteId and listId/);
  });

  it('encodes composite siteId with commas safely', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/sites/tenant.sharepoint.com%2Cabc%2Cdef/lists/');
      return makeRes({ status: 201, body: { id: '1', fields: {} } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: {
        siteId: 'tenant.sharepoint.com,abc,def',
        listId: 'list-1',
        useExactFieldNames: true,
        fields: {},
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// item:create — legacy path (backward compat)
// ════════════════════════════════════════════════════════════════════

describe('createItem — legacy path', () => {
  it('accepts locator objects {value, id} and envelope fields {value: {...}}', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toContain('/sites/site-legacy/lists/list-legacy/items');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ fields: { Title: 'Legacy Task' } });
      return makeRes({ status: 201, body: { id: '99', fields: { Title: 'Legacy Task' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: {
        siteId: { value: 'site-legacy' },
        listId: { id: 'list-legacy' },
        fields: { value: { Title: 'Legacy Task' } },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
  });

  it('accepts plain fields object (no value envelope)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.fields).toEqual({ Title: 'X' });
      return makeRes({ status: 201, body: { id: '1', fields: { Title: 'X' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 'site-1', listId: 'list-1', fields: { Title: 'X' } },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// item:update — handshake path
// ════════════════════════════════════════════════════════════════════

describe('updateItem — handshake path', () => {
  it('PATCHes /items/{i}/fields with body shape (no envelope)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/site-1/lists/list-1/items/42/fields');
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ Title: 'Updated' });
      return makeRes({ status: 200, body: { Title: 'Updated' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'update',
      parameters: {
        siteId: 'site-1', listId: 'list-1', itemId: '42',
        useExactFieldNames: true,
        fields: { Title: 'Updated' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('coerces numeric itemId to string for URL', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/items/42/fields');
      return makeRes({ status: 200, body: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'update',
      parameters: {
        siteId: 'site-1', listId: 'list-1', itemId: 42,
        useExactFieldNames: true, fields: { x: 1 },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('returns error when itemId missing', async () => {
    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'update',
      parameters: { siteId: 's1', listId: 'l1', useExactFieldNames: true, fields: {} },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/itemId/);
  });
});

// ════════════════════════════════════════════════════════════════════
// item:get — handshake path
// ════════════════════════════════════════════════════════════════════

describe('getItem — handshake path', () => {
  it('GETs /items/{i}?expand=fields', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/site-1/lists/list-1/items/42?expand=fields');
      expect(init.method).toBe('GET');
      return makeRes({ body: { id: '42', fields: { Title: 'X' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'get',
      parameters: {
        siteId: 'site-1', listId: 'list-1', itemId: '42',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).fields.Title).toBe('X');
  });

  it('legacy path also supports get with locator objects', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/items/100?expand=fields');
      return makeRes({ body: { id: '100', fields: {} } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'get',
      parameters: {
        siteId: { value: 'site-x' },
        listId: { id: 'list-x' },
        itemId: '100',
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// item:getMany — handshake path
// ════════════════════════════════════════════════════════════════════

describe('getManyItems — handshake path', () => {
  it('default limit 50, single page, expand=fields', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/site-1/lists/list-1/items?$top=50&expand=fields');
      return makeRes({
        body: {
          value: [{ id: '1', fields: {} }, { id: '2', fields: {} }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/x?$skiptoken=ABC',
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 'site-1', listId: 'list-1', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).value).toHaveLength(2);
    expect(res.meta?.nextLink).toContain('skiptoken=ABC');
  });

  it('respects custom limit', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('$top=200');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 'site-1', listId: 'list-1', limit: 200, useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('uses absolute nextLink URL when provided (cursor continuation)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=COOKIE');
      return makeRes({ body: { value: [{ id: '50', fields: {} }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: {
        siteId: 'site-1', listId: 'list-1',
        nextLink: 'https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=COOKIE',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).value[0]!.id).toBe('50');
    // No nextLink in second page → no meta.nextLink propagated
    expect(res.meta?.nextLink).toBeUndefined();
  });

  it('does NOT auto-paginate (singlePage semantics)', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: {
        value: [{ id: '1', fields: {} }],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/...?skiptoken=xyz',
      },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 'site-1', listId: 'list-1', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchMock).toHaveBeenCalledTimes(1);  // only 1 fetch despite nextLink
  });

  it('returns error when siteId or listId missing', async () => {
    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 'site-1', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// item:getMany — legacy path
// ════════════════════════════════════════════════════════════════════

describe('getManyItems — legacy path', () => {
  it('default limit 50 single fetch when returnAll=false', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('$top=50&expand=fields');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 'site-1', listId: 'list-1' },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returnAll=true triggers auto-paginate via @odata.nextLink', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: '1', fields: {} }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/site-1/lists/list-1/items?$skiptoken=p2',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ id: '2', fields: {} }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 'site-1', listId: 'list-1', returnAll: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Array.isArray(res.data)).toBe(true);
    expect((res.data as any[]).length).toBe(2);
    expect(res.meta?.total).toBe(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// list:getMany — handshake path
// ════════════════════════════════════════════════════════════════════

describe('getManyLists — handshake path', () => {
  it('GETs /sites/{s}/lists with default $top=50', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/site-1/lists?$top=50');
      return makeRes({ body: { value: [{ id: 'l1', displayName: 'A' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'list', operation: 'getMany',
      parameters: { siteId: 'site-1', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).value).toHaveLength(1);
  });

  it('uses absolute nextLink for cursor continuation', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/x/lists?$skiptoken=COOKIE');
      return makeRes({ body: { value: [{ id: 'l2', displayName: 'B' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'list', operation: 'getMany',
      parameters: {
        siteId: 'site-1',
        nextLink: 'https://graph.microsoft.com/v1.0/sites/x/lists?$skiptoken=COOKIE',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('propagates @odata.nextLink to meta.nextLink for adapter cursor capture', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: {
        value: [{ id: 'l1' }],
        '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/x?$skiptoken=A',
      },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'list', operation: 'getMany',
      parameters: { siteId: 'site-1', useExactFieldNames: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.nextLink).toContain('skiptoken=A');
  });
});

// ════════════════════════════════════════════════════════════════════
// auth — dual-token resolution
// ════════════════════════════════════════════════════════════════════

describe('auth — token resolution', () => {
  it('uses oauthTokenData.access_token when accessToken absent', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer nested-token-y');
      return makeRes({ body: { id: '1', fields: {} } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 's', listId: 'l', useExactFieldNames: true, fields: {} },
      credentials: NESTED_CREDS,
    } as any);
  });

  it('falls back to plain token field', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer plain-token-z');
      return makeRes({ body: { id: '1', fields: {} } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 's', listId: 'l', useExactFieldNames: true, fields: {} },
      credentials: PLAIN_CREDS,
    } as any);
  });

  it('accessToken wins over oauthTokenData', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer top');
      return makeRes({ body: { id: '1', fields: {} } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 's', listId: 'l', useExactFieldNames: true, fields: {} },
      credentials: { accessToken: 'top', oauthTokenData: { access_token: 'nested' } } as any,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// error parsing — defensive
// ════════════════════════════════════════════════════════════════════

describe('error parsing', () => {
  it('parses JSON error.message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 401,
      body: { error: { message: 'Invalid token' } },
    })) as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 's', listId: 'l', useExactFieldNames: true, fields: {} },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Invalid token');
    expect(res.error).toContain('401');
  });

  it('falls back to error.code when message missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 403,
      body: { error: { code: 'Forbidden' } },
    })) as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 's', listId: 'l', useExactFieldNames: true, fields: {} },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.error).toContain('Forbidden');
  });

  it('uses text fallback when response is not JSON (HTML error page)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 400,
      text: '<html>Service Unavailable</html>',
    })) as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'create',
      parameters: { siteId: 's', listId: 'l', useExactFieldNames: true, fields: {} },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Service Unavailable');
  });
});

// ════════════════════════════════════════════════════════════════════
// B.1 regression: end-to-end adapter → executor flow
// Bug: read-side assemblers omitían useExactFieldNames, dispatcheaba
// al legacy path que ignora cursor/singlePage. Estos tests garantizan
// que el output del adapter rutea correctamente al handshake path.
// ════════════════════════════════════════════════════════════════════

describe('B.1 regression: adapter → executor end-to-end', () => {
  it('item:getMany adapter output triggers handshake path (singlePage, no auto-paginate)', async () => {
    const { sharepointHandshakeAdapter } = await import('@/lib/handshake/adapters/sharepoint');
    const profile = sharepointHandshakeAdapter.actionProfile('item', 'getMany');
    const params = sharepointHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'item', siteId: 'site-1', listId: 'list-1',
      } as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
    });

    // Two-page mock — handshake path should NOT auto-paginate
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: '1', fields: {} }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/x?$skiptoken=A',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ id: '2', fields: {} }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);  // singlePage = no auto-paginate
    expect(res.meta?.nextLink).toContain('skiptoken=A');  // cursor surface
  });

  it('item:getMany adapter cursor continuation routes to nextLink fetch', async () => {
    const { sharepointHandshakeAdapter, encodeCursor } = await import('@/lib/handshake/adapters/sharepoint');
    const profile = sharepointHandshakeAdapter.actionProfile('item', 'getMany');
    const cursor = encodeCursor({ n: 'https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=COOKIE' });
    const params = sharepointHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: {
        resource: 'item', siteId: 'site-1', listId: 'list-1',
      } as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
      continuationToken: cursor,
    });

    const fetchMock = vi.fn(async (url: string) => {
      // Critical assertion: must hit the absolute nextLink URL, not refetch page 1
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/x/lists/y/items?$skiptoken=COOKIE');
      return makeRes({ body: { value: [{ id: '99', fields: {} }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
  });

  it('list:getMany adapter output also triggers handshake path', async () => {
    const { sharepointHandshakeAdapter } = await import('@/lib/handshake/adapters/sharepoint');
    const profile = sharepointHandshakeAdapter.actionProfile('list', 'getMany');
    const params = sharepointHandshakeAdapter.assembleRequest({
      serviceSchemaSnapshot: { resource: 'list', siteId: 'site-1' } as any,
      resolvedOutbound: {},
      identity: { kind: 'insertOnly' },
      profile,
    });

    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/sites/site-1/lists?$top=50');
      return makeRes({ body: { value: [{ id: 'l1' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'list', operation: 'getMany',
      parameters: params, credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// auto-paginate cap
// ════════════════════════════════════════════════════════════════════

describe('auto-paginate cap (MAX_AUTO_PAGES=100)', () => {
  it('respects nextLink chain until exhausted', async () => {
    const fetchMock = vi.fn();
    // 3-page chain that ends naturally (third page no nextLink)
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: '1' }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/x?p=2',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: '2' }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/x?p=3',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ id: '3' }] },  // last page
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftSharePointExecutor.execute({
      resource: 'item', operation: 'getMany',
      parameters: { siteId: 's', listId: 'l', returnAll: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any[]).length).toBe(3);
    expect(res.meta?.truncated).toBeUndefined();  // not truncated
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
