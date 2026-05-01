// ═══════════════════════════════════════════════════════════════════
// lib/services/excel/schema.test.ts — Fase 14.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro). Cubre los 4 helpers públicos + type inference + auth.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  excelInferredTypeToNativeKey,
  getTableSchema,
  getToken,
  listTables,
  listWorkbooks,
  listWorksheets,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_OAUTH: ServiceCredentials = { accessToken: 'oauth-token-x' };
const FAKE_NESTED: ServiceCredentials = {
  oauthTokenData: { access_token: 'nested-token-y' },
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
// excelInferredTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('excelInferredTypeToNativeKey', () => {
  it.each([
    ['string',   'excel:string'],
    ['number',   'excel:number'],
    ['boolean',  'excel:boolean'],
    ['date',     'excel:date'],
    ['datetime', 'excel:datetime'],
    ['currency', 'excel:currency'],
    ['percent',  'excel:percent'],
    ['formula',  'excel:formula'],
    ['error',    'excel:error'],
  ] as const)('%s → %s', (type, expected) => {
    expect(excelInferredTypeToNativeKey(type)).toBe(expected);
  });

  it('mixed → string defensive default', () => {
    expect(excelInferredTypeToNativeKey('mixed')).toBe('excel:string');
  });

  it('empty → string defensive default', () => {
    expect(excelInferredTypeToNativeKey('empty')).toBe('excel:string');
  });
});

// ════════════════════════════════════════════════════════════════════
// getToken — pure
// ════════════════════════════════════════════════════════════════════

describe('getToken', () => {
  it('reads accessToken (canonical)', () => {
    expect(getToken({ accessToken: 'abc' })).toBe('abc');
  });

  it('falls back to oauthTokenData.access_token', () => {
    expect(getToken({ oauthTokenData: { access_token: 'nested' } })).toBe('nested');
  });

  it('falls back to plain token field', () => {
    expect(getToken({ token: 'plain' })).toBe('plain');
  });

  it('accessToken wins over nested', () => {
    expect(getToken({ accessToken: 'top', oauthTokenData: { access_token: 'nested' } }))
      .toBe('top');
  });

  it('returns empty string when no token present', () => {
    expect(getToken({})).toBe('');
  });
});

// ════════════════════════════════════════════════════════════════════
// listWorkbooks — pagination + post-filter
// ════════════════════════════════════════════════════════════════════

describe('listWorkbooks', () => {
  it('fetches /me/drive/root/search default + post-filters .xlsx', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { id: 'a1', name: 'Q1Report.xlsx', size: 12345,
            lastModifiedDateTime: '2026-04-15T10:00:00Z',
            webUrl: 'https://x.sharepoint.com/Q1.xlsx',
            parentReference: { driveId: 'drive-1' } },
          { id: 'a2', name: 'old.xlsx.bak', size: 999 },  // false positive — should filter out
          { id: 'a3', name: 'Sales.XLSX', size: 5000,
            lastModifiedDateTime: '2026-04-20T08:00:00Z' },  // case-insensitive .xlsx
          { id: 'a4', name: 'notes.docx', size: 100 },  // not Excel
        ],
      },
    }));

    const out = await listWorkbooks(FAKE_OAUTH);

    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain("https://graph.microsoft.com/v1.0/me/drive/root/search(q='.xlsx')");
    expect(call[0]).toContain('$select=');
    expect(call[1].headers.Authorization).toBe('Bearer oauth-token-x');

    expect(out).toHaveLength(2);  // .bak and .docx filtered out
    // Sort: most recent first
    expect(out[0]!.name).toBe('Sales.XLSX');
    expect(out[1]!.name).toBe('Q1Report.xlsx');
    expect(out[1]!.driveId).toBe('drive-1');
    expect(out[1]!.size).toBe(12345);
  });

  it('uses /drives/{driveId} when driveId provided (SharePoint)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listWorkbooks(FAKE_OAUTH, { driveId: 'b!abc-123' });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/drives/b!abc-123/root/search');
  });

  it('paginates via @odata.nextLink', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: 'p1', name: 'A.xlsx' }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/me/drive/root/search?$skiptoken=cookie',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ id: 'p2', name: 'B.xlsx' }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listWorkbooks(FAKE_OAUTH);
    expect(out).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('respects pageSize cap (max 200)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listWorkbooks(FAKE_OAUTH, { pageSize: 5000 });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('$top=200');  // capped
  });

  it('respects custom pageSize when within bounds', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listWorkbooks(FAKE_OAUTH, { pageSize: 50 });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('$top=50');
  });

  it('uses oauthTokenData fallback for token', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listWorkbooks(FAKE_NESTED);
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[1].headers.Authorization).toBe('Bearer nested-token-y');
  });

  it('throws on missing token', async () => {
    await expect(listWorkbooks({})).rejects.toThrow(/missing access token/);
  });

  it('throws on Graph API error with parsed message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 401,
      body: { error: { code: 'InvalidAuthenticationToken', message: 'Access token has expired' } },
    }));
    await expect(listWorkbooks(FAKE_OAUTH)).rejects.toThrow(/Access token has expired/);
  });

  it('throws on HTTP fallback when no body (use 500 to avoid retry storm)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ status: 500, body: {} }));
    await expect(listWorkbooks(FAKE_OAUTH)).rejects.toThrow(/HTTP 500/);
  });

  it('returns empty when no .xlsx files match', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { value: [{ id: 'x', name: 'doc.docx' }] },
    }));
    expect(await listWorkbooks(FAKE_OAUTH)).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// listWorksheets
