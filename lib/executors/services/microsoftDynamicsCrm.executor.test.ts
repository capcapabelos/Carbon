// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/microsoftDynamicsCrm.executor.test.ts — Fase 13.4
//
// Cubre:
//   · Handshake-driven shape: useExactFieldNames + entitySetName + body
//     + recordId + @odata.bind syntax preservation
//   · OData paging: singlePage + @odata.nextLink + auto-paginate
//   · Path C update fallback (PATCH 204)
//   · Legacy backward-compat: name + additionalFields + composite address
//     flatten preservados sin flag
//   · Auth (accessToken + oauthTokenData fallback) + multi-region URLs
//   · Error parsing defensivo (JSON, empty body, HTML maintenance)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { microsoftDynamicsCrmExecutor } from './microsoftDynamicsCrm.executor';

const FAKE_CREDS: any = {
  accessToken: 'oauth-token-x',
  instanceUrl: 'https://acme.crm.dynamics.com',
};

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

// ════════════════════════════════════════════════════════════════════
// CRUD — handshake-driven (useExactFieldNames + entitySetName + body)
// ════════════════════════════════════════════════════════════════════

describe('createRecord — handshake path (useExactFieldNames=true)', () => {
  it('POSTs to /<entitySetName> with body as-is (no transformation)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts');
      expect(init.method).toBe('POST');
      expect(init.headers.Prefer).toBe('return=representation');
      const body = JSON.parse(init.body);
      expect(body).toEqual({
        name: 'Contoso',
        emailaddress1: 'info@contoso.com',
        revenue: 1000000,
      });
      return makeRes({ status: 201, body: {
        accountid: 'aaaaaaaa-1111-2222-3333-444444444444',
        name: 'Contoso',
        emailaddress1: 'info@contoso.com',
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource:  'account',
      operation: 'create',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        returnRepresentation: true,
        body: {
          name: 'Contoso',
          emailaddress1: 'info@contoso.com',
          revenue: 1000000,
        },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).accountid).toBe('aaaaaaaa-1111-2222-3333-444444444444');
  });

  it('preserves @odata.bind syntax for lookups (handshake adapter encoding)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      // @odata.bind key preserved as-is — not transformed/stripped
      expect(body['primarycontactid@odata.bind']).toBe('/contacts(cccccccc-1111-2222-3333-444444444444)');
      expect(body['ownerid@odata.bind']).toBe('/systemusers(dddddddd-1111-2222-3333-444444444444)');
      expect(body.name).toBe('Contoso');
      return makeRes({ status: 201, body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        body: {
          name: 'Contoso',
          'primarycontactid@odata.bind': '/contacts(cccccccc-1111-2222-3333-444444444444)',
          'ownerid@odata.bind': '/systemusers(dddddddd-1111-2222-3333-444444444444)',
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('drops null/undefined/empty values from body', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body).toEqual({ name: 'Contoso' });
      return makeRes({ status: 201, body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        body: { name: 'Contoso', emailaddress1: '', revenue: null, fax: undefined },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('honors $select on POST when select array provided (response shaping)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts?$select=name,emailaddress1');
      return makeRes({ status: 201, body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'X' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        body: { name: 'X' },
        select: ['name', 'emailaddress1'],
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// updateRecord — handshake recordId + Path C
// ════════════════════════════════════════════════════════════════════

describe('updateRecord — handshake recordId path', () => {
  it('PATCHes to /<entitySetName>(recordId) with body', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe(
        'https://acme.crm.dynamics.com/api/data/v9.2/accounts(aaaaaaaa-1111-2222-3333-444444444444)',
      );
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ name: 'Updated', emailaddress1: 'new@b.com' });
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'update',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        recordId: 'aaaaaaaa-1111-2222-3333-444444444444',
        body: { name: 'Updated', emailaddress1: 'new@b.com' },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(true);  // 204 wrap
  });

  it('legacy accountId path still works (no recordId)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toContain('/accounts(legacy-id)');
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body);
      expect(body.name).toBe('foo');
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'update',
      parameters: { accountId: 'legacy-id', updateFields: { name: 'foo' } },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('returns error when no recordId provided', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'update',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        body: { name: 'X' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('recordId is required');
  });

  it('returns error when body is empty', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'update',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        recordId: 'aaaaaaaa-1111-2222-3333-444444444444',
        body: {},
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('At least one update field');
  });
});

// ════════════════════════════════════════════════════════════════════
// getRecord — handshake recordId
// ════════════════════════════════════════════════════════════════════

describe('getRecord', () => {
  it('GETs /<entitySetName>(recordId) with $select projection', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe(
        'https://acme.crm.dynamics.com/api/data/v9.2/accounts(aaaaaaaa-1111-2222-3333-444444444444)?$select=name,emailaddress1',
      );
      return makeRes({ body: {
        accountid: 'aaaaaaaa-1111-2222-3333-444444444444',
        name: 'Contoso',
        emailaddress1: 'info@contoso.com',
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: {
        entitySetName: 'accounts',
        recordId: 'aaaaaaaa-1111-2222-3333-444444444444',
        select: ['name', 'emailaddress1'],
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).name).toBe('Contoso');
  });

  it('legacy options.returnFields path still works', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('?$select=name,address1_city');
      return makeRes({ body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: {
        accountId: 'aaaaaaaa-1111-2222-3333-444444444444',
        options: { returnFields: ['name', 'address1_city'] },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('returns error when ID missing', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('recordId is required');
  });
});

// ════════════════════════════════════════════════════════════════════
// deleteRecord — governed
// ════════════════════════════════════════════════════════════════════

describe('deleteRecord', () => {
  it('DELETEs and returns 204 wrap', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe(
        'https://acme.crm.dynamics.com/api/data/v9.2/accounts(aaaaaaaa-1111-2222-3333-444444444444)',
      );
      expect(init.method).toBe('DELETE');
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'delete',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// queryRecords — singlePage + @odata.nextLink
// ════════════════════════════════════════════════════════════════════

describe('queryRecords — singlePage (handshake-driven)', () => {
  it('singlePage:true returns first page + meta.nextLink when present', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/accounts?$top=100');
      return makeRes({
        body: {
          '@odata.context': 'https://acme/$metadata#accounts',
          '@odata.nextLink': 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
          value: [{ accountid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'A' }],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        entitySetName: 'accounts',
        singlePage: true,
        limit: 100,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).value).toHaveLength(1);
    expect(res.meta?.type).toBe('singlePage');
    expect(res.meta?.nextLink).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie');
    expect(res.meta?.done).toBe(false);
  });

  it('singlePage with no nextLink → done=true', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ body: { value: [{ accountid: 'aaaaaaaa-1111-2222-3333-444444444444' }] } }),
    ) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: { entitySetName: 'accounts', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.done).toBe(true);
    expect(res.meta?.nextLink).toBeUndefined();
  });

  it('continuation page via nextLink bypasses query build', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie');
      return makeRes({
        body: {
          value: [{ accountid: 'bbbbbbbb-1111-2222-3333-444444444444' }],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        entitySetName: 'accounts',
        nextLink: 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
        singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.done).toBe(true);
  });

  it('builds full query string with select + filter + orderBy + top', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const decodedUrl = decodeURIComponent(url);
      expect(decodedUrl).toContain('$select=name,emailaddress1');
      expect(decodedUrl).toContain("$filter=name eq 'Contoso'");
      expect(decodedUrl).toContain('$orderby=createdon desc');
      expect(decodedUrl).toContain('$top=50');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        entitySetName: 'accounts',
        singlePage: true,
        select: ['name', 'emailaddress1'],
        filter: "name eq 'Contoso'",
        orderBy: 'createdon desc',
        limit: 50,
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('preserves @odata.count in meta when present', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({
        body: {
          '@odata.count': 2000,
          value: [{ accountid: 'aaaaaaaa-1111-2222-3333-444444444444' }],
          '@odata.nextLink': 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=cookie',
        },
      }),
    ) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: { entitySetName: 'accounts', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.totalCount).toBe(2000);
  });
});

// ════════════════════════════════════════════════════════════════════
// queryRecords — auto-paginate (legacy returnAll)
// ════════════════════════════════════════════════════════════════════

describe('queryRecords — auto-paginate (legacy returnAll)', () => {
  it('chains pages until done', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ accountid: '1' }, { accountid: '2' }],
          '@odata.nextLink': 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=p2',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ accountid: '3' }, { accountid: '4' }],
          '@odata.nextLink': 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=p3',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ accountid: '5' }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: { returnAll: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any[])).toHaveLength(5);
    expect(res.meta?.totalItems).toBe(5);
    expect(res.meta?.pages).toBe(3);
    expect(res.meta?.truncated).toBeUndefined();
  });

  it('legacy without returnAll: extracts value[] for backward compat', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({
        body: {
          value: [{ accountid: 'aaaaaaaa-1111-2222-3333-444444444444', name: 'A' }],
          '@odata.nextLink': 'https://acme.crm.dynamics.com/api/data/v9.2/accounts?$skiptoken=ignored',
        },
      }),
    ) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);

    // Legacy path: data is just the value[] array
    expect(Array.isArray(res.data)).toBe(true);
    expect((res.data as any[])[0].accountid).toBe('aaaaaaaa-1111-2222-3333-444444444444');
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy backward-compat
// ════════════════════════════════════════════════════════════════════

describe('legacy create — without useExactFieldNames flag', () => {
  it('uses params.name (top-level) + additionalFields', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.name).toBe('Contoso');
      expect(body.emailaddress1).toBe('a@b.com');
      return makeRes({ status: 201, body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: {
        name: 'Contoso',
        additionalFields: { emailaddress1: 'a@b.com' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('flattens composite addresses for legacy callers', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.address1_line1).toBe('123 Main St');
      expect(body.address1_city).toBe('Seattle');
      expect(body.address2_line1).toBe('456 Side St');
      expect(body.addresses).toBeUndefined();  // original nested key removed
      return makeRes({ status: 201, body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: {
        name: 'Contoso',
        additionalFields: {
          addresses: {
            address: [
              { line1: '123 Main St', city: 'Seattle' },
              { line1: '456 Side St', city: 'Bellevue' },
            ],
          },
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('returns error when name missing in legacy path', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: { additionalFields: { emailaddress1: 'a@b.com' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Account name is required');
  });

  it('handshake path skips composite address flatten', async () => {
    // Si user pasa `addresses` con useExactFieldNames=true, NO debe flattenar
    // (handshake adapter espera body as-is con logical names ya flat).
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      // El body se pasa as-is — `addresses` queda raw (warning sería del adapter UI)
      expect(body.addresses).toBeDefined();
      expect(body.address1_line1).toBeUndefined();
      return makeRes({ status: 201, body: { accountid: 'aaaaaaaa-1111-2222-3333-444444444444' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: {
        entitySetName: 'accounts',
        useExactFieldNames: true,
        body: {
          name: 'Contoso',
          addresses: { address: [{ line1: 'X' }] },  // raw, no flatten
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('legacy update flatten via updateFields', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.address1_city).toBe('Seattle');
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'update',
      parameters: {
        accountId: 'aaaaaaaa-1111-2222-3333-444444444444',
        updateFields: {
          addresses: {
            address: [{ city: 'Seattle' }],
          },
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// Auth / errors
// ════════════════════════════════════════════════════════════════════

describe('auth handling', () => {
  it('reads accessToken + instanceUrl', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url.startsWith('https://acme.crm.dynamics.com')).toBe(true);
      expect(init.headers.Authorization).toBe('Bearer oauth-token-x');
      expect(init.headers['OData-Version']).toBe('4.0');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.testConnection!(FAKE_CREDS);
  });

  it('reads oauthTokenData.access_token fallback', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer nested-token');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.testConnection!({
      oauthTokenData: { access_token: 'nested-token' },
      instanceUrl: 'https://acme.crm.dynamics.com',
    } as any);
  });

  it('returns error when instanceUrl missing', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: { accessToken: 'abc' } as any,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('instanceUrl is required');
  });

  it('parses JSON error.message from Dynamics', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ status: 400, body: { error: { code: '0x80048d04', message: 'Required field missing' } } }),
    ) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'create',
      parameters: { entitySetName: 'accounts', useExactFieldNames: true, body: { emailaddress1: 'X' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Required field missing');
  });

  it('non-JSON HTML body surfaces text snippet (Fase 13.4 hardening)', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 500,  // non-retryable to keep test fast
      headers: { get: () => null },
      json: async () => { throw new Error('not JSON'); },
      text: async () => '<html><body><h1>Service Unavailable</h1></body></html>',
    })) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Dynamics API 500');
    expect(res.error).toContain('Service Unavailable');
  });

  it('401 with empty body surfaces "HTTP 401" fallback', async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      headers: { get: () => null },
      json: async () => { throw new Error('not JSON'); },
      text: async () => '',
    })) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Dynamics API 401');
    expect(res.error).toContain('HTTP 401');
  });
});

// ════════════════════════════════════════════════════════════════════
// URL handling — instance URL variants
// ════════════════════════════════════════════════════════════════════

describe('URL handling', () => {
  it('strips trailing slashes from instanceUrl', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://acme.crm.dynamics.com/api/data/v9.2/accounts(aaaaaaaa-1111-2222-3333-444444444444)');
      return makeRes({ body: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: { ...FAKE_CREDS, instanceUrl: 'https://acme.crm.dynamics.com////' },
    } as any);
  });

  it('respects URL with /api/data/ already included', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://acme.crm.dynamics.com/api/data/v9.0/accounts(aaaaaaaa-1111-2222-3333-444444444444)');
      return makeRes({ body: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: { ...FAKE_CREDS, instanceUrl: 'https://acme.crm.dynamics.com/api/data/v9.0' },
    } as any);
  });

  it('falls back to creds.url when instanceUrl missing', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url.startsWith('https://contoso.crm.dynamics.com')).toBe(true);
      return makeRes({ body: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'get',
      parameters: { entitySetName: 'accounts', recordId: 'aaaaaaaa-1111-2222-3333-444444444444' },
      credentials: { accessToken: 'abc', url: 'https://contoso.crm.dynamics.com' } as any,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// defaultContractPerOperation surface
// ════════════════════════════════════════════════════════════════════

describe('defaultContractPerOperation', () => {
  it('account ops have correct default contracts', () => {
    const dc = microsoftDynamicsCrmExecutor.defaultContractPerOperation!;
    expect(dc['account:create']).toBe('reciprocal');
    expect(dc['account:update']).toBe('reciprocal');
    expect(dc['account:get']).toBe('inbound');
    expect(dc['account:getAll']).toBe('inbound');
    expect(dc['account:delete']).toBe('governed');
  });

  it('supportedOperations covers all 5 account ops', () => {
    expect(microsoftDynamicsCrmExecutor.supportedOperations).toEqual([
      'account:create',
      'account:delete',
      'account:get',
      'account:getAll',
      'account:update',
    ]);
  });
});

// ════════════════════════════════════════════════════════════════════
// Unsupported resources / operations
// ════════════════════════════════════════════════════════════════════

describe('error edge cases', () => {
  it('returns error for unsupported resource (Fase 13 baseline = solo account)', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'contact',
      operation: 'create',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('unsupported resource');
  });

  it('returns error for unsupported operation', async () => {
    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'upsert',  // Fase 14+
      parameters: { entitySetName: 'accounts' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('unsupported operation');
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 13.6 — Mini-hardening
// ════════════════════════════════════════════════════════════════════

describe('Fase 13.6 — OData injection guard in executor (B9)', () => {
  it.each([
    ["name eq 'X'; DROP", 'filter', /;/],
    ['createdon desc /* sneaky */', 'orderBy', /\/\*/],
    ["x eq 'y' -- comment", 'filter', /--/],
  ])('rejects dangerous %s pattern in %s (matches %s)', async (val, field, _pat) => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        entitySetName: 'accounts',
        singlePage: true,
        [field]: val,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('forbidden pattern');
    expect(fetchMock).not.toHaveBeenCalled();  // bloqueado pre-flight
  });

  it('accepts safe filter clause', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: { value: [] } })) as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        entitySetName: 'accounts',
        singlePage: true,
        filter: "name eq 'Contoso' and createdon gt 2024-01-01",
        orderBy: 'createdon desc',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
  });

  it('also validates legacy filters.query path', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        filters: { query: "name eq 'X'; DROP" },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('forbidden pattern');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Fase 13.6 — $count=true wiring (B11)', () => {
  it('singlePage=true adds $count=true to URL', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('$count=true');
      return makeRes({
        body: {
          '@odata.count': 12345,
          value: [{ accountid: 'aaaaaaaa-1111-2222-3333-444444444444' }],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: { entitySetName: 'accounts', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);

    // Now totalCount actually populates (no longer dead code)
    expect(res.meta?.totalCount).toBe(12345);
  });

  it('legacy paths (returnAll, single fetch) do NOT request $count', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).not.toContain('$count=true');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftDynamicsCrmExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {},  // no singlePage, no returnAll
      credentials: FAKE_CREDS,
    } as any);
  });
});
