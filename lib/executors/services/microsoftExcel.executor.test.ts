// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/microsoftExcel.executor.test.ts — Fase 14.4
//
// Cubre:
//   · Handshake-driven shape: useExactFieldNames + workbookId + tableName
//     + body + driveId override + columns propagation a meta
//   · OData paging: singlePage + @odata.nextLink + auto-paginate
//   · Lookup scan + cap defensivo (MAX_LOOKUP_ROWS=5000)
//   · Legacy backward-compat: locator objects (params.workbook/worksheet/table)
//     + Object.values fallback preserved
//   · Auth (accessToken + oauthTokenData fallback) + multi-drive URLs
//   · Error parsing defensivo (JSON, empty body, HTML maintenance)
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { microsoftExcelExecutor } from './microsoftExcel.executor';

const FAKE_CREDS: any = { accessToken: 'oauth-token-x' };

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

const SAMPLE_COLUMNS = [
  { id: 'c1', name: 'Email',     index: 0, nativeType: 'excel:string' },
  { id: 'c2', name: 'FirstName', index: 1, nativeType: 'excel:string' },
  { id: 'c3', name: 'Score',     index: 2, nativeType: 'excel:number' },
];

// ════════════════════════════════════════════════════════════════════
// addTableRow — handshake path
// ════════════════════════════════════════════════════════════════════