// ════════════════════════════════════════════════════════════════════

describe('listWorksheets', () => {
  it('fetches /workbook/worksheets and parses entries sorted by position', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { id: '{abc}', name: 'Sheet2', position: 1, visibility: 'Visible' },
          { id: '{xyz}', name: 'Sheet1', position: 0, visibility: 'Visible' },
          { id: '{hid}', name: 'Hidden',  position: 2, visibility: 'Hidden' },
        ],
      },
    }));

    const out = await listWorksheets(FAKE_OAUTH, 'wb-123');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/me/drive/items/wb-123/workbook/worksheets');
    expect(call[0]).toContain('$select=id,name,position,visibility');

    expect(out).toHaveLength(3);
    expect(out.map((w) => w.name)).toEqual(['Sheet1', 'Sheet2', 'Hidden']);
    expect(out[2]!.visibility).toBe('Hidden');
  });

  it('respects driveId override', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listWorksheets(FAKE_OAUTH, 'wb-123', { driveId: 'drive-1' });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/drives/drive-1/items/wb-123');
  });

  it('encodes workbookId with special chars', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listWorksheets(FAKE_OAUTH, '01ABCDE/FOO!XYZ');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/items/01ABCDE%2FFOO!XYZ/workbook');
  });

  it('throws when workbookId empty', async () => {
    await expect(listWorksheets(FAKE_OAUTH, '')).rejects.toThrow(/workbookId is required/);
  });

  it('handles unknown visibility safely (defaults to Visible)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { value: [{ id: 's1', name: 'X', position: 0, visibility: 'WeirdNewValue' }] },
    }));
    const out = await listWorksheets(FAKE_OAUTH, 'wb');
    expect(out[0]!.visibility).toBe('Visible');
  });

  it('returns empty array when value missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: {} }));
    expect(await listWorksheets(FAKE_OAUTH, 'wb')).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('workbook-scoped listing (no worksheetId filter)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { id: 't1', name: 'Customers', showHeaders: true,  showTotals: false },
          { id: 't2', name: 'Orders',    showHeaders: true,  showTotals: true  },
        ],
      },
    }));

    const out = await listTables(FAKE_OAUTH, 'wb-1');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/me/drive/items/wb-1/workbook/tables');
    expect(call[0]).not.toContain('/worksheets/');

    expect(out).toHaveLength(2);
    expect(out[0]!.name).toBe('Customers');
    expect(out[0]!.showHeaders).toBe(true);
    expect(out[1]!.showTotals).toBe(true);
    expect(out[0]!.worksheetId).toBeUndefined();
  });

  it('worksheet-scoped listing (with worksheetId filter)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { value: [{ id: 't3', name: 'Q1Sales', showHeaders: true, showTotals: false }] },
    }));

    const out = await listTables(FAKE_OAUTH, 'wb-1', { worksheetId: '{sheet-abc}' });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/workbook/worksheets/%7Bsheet-abc%7D/tables');

    expect(out[0]!.worksheetId).toBe('{sheet-abc}');
  });

  it('respects driveId override', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listTables(FAKE_OAUTH, 'wb-1', { driveId: 'drive-2' });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/drives/drive-2/items/wb-1');
  });

  it('showHeaders defaults to true when missing (Excel convention)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { value: [{ id: 't', name: 'X' }] },  // no showHeaders/showTotals
    }));
    const out = await listTables(FAKE_OAUTH, 'wb');
    expect(out[0]!.showHeaders).toBe(true);
    expect(out[0]!.showTotals).toBe(false);
  });

  it('throws when workbookId empty', async () => {
    await expect(listTables(FAKE_OAUTH, '')).rejects.toThrow(/workbookId is required/);
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableSchema — type inference
// ════════════════════════════════════════════════════════════════════

describe('getTableSchema', () => {
  function mockTable3RoundTrips(opts: {
    showHeaders?:  boolean;
    values:        any[][];
    numberFormat?: string[][];
    formulas?:     any[][];
    columns:       Array<{ id: string; name: string; index: number }>;
    address?:      string;
    rowCount?:     number;
  }) {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          id:          'tbl-1',
          name:        'TestTable',
          showHeaders: opts.showHeaders !== false,
          showTotals:  false,
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: {
          values:       opts.values,
          numberFormat: opts.numberFormat ?? opts.values.map((r) => r.map(() => 'General')),
          formulas:     opts.formulas ?? opts.values.map((r) => r.map(() => null)),
          address:      opts.address ?? 'Sheet1!A1:Z100',
          rowCount:     opts.rowCount ?? opts.values.length,
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: opts.columns },
      }));
    return fetchMock;
  }

  it('parses table metadata + range + columns in 3 round-trips', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Name', 'Age', 'Salary'],     // header row
        ['Alice', 30, 50000],
        ['Bob',   25, 45000],
      ],
      numberFormat: [
        ['General', 'General', 'General'],
        ['General', 'General', '$#,##0'],
        ['General', 'General', '$#,##0'],
      ],
      columns: [
        { id: 'c1', name: 'Name',   index: 0 },
        { id: 'c2', name: 'Age',    index: 1 },
        { id: 'c3', name: 'Salary', index: 2 },
      ],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb-1', 'TestTable');

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(schema.workbook.id).toBe('wb-1');
    expect(schema.table.name).toBe('TestTable');
    expect(schema.table.showHeaders).toBe(true);
    expect(schema.rangeAddress).toBe('Sheet1!A1:Z100');

    expect(schema.columns).toHaveLength(3);

    const nameCol = schema.columns.find((c) => c.name === 'Name')!;
    expect(nameCol.inferredType).toBe('string');
    expect(nameCol.nativeType).toBe('excel:string');
    expect(nameCol.observedCount).toBe(2);

    const ageCol = schema.columns.find((c) => c.name === 'Age')!;
    expect(ageCol.inferredType).toBe('number');

    const salaryCol = schema.columns.find((c) => c.name === 'Salary')!;
    expect(salaryCol.inferredType).toBe('currency');
  });

  it('infers boolean column', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Active'],
        [true],
        [false],
        [true],
      ],
      columns: [{ id: 'c', name: 'Active', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('boolean');
  });

  it('infers date column from numberFormat tokens', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Date'],
        [44927],     // Excel serial number for 2023-01-01
        [44958],
      ],
      numberFormat: [
        ['General'],
        ['m/d/yyyy'],
        ['m/d/yyyy'],
      ],
      columns: [{ id: 'c', name: 'Date', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('date');
  });

  it('infers datetime when format has time tokens', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Timestamp'],
        [44927.5],
      ],
      numberFormat: [
        ['General'],
        ['m/d/yyyy h:mm AM/PM'],
      ],
      columns: [{ id: 'c', name: 'Timestamp', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('datetime');
  });

  it('infers percent from "%" in numberFormat', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Rate'],
        [0.15],
        [0.20],
      ],
      numberFormat: [
        ['General'],
        ['0.00%'],
        ['0.00%'],
      ],
      columns: [{ id: 'c', name: 'Rate', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('percent');
  });

  it('infers ISO date string column', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Created'],
        ['2026-04-15'],
        ['2026-04-20'],
      ],
      columns: [{ id: 'c', name: 'Created', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('date');
  });

  it('infers ISO datetime string column', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Logged'],
        ['2026-04-15T10:30:00Z'],
      ],
      columns: [{ id: 'c', name: 'Logged', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('datetime');
  });

  it('infers formula column (writable=false later)', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Total'],
        [150],
        [200],
      ],
      formulas: [
        [null],
        ['=SUM(A2:B2)'],
        ['=SUM(A3:B3)'],
      ],
      columns: [{ id: 'c', name: 'Total', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('formula');
  });

  it('infers error column (#REF!, #NAME?, etc.)', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Lookup'],
        ['#REF!'],
        ['#N/A'],
      ],
      columns: [{ id: 'c', name: 'Lookup', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('error');
  });

  it('mixed types → string (defensive)', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Mixed'],
        ['hello'],
        [42],
        [true],
      ],
      columns: [{ id: 'c', name: 'Mixed', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('mixed');
    expect(schema.columns[0]!.nativeType).toBe('excel:string');
  });

  it('all-empty column → empty (observedCount=0)', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['Notes'],
        [null],
        [''],
        [null],
      ],
      columns: [{ id: 'c', name: 'Notes', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('empty');
    expect(schema.columns[0]!.observedCount).toBe(0);
    expect(schema.columns[0]!.nativeType).toBe('excel:string');
  });

  it('skips header row when showHeaders=true', async () => {
    // If header row was inferred as data, "Name" string + Alice/Bob would mix
    // — but with skip, only Alice/Bob are sampled → string
    const fetchMock = mockTable3RoundTrips({
      showHeaders: true,
      values: [
        ['Name'],
        ['Alice'],
        ['Bob'],
      ],
      columns: [{ id: 'c', name: 'Name', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.inferredType).toBe('string');
    expect(schema.columns[0]!.observedCount).toBe(2);  // only data rows
  });

  it('does not skip when showHeaders=false', async () => {
    const fetchMock = mockTable3RoundTrips({
      showHeaders: false,
      values: [
        ['header-or-data?'],
        ['data2'],
      ],
      columns: [{ id: 'c', name: 'col0', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns[0]!.observedCount).toBe(2);  // both rows sampled
  });

  it('respects sampleSize cap', async () => {
    const values: any[][] = [['Header']];
    for (let i = 1; i <= 100; i++) values.push([`val${i}`]);

    const fetchMock = mockTable3RoundTrips({
      values,
      columns: [{ id: 'c', name: 'col0', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T', { sampleSize: 5 });
    expect(schema.columns[0]!.observedCount).toBe(5);
  });

  it('throws when workbookId or tableNameOrId missing', async () => {
    await expect(getTableSchema(FAKE_OAUTH, '', 'T')).rejects.toThrow(/workbookId is required/);
    await expect(getTableSchema(FAKE_OAUTH, 'wb', '')).rejects.toThrow(/tableNameOrId is required/);
  });

  it('encodes workbookId and tableNameOrId in URL', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [['H'], ['x']],
      columns: [{ id: 'c', name: 'H', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await getTableSchema(FAKE_OAUTH, 'wb/123', 'My Table!');
    const url1 = (fetchMock as any).mock.calls[0][0] as string;
    expect(url1).toContain('/items/wb%2F123/workbook/tables/My%20Table!');
  });

  it('respects driveId override', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [['H'], ['x']],
      columns: [{ id: 'c', name: 'H', index: 0 }],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await getTableSchema(FAKE_OAUTH, 'wb', 'T', { driveId: 'drive-1' });
    const url1 = (fetchMock as any).mock.calls[0][0] as string;
    expect(url1).toContain('/drives/drive-1/items/wb');
  });

  it('handles columns out of order (uses index field, not array position)', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [
        ['A', 'B', 'C'],
        ['x', 1, true],
      ],
      columns: [
        { id: 'c3', name: 'C', index: 2 },  // out of natural order
        { id: 'c1', name: 'A', index: 0 },
        { id: 'c2', name: 'B', index: 1 },
      ],
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.columns.find((c) => c.name === 'A')!.inferredType).toBe('string');
    expect(schema.columns.find((c) => c.name === 'B')!.inferredType).toBe('number');
    expect(schema.columns.find((c) => c.name === 'C')!.inferredType).toBe('boolean');
  });

  it('preserves rowCount in schema', async () => {
    const fetchMock = mockTable3RoundTrips({
      values: [['H'], ['x']],
      columns: [{ id: 'c', name: 'H', index: 0 }],
      rowCount: 250,
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getTableSchema(FAKE_OAUTH, 'wb', 'T');
    expect(schema.rowCount).toBe(250);
  });
});
