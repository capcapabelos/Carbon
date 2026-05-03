// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/salesforce.executor.test.ts — Fase 12.4
//
// Cubre:
//   · Handshake-driven shape: useExactFieldNames + sObjectName + recordId
//   · Real upsert via externalIdField/externalIdValue (PATCH ext-id URL)
//   · SOQL paging: singlePage + nextRecordsUrl + auto-pagination
//   · Path C update fallback (PATCH 204)
//   · Legacy backward-compat: case-mangle preservado sin flag
//   · Trigger polling
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { salesforceExecutor } from './salesforce.executor';

const FAKE_CREDS: any = {
  accessToken: 'oauth-token-x',
  instanceUrl: 'https://acme.my.salesforce.com',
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
// CRUD — handshake-driven (useExactFieldNames + sObjectName)
// ════════════════════════════════════════════════════════════════════

describe('createRecord — handshake path (useExactFieldNames=true)', () => {
  it('POSTs to /sobjects/{sObjectName} with EXACT field names (no case mangle)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe(`https://acme.my.salesforce.com/services/data/v59.0/sobjects/Lead`);
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body);
      expect(body).toEqual({
        Email: 'a@b.com',
        FirstName: 'Foo',
        Custom_Field__c: 'X',  // underscore preserved
      });
      return makeRes({ status: 201, body: { id: '00Q3000001abcde', success: true, errors: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource:  'lead',
      operation: 'create',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        additionalFields: {
          Email: 'a@b.com',
          FirstName: 'Foo',
          Custom_Field__c: 'X',
        },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).id).toBe('00Q3000001abcde');
  });

  it('customObject create uses sObjectName from params', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/sobjects/MyThing__c');
      return makeRes({ status: 201, body: { id: 'a06X0', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'customObject',
      operation: 'create',
      parameters: {
        sObjectName: 'MyThing__c',
        useExactFieldNames: true,
        additionalFields: { Name: 'foo' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('legacy customObject path (no sObjectName, uses params.customObject)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/sobjects/Legacy__c');
      return makeRes({ status: 201, body: { id: 'a06L0', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'customObject',
      operation: 'create',
      parameters: { customObject: 'Legacy__c', additionalFields: { name: 'foo' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('drops empty string and undefined values from body', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body).toEqual({ Email: 'a@b.com' });
      return makeRes({ status: 201, body: { id: 'X', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'create',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        additionalFields: {
          Email: 'a@b.com',
          FirstName: '',
          LastName: undefined,
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// upsertRecord — real Salesforce upsert
// ════════════════════════════════════════════════════════════════════

describe('upsertRecord — real PATCH /sobjects/{Name}/{Field}/{Value}', () => {
  it('PATCHes to external-id URL with body, returns 200 on existing record', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe(
        'https://acme.my.salesforce.com/services/data/v59.0/sobjects/Contact/External_Id__c/abc-123',
      );
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ Email: 'new@b.com', FirstName: 'Foo' });
      return makeRes({ status: 200, body: { id: '003OLD', success: true, created: false } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'contact',
      operation: 'upsert',
      parameters: {
        sObjectName: 'Contact',
        useExactFieldNames: true,
        externalIdField: 'External_Id__c',
        externalIdValue: 'abc-123',
        additionalFields: { Email: 'new@b.com', FirstName: 'Foo' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).id).toBe('003OLD');
    expect((res.data as any).created).toBe(false);
  });

  it('returns 201 on newly created record', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ status: 201, body: { id: '003NEW', success: true, created: true } }),
    ) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'upsert',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        externalIdField: 'My_Ext__c',
        externalIdValue: 'foo-bar',
        additionalFields: { Email: 'x@y.com' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).created).toBe(true);
  });

  it('encodes externalIdValue properly (with special chars)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/External_Id__c/abc%2Bdef'); // + → %2B
      return makeRes({ status: 200, body: { id: 'X', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'upsert',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        externalIdField: 'External_Id__c',
        externalIdValue: 'abc+def',
        additionalFields: { Email: 'x@y.com' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('falls back to createRecord when externalIdField missing (legacy compat)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://acme.my.salesforce.com/services/data/v59.0/sobjects/Lead');
      expect(init.method).toBe('POST');  // create, not PATCH
      return makeRes({ status: 201, body: { id: '003NEW', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'upsert',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        // no externalIdField/externalIdValue
        additionalFields: { Email: 'a@b.com' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('falls back to create when externalIdValue is empty', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.method).toBe('POST');
      return makeRes({ status: 201, body: { id: 'X', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'upsert',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        externalIdField: 'My_Ext__c',
        externalIdValue: '',
        additionalFields: { Email: 'a@b.com' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// updateRecord — handshake recordId + Path C
// ════════════════════════════════════════════════════════════════════

describe('updateRecord — handshake recordId path', () => {
  it('PATCHes to /sobjects/{Name}/{recordId} with updateFields', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://acme.my.salesforce.com/services/data/v59.0/sobjects/Lead/00Q3000001abcde');
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ Email: 'new@b.com', Status: 'Closed' });
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'update',
      parameters: {
        sObjectName: 'Lead',
        useExactFieldNames: true,
        recordId: '00Q3000001abcde',
        updateFields: { Email: 'new@b.com', Status: 'Closed' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(true);  // 204 wrap
  });

  it('legacy <resource>Id path still works (no recordId)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/sobjects/Account/001ABCDEF');
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'account',
      operation: 'update',
      parameters: { accountId: '001ABCDEF', updateFields: { name: 'foo' } },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('returns error when no ID provided', async () => {
    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'update',
      parameters: { sObjectName: 'Lead', useExactFieldNames: true, updateFields: { Email: 'x' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('ID is required');
  });
});

// ════════════════════════════════════════════════════════════════════
// SOQL paging — singlePage + nextRecordsUrl
// ════════════════════════════════════════════════════════════════════

describe('queryRecords — SOQL paging (singlePage)', () => {
  it('singlePage:true returns first page + meta.nextRecordsUrl when present', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/query?q=');
      expect(decodeURIComponent(url.split('q=')[1]!)).toBe(
        'SELECT FIELDS(ALL) FROM Lead LIMIT 100',
      );
      return makeRes({
        body: {
          records: [{ Id: '1' }, { Id: '2' }],
          totalSize: 2000,
          done: false,
          nextRecordsUrl: '/services/data/v59.0/query/01gXXX-2000',
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: {
        sObjectName: 'Lead',
        soql: 'SELECT FIELDS(ALL) FROM Lead LIMIT 100',
        singlePage: true,
        limit: 100,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).records).toHaveLength(2);
    expect(res.meta?.type).toBe('singlePage');
    expect(res.meta?.nextRecordsUrl).toBe('/services/data/v59.0/query/01gXXX-2000');
    expect(res.meta?.done).toBe(false);
    expect(res.meta?.totalSize).toBe(2000);
  });

  it('singlePage with done=true omits nextRecordsUrl from meta', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ body: { records: [{ Id: '1' }], totalSize: 1, done: true } }),
    ) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: {
        sObjectName: 'Lead',
        soql: 'SELECT FIELDS(ALL) FROM Lead LIMIT 100',
        singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.done).toBe(true);
    expect(res.meta?.nextRecordsUrl).toBeUndefined();
  });

  it('continuation page via nextRecordsUrl bypasses SOQL build', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://acme.my.salesforce.com/services/data/v59.0/query/01gXXX-2000');
      return makeRes({
        body: {
          records: [{ Id: '3' }, { Id: '4' }],
          totalSize: 4,
          done: true,
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: {
        sObjectName: 'Lead',
        nextRecordsUrl: '/services/data/v59.0/query/01gXXX-2000',
        singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).records).toHaveLength(2);
    expect(res.meta?.done).toBe(true);
  });

  it('uses pre-built soql when provided (handshake adapter path)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const decoded = decodeURIComponent(url.split('q=')[1]!);
      expect(decoded).toBe("SELECT FIELDS(ALL) FROM Account WHERE Type = 'Customer' LIMIT 50");
      return makeRes({ body: { records: [], totalSize: 0, done: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'account',
      operation: 'getAll',
      parameters: {
        sObjectName: 'Account',
        soql: "SELECT FIELDS(ALL) FROM Account WHERE Type = 'Customer' LIMIT 50",
        singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('queryRecords — auto-paginate (legacy non-singlePage)', () => {
  it('chains pages until done', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          records: [{ Id: '1' }, { Id: '2' }],
          done: false,
          nextRecordsUrl: '/services/data/v59.0/query/page2',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: {
          records: [{ Id: '3' }, { Id: '4' }],
          done: false,
          nextRecordsUrl: '/services/data/v59.0/query/page3',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: {
          records: [{ Id: '5' }],
          done: true,
        },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: { sObjectName: 'Lead' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).records).toHaveLength(5);
    expect((res.data as any).done).toBe(true);
    expect(res.meta?.type).toBe('autoPaginated');
    expect(res.meta?.pages).toBe(3);
  });

  it('legacy default builds SELECT FIELDS(ALL) with limit=50', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const decoded = decodeURIComponent(url.split('q=')[1]!);
      expect(decoded).toBe('SELECT FIELDS(ALL) FROM Lead LIMIT 50');
      return makeRes({ body: { records: [], done: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// addNote / addComment — handshake parentId + legacy <resource>Id
// ════════════════════════════════════════════════════════════════════

describe('addNote — handshake parentId path', () => {
  it('handshake parentId creates Note with ParentId/Title/Body', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toContain('/sobjects/Note');
      const body = JSON.parse(init.body);
      expect(body).toEqual({
        ParentId: '00Q3000001abcde',
        Title: 'My Note',
        Body: 'Body content',
      });
      return makeRes({ status: 201, body: { id: '002NOTE', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'addNote',
      parameters: {
        parentId: '00Q3000001abcde',
        title: 'My Note',
        body: 'Body content',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).id).toBe('002NOTE');
  });

  it('legacy leadId path still works', async () => {
    globalThis.fetch = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.ParentId).toBe('legacy-id');
      return makeRes({ status: 201, body: { id: 'X', success: true } });
    }) as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'addNote',
      parameters: { leadId: 'legacy-id', title: 'T', body: 'B' },
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('addCaseComment — handshake parentId path', () => {
  it('handshake parentId creates CaseComment', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toContain('/sobjects/CaseComment');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ ParentId: '500ABC', CommentBody: 'A comment' });
      return makeRes({ status: 201, body: { id: 'cc1', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'case',
      operation: 'addComment',
      parameters: { parentId: '500ABC', body: 'A comment' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Legacy backward-compat — case-mangle preservado SIN flag
// ════════════════════════════════════════════════════════════════════

describe('legacy create — case-mangle preserved without useExactFieldNames flag', () => {
  it('camelCase additionalFields → PascalCase keys', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body).toEqual({ FirstName: 'Foo', Phone: '555' });
      return makeRes({ status: 201, body: { id: 'X', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'create',
      parameters: {
        // no sObjectName → resolves via RESOURCE_TO_SOBJECT
        // no useExactFieldNames flag
        additionalFields: { firstName: 'Foo', phone: '555' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('top-level fields (email, phone) lifted to PascalCase body keys', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.Email).toBe('a@b.com');
      expect(body.Phone).toBe('555');
      return makeRes({ status: 201, body: { id: 'X', success: true } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.execute({
      resource: 'contact',
      operation: 'create',
      parameters: { email: 'a@b.com', phone: '555' },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// Get / Delete / describe
// ════════════════════════════════════════════════════════════════════

describe('getRecord', () => {
  it('GETs /sobjects/{Name}/{recordId} (handshake recordId)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://acme.my.salesforce.com/services/data/v59.0/sobjects/Lead/00Q3000001abcde');
      return makeRes({ body: { Id: '00Q3000001abcde', Email: 'a@b.com' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'get',
      parameters: { sObjectName: 'Lead', recordId: '00Q3000001abcde' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).Email).toBe('a@b.com');
  });

  it('returns error when ID missing', async () => {
    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'get',
      parameters: { sObjectName: 'Lead' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('ID is required');
  });
});

describe('deleteRecord — governed', () => {
  it('DELETEs and returns 204 wrap', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 204 })) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'delete',
      parameters: { sObjectName: 'Lead', recordId: '00Q' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).deleted).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// Auth / errors
// ════════════════════════════════════════════════════════════════════

describe('auth handling', () => {
  it('reads accessToken + instanceUrl', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url.startsWith('https://acme.my.salesforce.com')).toBe(true);
      expect(init.headers.Authorization).toBe('Bearer oauth-token-x');
      return makeRes({ body: { sobjects: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.testConnection!(FAKE_CREDS);
  });

  it('reads oauthTokenData fallback', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url.startsWith('https://nested.my.salesforce.com')).toBe(true);
      expect(init.headers.Authorization).toBe('Bearer nested-token');
      return makeRes({ body: { sobjects: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await salesforceExecutor.testConnection!({
      oauthTokenData: { access_token: 'nested-token', instance_url: 'https://nested.my.salesforce.com' },
    } as any);
  });

  it('returns error when instanceUrl missing', async () => {
    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'create',
      parameters: { sObjectName: 'Lead', additionalFields: { Email: 'a@b.com' } },
      credentials: { accessToken: 'abc' } as any,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('instanceUrl is required');
  });

  it('parses error array shape from Salesforce', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ status: 400, body: [{ message: 'Required field missing', errorCode: 'REQUIRED_FIELD_MISSING' }] }),
    ) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'create',
      parameters: { sObjectName: 'Lead', useExactFieldNames: true, additionalFields: {} },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Required field missing');
  });
});

// ════════════════════════════════════════════════════════════════════
// Trigger polling — backward compat
// ════════════════════════════════════════════════════════════════════

describe('trigger:poll', () => {
  it('builds SOQL with WHERE > lastTimestamp + ORDER BY DESC LIMIT 100', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const decoded = decodeURIComponent(url.split('q=')[1]!);
      expect(decoded).toBe(
        'SELECT FIELDS(ALL) FROM Lead WHERE CreatedDate > 2026-04-28T00:00:00Z ORDER BY CreatedDate DESC LIMIT 100',
      );
      return makeRes({
        body: { records: [{ Id: '1', CreatedDate: '2026-04-28T01:00:00Z' }] },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'trigger',
      operation: 'poll',
      parameters: { triggerOn: 'leadCreated', lastTimestamp: '2026-04-28T00:00:00Z' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any[]).length).toBe(1);
    expect(res.meta?.snapshot).toEqual({ lastTimestamp: '2026-04-28T01:00:00Z' });
  });

  it('returns error for unknown triggerOn', async () => {
    const res = await salesforceExecutor.execute({
      resource: 'trigger',
      operation: 'poll',
      parameters: { triggerOn: 'unknownEvent' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('Unknown trigger event');
  });
});

// ════════════════════════════════════════════════════════════════════
// defaultContractPerOperation surface
// ════════════════════════════════════════════════════════════════════

describe('defaultContractPerOperation', () => {
  it('upsert is reciprocal for resources that support it', () => {
    const dc = salesforceExecutor.defaultContractPerOperation!;
    expect(dc['lead:upsert']).toBe('reciprocal');
    expect(dc['contact:upsert']).toBe('reciprocal');
    expect(dc['account:upsert']).toBe('reciprocal');
    expect(dc['opportunity:upsert']).toBe('reciprocal');
    expect(dc['customObject:upsert']).toBe('reciprocal');
  });

  it('addNote is outbound, addComment is outbound', () => {
    const dc = salesforceExecutor.defaultContractPerOperation!;
    expect(dc['lead:addNote']).toBe('outbound');
    expect(dc['contact:addNote']).toBe('outbound');
    expect(dc['account:addNote']).toBe('outbound');
    expect(dc['opportunity:addNote']).toBe('outbound');
    expect(dc['case:addComment']).toBe('outbound');
  });

  it('delete and other batch admin ops are governed', () => {
    const dc = salesforceExecutor.defaultContractPerOperation!;
    expect(dc['lead:delete']).toBe('governed');
    expect(dc['lead:addToCampaign']).toBe('governed');
    expect(dc['lead:getSummary']).toBe('governed');
    expect(dc['flow:invoke']).toBe('governed');
    expect(dc['search:query']).toBe('governed');
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 12.6 — Mini-hardening
// ════════════════════════════════════════════════════════════════════

describe('Fase 12.6 — SOQL injection guard in executor (governed search:query)', () => {
  it.each([
    ["SELECT Id FROM Lead; DROP TABLE Lead", /;|DROP/],
    ["SELECT Id FROM Lead WHERE X = 'Y' UNION SELECT * FROM Account", /UNION/],
    ["SELECT Id /* sneaky */ FROM Lead", /\/\*/],
    ["SELECT Id FROM Lead WHERE -- Y", /--/],
    ["DELETE FROM Lead", /DELETE/],
    ["INSERT INTO Lead VALUES (1)", /INSERT/],
    ["UPDATE Lead SET Status='X'", /UPDATE/],
    ["UPSERT Lead", /UPSERT/],
    ["MERGE Lead INTO Account", /MERGE/],
  ])('rejects %s without round-trip', async (query) => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'search',
      operation: 'query',
      parameters: { query },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('forbidden pattern');
    expect(fetchMock).not.toHaveBeenCalled();  // bloqueado pre-flight
  });

  it('accepts safe SOQL query', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ body: { records: [], totalSize: 0, done: true } }),
    ) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'search',
      operation: 'query',
      parameters: { query: "SELECT Id, Name FROM Account WHERE Type = 'Customer' ORDER BY CreatedDate DESC LIMIT 10" },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
  });
});

describe('Fase 12.6 — auto-paginate truncation flag', () => {
  it('surfaces meta.truncated when hit MAX_AUTO_PAGES with pending nextRecordsUrl', async () => {
    // Mock: every page returns nextRecordsUrl, so we never hit done=true.
    let pageNum = 0;
    const fetchMock = vi.fn(async () => {
      pageNum++;
      return makeRes({
        body: {
          records: [{ Id: `r${pageNum}` }],
          done: false,
          nextRecordsUrl: `/services/data/v59.0/query/page${pageNum + 1}`,
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: {},  // legacy: no singlePage
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.type).toBe('autoPaginated');
    expect(res.meta?.pages).toBe(50);  // MAX_AUTO_PAGES cap
    expect(res.meta?.truncated).toBe(true);
    expect(res.meta?.lastNextRecordsUrl).toMatch(/\/services\/data\/v59\.0\/query\/page51/);
    expect((res.data as any).done).toBe(false);  // explicitly not done
  });

  it('does NOT set truncated when paging completes naturally', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({ body: { records: [{ Id: '1' }], done: false, nextRecordsUrl: '/p2' } }))
      .mockResolvedValueOnce(makeRes({ body: { records: [{ Id: '2' }], done: true } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'getAll',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.truncated).toBeUndefined();
    expect(res.meta?.lastNextRecordsUrl).toBeUndefined();
    expect((res.data as any).done).toBe(true);
  });
});

describe('Fase 12.6 — error parsing with empty/non-JSON body', () => {
  it('401 with truly empty body surfaces "HTTP 401" fallback', async () => {
    // Custom mock: text() returns '' (truly empty body — no JSON, no HTML).
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      headers: { get: () => null },
      json: async () => { throw new Error('not JSON'); },
      text: async () => '',
    })) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'create',
      parameters: { sObjectName: 'Lead', useExactFieldNames: true, additionalFields: { Email: 'a@b.com' } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('SF API 401');
    expect(res.error).toContain('HTTP 401');  // fallback message
    expect(res.error).not.toContain('{}');     // no raw stringify of empty object
  });

  it('non-JSON HTML body surfaces truncated text snippet', async () => {
    // Custom mock: text() returns HTML, json() throws. Status 500 (non-retryable)
    // para que el test no dispare el retry storm de retryFetch (5x para 503).
    const htmlBody = '<html><body><h1>Service Unavailable</h1><p>Salesforce is temporarily down for maintenance.</p></body></html>';
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      json: async () => { throw new Error('not JSON'); },
      text: async () => htmlBody,
    })) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'get',
      parameters: { sObjectName: 'Lead', recordId: '00Q' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('SF API 500');
    expect(res.error).toContain('Service Unavailable');  // text snippet preserved
  });

  it('preserves SF JSON error array shape (regression check)', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ status: 400, body: [{ message: 'Required field missing', errorCode: 'REQUIRED_FIELD_MISSING' }] }),
    ) as unknown as typeof fetch;

    const res = await salesforceExecutor.execute({
      resource: 'lead',
      operation: 'create',
      parameters: { sObjectName: 'Lead', useExactFieldNames: true, additionalFields: {} },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Required field missing');
  });
});