describe('addTableRow — handshake path', () => {
  it('POSTs to /me/drive/items/{wb}/workbook/tables/{tbl}/rows/add (workbook-wide)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/me/drive/items/wb-1/workbook/tables/Customers/rows/add');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Bearer oauth-token-x');
      const body = JSON.parse(init.body);
      expect(body).toEqual({ values: [['a@b.com', 'Alice', 5000]] });
      return makeRes({ status: 201, body: { values: [['a@b.com', 'Alice', 5000]], index: 0 } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb-1',
        tableName:  'Customers',
        useExactFieldNames: true,
        body: { values: [['a@b.com', 'Alice', 5000]] },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).index).toBe(0);
  });

  it('uses /drives/{driveId} when driveId provided (SharePoint)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/drives/drive-sp/items/wb-1/workbook/tables/Customers/rows/add');
      return makeRes({ status: 201, body: { values: [['x']], index: 0 } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb-1',
        tableName:  'Customers',
        driveId:    'drive-sp',
        useExactFieldNames: true,
        body: { values: [['x']] },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('encodes workbookId and tableName in URL', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/items/wb%2F123/workbook/tables/My%20Table');
      return makeRes({ status: 201, body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb/123',
        tableName:  'My Table',
        useExactFieldNames: true,
        body: { values: [['x']] },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('handshake path fires even without useExactFieldNames flag (workbookId + tableName presence)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/items/wb-1/workbook/tables/T/rows/add');
      return makeRes({ status: 201, body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb-1',
        tableName:  'T',
        body: { values: [['x']] },
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// addTableRow — legacy path
// ════════════════════════════════════════════════════════════════════

describe('addTableRow — legacy path (backward compat)', () => {
  it('uses worksheet-scoped path with locator objects', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/me/drive/items/wb-1/workbook/worksheets/{ws}/tables/T/rows/add');
      return makeRes({ status: 201, body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbook:   { value: 'wb-1' },
        worksheet:  { value: '{ws}' },
        table:      { value: 'T' },
        dataMode: 'raw',
        values: [['legacy']],
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('returns error when legacy path missing IDs', async () => {
    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('workbook, worksheet, and table are required');
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableRows — handshake singlePage + nextLink
// ════════════════════════════════════════════════════════════════════

describe('getTableRows — handshake singlePage', () => {
  it('singlePage:true returns first page + meta.nextLink + meta.columns', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/items/wb-1/workbook/tables/Customers/rows?$top=100');
      return makeRes({
        body: {
          value: [
            { values: [['a@b.com', 'Alice', 50]], index: 0 },
            { values: [['b@b.com', 'Bob',   30]], index: 1 },
          ],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/.../rows?$skip=100',
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbookId: 'wb-1',
        tableName:  'Customers',
        columns:    SAMPLE_COLUMNS,
        limit:      100,
        singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).value).toHaveLength(2);
    expect(res.meta?.type).toBe('singlePage');
    expect(res.meta?.nextLink).toBe('https://graph.microsoft.com/v1.0/.../rows?$skip=100');
    expect(res.meta?.done).toBe(false);
    expect(res.meta?.columns).toEqual(SAMPLE_COLUMNS);
  });

  it('singlePage with no nextLink → done=true', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ body: { value: [{ values: [['a']], index: 0 }] } }),
    ) as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbookId: 'wb-1', tableName: 'T',
        singlePage: true, columns: SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.meta?.done).toBe(true);
    expect(res.meta?.nextLink).toBeUndefined();
  });

  it('continuation page via nextLink bypasses query build', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://graph.microsoft.com/v1.0/.../rows?$skip=100');
      return makeRes({ body: { value: [{ values: [['c@b.com']], index: 100 }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbookId: 'wb-1',
        tableName:  'Customers',
        nextLink:   'https://graph.microsoft.com/v1.0/.../rows?$skip=100',
        singlePage: true,
        columns:    SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.done).toBe(true);
  });

  it('respects custom limit in $top', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('?$top=25');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbookId: 'wb-1', tableName: 'T',
        singlePage: true, limit: 25, columns: SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('default limit 100 when not specified', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('?$top=100');
      return makeRes({ body: { value: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbookId: 'wb-1', tableName: 'T',
        singlePage: true, columns: SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableRows — handshake auto-paginate (no singlePage)
// ════════════════════════════════════════════════════════════════════

describe('getTableRows — handshake auto-paginate', () => {
  it('chains pages via @odata.nextLink until done', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ values: [['a']], index: 0 }, { values: [['b']], index: 1 }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/.../rows?$skip=2',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ values: [['c']], index: 2 }],
        },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbookId: 'wb-1', tableName: 'T',
        // no singlePage → auto-paginate
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any).value).toHaveLength(3);
    expect(res.meta?.type).toBe('autoPaginated');
    expect(res.meta?.pages).toBe(2);
  });

  it('legacy path (no handshake params) returns single page sliced', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ body: { value: [{ values: [['a']] }, { values: [['b']] }] } }),
    ) as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'getRows',
      parameters: {
        workbook:  { value: 'wb-1' },
        worksheet: { value: '{ws}' },
        table:     { value: 'T' },
        limit: 50,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect((res.data as any[])).toHaveLength(2);
  });
});

// ════════════════════════════════════════════════════════════════════
// lookupTableRow — handshake path with cap
// ════════════════════════════════════════════════════════════════════

describe('lookupTableRow — handshake path', () => {
  it('finds matching row by lookupColumn + lookupValue (1 fetch — uses snapshot columns)', async () => {
    // Fase 14.6 dedupe: snapshot.columns viene en params, executor evita
    // el /columns API call. Solo 1 fetch (rows) en lugar de 2.
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/rows?$top=');  // single fetch goes to /rows
      return makeRes({
        body: {
          value: [
            { values: [['a@b.com', 'Alice']], index: 0 },
            { values: [['b@b.com', 'Bob']],   index: 1 },
            { values: [['c@b.com', 'Carol']], index: 2 },
          ],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1',
        tableName:    'Customers',
        lookupColumn: 'Email',
        lookupValue:  'b@b.com',
        useExactFieldNames: true,
        columns:      SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);  // dedupe — solo /rows fetch
    const data = res.data as any;
    expect(data.values).toEqual([['b@b.com', 'Bob']]);
    expect(data.index).toBe(1);
    expect(res.meta?.columns).toEqual(SAMPLE_COLUMNS);
  });

  it('returns error when lookupColumn not found in table', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ body: { value: [{ id: 'c1', name: 'Email', index: 0 }] } }),
    ) as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1', tableName: 'T',
        lookupColumn: 'Phantom',
        lookupValue:  'x',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Column "Phantom" not found');
  });

  it('returns error when no row matches', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({ body: { value: [{ id: 'c1', name: 'Email', index: 0 }] } }))
      .mockResolvedValueOnce(makeRes({ body: { value: [{ values: [['a@b.com']] }] } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1', tableName: 'T',
        lookupColumn: 'Email',
        lookupValue:  'nonexistent@x.com',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('No row found');
  });

  it('surfaces meta.truncated when scan hits MAX_LOOKUP_ROWS cap (1 fetch — snapshot columns)', async () => {
    // Snapshot columns en params → solo 1 fetch (rows). El cap de 5000
    // applies al scan even when the dedupe optimization saved a roundtrip.
    const fetchMock = vi.fn(async () => makeRes({
      body: {
        value: Array.from({ length: 5000 }, (_, i) => ({
          values: [[`row${i}@x.com`]], index: i,
        })),
      },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1', tableName: 'T',
        lookupColumn: 'Email',
        lookupValue:  'row0@x.com',  // matches first
        useExactFieldNames: true,
        columns:      SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);  // first row matched
    expect(fetchMock).toHaveBeenCalledTimes(1);  // dedupe
    expect(res.meta?.truncated).toBe(true);
    expect(res.meta?.scannedRows).toBe(5000);
  });

  it('error message hints truncation when no match in capped scan', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({ body: { value: [{ id: 'c', name: 'Email', index: 0 }] } }))
      .mockResolvedValueOnce(makeRes({
        body: {
          value: Array.from({ length: 5000 }, (_, i) => ({
            values: [[`row${i}@x.com`]], index: i,
          })),
        },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1', tableName: 'T',
        lookupColumn: 'Email',
        lookupValue:  'nonexistent@x.com',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('scanned first 5000 rows');
  });

  it('throws when lookupColumn missing', async () => {
    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId: 'wb-1', tableName: 'T',
        lookupValue: 'x',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('lookupColumn is required');
  });

  it('throws when lookupValue empty', async () => {
    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId: 'wb-1', tableName: 'T',
        lookupColumn: 'Email',
        lookupValue: '',
        useExactFieldNames: true,
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('lookupValue is required');
  });
});

// ════════════════════════════════════════════════════════════════════
// Fase 14.6 — Mini-hardening (M.1: dedupe columns fetch in lookup)
// ════════════════════════════════════════════════════════════════════

describe('Fase 14.6 — M.1: lookup dedupe columns fetch', () => {
  it('uses snapshot.columns when populated (1 fetch only — no /columns API call)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      // The single fetch must go to /rows, NOT /columns
      expect(url).not.toContain('/columns');
      expect(url).toContain('/rows?$top=');
      return makeRes({
        body: {
          value: [
            { values: [['a@b.com', 'Alice', 100]], index: 0 },
            { values: [['b@b.com', 'Bob',   200]], index: 1 },
          ],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1',
        tableName:    'Customers',
        lookupColumn: 'Email',
        lookupValue:  'a@b.com',
        useExactFieldNames: true,
        columns:      SAMPLE_COLUMNS,  // snapshot columns from adapter
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);  // ← key assertion: dedupe
  });

  it('falls back to /columns API fetch when snapshot.columns absent (legacy/non-handshake)', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({  // ← /columns fetch (fallback)
        body: { value: [{ id: 'c1', name: 'Email', index: 0 }] },
      }))
      .mockResolvedValueOnce(makeRes({  // ← /rows fetch
        body: { value: [{ values: [['a@b.com']], index: 0 }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1',
        tableName:    'T',
        lookupColumn: 'Email',
        lookupValue:  'a@b.com',
        useExactFieldNames: true,
        // no `columns` in params → fallback path
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);  // 2 fetches — fallback intact
    const firstUrl = (fetchMock.mock.calls[0]![0] as string);
    expect(firstUrl).toContain('/columns?$select=');
  });

  it('column not found in snapshot.columns fails synchronously (no API fetch)', async () => {
    const fetchMock = vi.fn();  // should NOT be called at all
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1',
        tableName:    'Customers',
        lookupColumn: 'PhantomColumn',
        lookupValue:  'x',
        useExactFieldNames: true,
        columns:      SAMPLE_COLUMNS,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Column "PhantomColumn" not found');
    expect(fetchMock).toHaveBeenCalledTimes(0);  // ← zero round-trips on miss
  });

  it('handles snapshot.columns with missing index field defensively', async () => {
    const fetchMock = vi.fn(async () =>
      makeRes({ body: { value: [{ values: [['a@b.com']], index: 0 }] } }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'lookup',
      parameters: {
        workbookId:   'wb-1',
        tableName:    'T',
        lookupColumn: 'Email',
        lookupValue:  'a@b.com',
        useExactFieldNames: true,
        // Column without `index` field — defaults to 0
        columns: [{ id: 'c', name: 'Email', nativeType: 'excel:string' }],
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Auth + error parsing
// ════════════════════════════════════════════════════════════════════

describe('auth handling', () => {
  it('reads accessToken (canonical)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer oauth-token-x');
      return makeRes({ body: { driveType: 'business' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.testConnection!(FAKE_CREDS);
  });

  it('reads oauthTokenData.access_token fallback (Fase 14.4 hardening)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer nested-token');
      return makeRes({ body: { driveType: 'business' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await microsoftExcelExecutor.testConnection!({
      oauthTokenData: { access_token: 'nested-token' },
    } as any);
  });

  it('parses Graph error.message defensively', async () => {
    globalThis.fetch = vi.fn(async () =>
      makeRes({ status: 404, body: { error: { code: 'ItemNotFound', message: 'The resource could not be found.' } } }),
    ) as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb', tableName: 'T',
        useExactFieldNames: true,
        body: { values: [['x']] },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('The resource could not be found');
  });

  it('non-JSON HTML body surfaces text snippet (Fase 14.4 hardening)', async () => {
    const htmlBody = '<html><body><h1>Service Unavailable</h1></body></html>';
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 500,  // non-retryable to keep test fast
      headers: { get: () => null },
      json: async () => { throw new Error('not JSON'); },
      text: async () => htmlBody,
    })) as unknown as typeof fetch;

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb', tableName: 'T',
        useExactFieldNames: true,
        body: { values: [['x']] },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Graph API 500');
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

    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'addRow',
      parameters: {
        workbookId: 'wb', tableName: 'T',
        useExactFieldNames: true,
        body: { values: [['x']] },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toContain('Graph API 401');
    expect(res.error).toContain('HTTP 401');
  });
});

// ════════════════════════════════════════════════════════════════════
// defaultContractPerOperation surface
// ════════════════════════════════════════════════════════════════════

describe('defaultContractPerOperation', () => {
  it('handshake-mappable ops have correct contracts', () => {
    const dc = microsoftExcelExecutor.defaultContractPerOperation!;
    expect(dc['table:addRow']).toBe('outbound');
    expect(dc['table:getRows']).toBe('inbound');
    expect(dc['table:lookup']).toBe('inbound');
  });

  it('governed ops are flagged as governed', () => {
    const dc = microsoftExcelExecutor.defaultContractPerOperation!;
    expect(dc['table:deleteRow']).toBe('governed');
    expect(dc['table:getColumns']).toBe('governed');
    expect(dc['table:getAll']).toBe('governed');
    expect(dc['table:convertToRange']).toBe('governed');
    expect(dc['workbook:addWorksheet']).toBe('governed');
    expect(dc['workbook:getAll']).toBe('governed');
    expect(dc['worksheet:clear']).toBe('governed');
    expect(dc['worksheet:delete']).toBe('governed');
    expect(dc['worksheet:getAll']).toBe('governed');
  });

  it('worksheet bridge ops have correct contracts (Fase 15+ scope)', () => {
    const dc = microsoftExcelExecutor.defaultContractPerOperation!;
    expect(dc['worksheet:append']).toBe('outbound');
    expect(dc['worksheet:update']).toBe('outbound');
    expect(dc['worksheet:upsert']).toBe('reciprocal');
    expect(dc['worksheet:readRows']).toBe('inbound');
  });
});

describe('error edge cases', () => {
  it('returns error for unsupported operation', async () => {
    const res = await microsoftExcelExecutor.execute({
      resource:  'table',
      operation: 'unsupportedOp',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toContain('unsupported operation');
  });
});
