// ═══════════════════════════════════════════════════════════════════
// lib/services/googleSheets/schema.test.ts — Fase 10.1
//
// Mockea `globalThis.fetch` (lo que `retryFetch` invoca por dentro)
// para cubrir los 3 helpers + type inference + escaping A1.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getSheetSchema,
  inferNativeType,
  listSheets,
  listSpreadsheets,
  quoteSheetTitle,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_CREDS: ServiceCredentials = { accessToken: 'ya29.fake' };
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
// quoteSheetTitle — A1 escaping
// ════════════════════════════════════════════════════════════════════

describe('quoteSheetTitle', () => {
  it('alphanumeric simple → no quotes', () => {
    expect(quoteSheetTitle('Sheet1')).toBe('Sheet1');
    expect(quoteSheetTitle('Data')).toBe('Data');
    expect(quoteSheetTitle('my_sheet')).toBe('my_sheet');
    expect(quoteSheetTitle('Customers_2026')).toBe('Customers_2026');
  });

  it('contains space → wrapped in single quotes', () => {
    expect(quoteSheetTitle('My Data')).toBe("'My Data'");
    expect(quoteSheetTitle('Sheet 1')).toBe("'Sheet 1'");
  });

  it('starts with digit → wrapped (A1 reserved)', () => {
    expect(quoteSheetTitle('2026')).toBe("'2026'");
    expect(quoteSheetTitle('1Q_data')).toBe("'1Q_data'");
  });

  it('embedded single quote → escaped with double quote', () => {
    expect(quoteSheetTitle("Steve's data")).toBe("'Steve''s data'");
    expect(quoteSheetTitle("a'b'c")).toBe("'a''b''c'");
  });

  it('special chars (parens, hyphens, etc.) → wrapped', () => {
    expect(quoteSheetTitle('Q1 (final)')).toBe("'Q1 (final)'");
    expect(quoteSheetTitle('cohort-2026')).toBe("'cohort-2026'");
    expect(quoteSheetTitle('users.archived')).toBe("'users.archived'");
  });
});

// ════════════════════════════════════════════════════════════════════
// inferNativeType
// ════════════════════════════════════════════════════════════════════

describe('inferNativeType', () => {
  it('all-numbers → :number', () => {
    expect(inferNativeType([1, 2, 3.14, -5, 0])).toEqual({
      nativeType: 'googlesheets:number', observedCount: 5,
    });
  });

  it('all-booleans → :boolean', () => {
    expect(inferNativeType([true, false, true])).toEqual({
      nativeType: 'googlesheets:boolean', observedCount: 3,
    });
  });

  it('all-strings → :string', () => {
    expect(inferNativeType(['alice', 'bob', 'charlie'])).toEqual({
      nativeType: 'googlesheets:string', observedCount: 3,
    });
  });

  it('all-ISO-dates → :date', () => {
    expect(inferNativeType(['2026-04-27', '2026-04-28', '2026-04-29'])).toEqual({
      nativeType: 'googlesheets:date', observedCount: 3,
    });
  });

  it('all-ISO-datetimes → :date', () => {
    expect(inferNativeType([
      '2026-04-27T10:30:00Z',
      '2026-04-28T11:45:00.123Z',
      '2026-04-29T08:00:00+02:00',
    ])).toEqual({ nativeType: 'googlesheets:date', observedCount: 3 });
  });

  it('locale-formatted dates do NOT match (fall to :string)', () => {
    expect(inferNativeType(['4/27/2026', '4/28/2026'])).toEqual({
      nativeType: 'googlesheets:string', observedCount: 2,
    });
    expect(inferNativeType(['27/04/2026', '28/04/2026'])).toEqual({
      nativeType: 'googlesheets:string', observedCount: 2,
    });
  });

  it('mixed types → :string (defensive default)', () => {
    expect(inferNativeType(['1', 1, true]).nativeType).toBe('googlesheets:string');
    expect(inferNativeType([1, 'two', 3]).nativeType).toBe('googlesheets:string');
    expect(inferNativeType([true, 'true', false]).nativeType).toBe('googlesheets:string');
  });

  it('null/undefined/empty-string filtered out before counting', () => {
    expect(inferNativeType([1, null, 2, undefined, 3, ''])).toEqual({
      nativeType: 'googlesheets:number', observedCount: 3,
    });
    expect(inferNativeType(['a', null, 'b'])).toEqual({
      nativeType: 'googlesheets:string', observedCount: 2,
    });
  });

  it('all null/empty → :string with observedCount=0', () => {
    expect(inferNativeType([null, undefined, '', null])).toEqual({
      nativeType: 'googlesheets:string', observedCount: 0,
    });
    expect(inferNativeType([])).toEqual({
      nativeType: 'googlesheets:string', observedCount: 0,
    });
  });

  it('single sample is enough', () => {
    expect(inferNativeType([42]).nativeType).toBe('googlesheets:number');
    expect(inferNativeType([true]).nativeType).toBe('googlesheets:boolean');
    expect(inferNativeType(['2026-01-01']).nativeType).toBe('googlesheets:date');
  });

  it('object/array values → :string class (defensive)', () => {
    expect(inferNativeType([{ x: 1 }, { y: 2 }]).nativeType).toBe('googlesheets:string');
    expect(inferNativeType([[1, 2], [3, 4]]).nativeType).toBe('googlesheets:string');
  });

  it('numbers + dates mixed → :string (no winner)', () => {
    expect(inferNativeType([1, '2026-01-01']).nativeType).toBe('googlesheets:string');
  });
});

// ════════════════════════════════════════════════════════════════════
// listSpreadsheets — Drive API pagination + parsing
// ════════════════════════════════════════════════════════════════════

describe('listSpreadsheets', () => {
  it('hits Drive /files with mimeType filter and orderBy', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('https://www.googleapis.com/drive/v3/files');
      expect(url).toContain('mimeType%3D%27application%2Fvnd.google-apps.spreadsheet%27');
      expect(url).toContain('trashed%3Dfalse');
      expect(url).toContain('orderBy=modifiedTime+desc');
      expect(url).toContain('fields=nextPageToken%2Cfiles%28id%2Cname%2CmodifiedTime%29');
      return makeRes({
        body: { files: [
          { id: 'sp-a', name: 'CRM Tracker',  modifiedTime: '2026-04-27T10:00:00Z' },
          { id: 'sp-b', name: 'Inventory',    modifiedTime: '2026-04-26T08:30:00Z' },
        ] },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listSpreadsheets(FAKE_CREDS);
    expect(out).toEqual([
      { id: 'sp-a', name: 'CRM Tracker', modifiedTime: '2026-04-27T10:00:00Z' },
      { id: 'sp-b', name: 'Inventory',   modifiedTime: '2026-04-26T08:30:00Z' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('paginates via nextPageToken', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          files: [{ id: 's1', name: 'A' }],
          nextPageToken: 'tok1',
        } });
      }
      if (calls === 2) {
        expect(url).toContain('pageToken=tok1');
        return makeRes({ body: {
          files: [{ id: 's2', name: 'B' }],
          nextPageToken: 'tok2',
        } });
      }
      expect(url).toContain('pageToken=tok2');
      return makeRes({ body: { files: [{ id: 's3', name: 'C' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listSpreadsheets(FAKE_CREDS);
    expect(out.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws human-readable error on API failure', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 403,
      body: { error: { message: 'Insufficient Permission' } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(listSpreadsheets(FAKE_CREDS)).rejects.toThrow(
      /Google API: Insufficient Permission/,
    );
  });

  it('sets Authorization Bearer header', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer ya29.fake');
      return makeRes({ body: { files: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listSpreadsheets(FAKE_CREDS);
  });

  it('clamps pageSize to [1, 1000]', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('pageSize=1000');
      return makeRes({ body: { files: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listSpreadsheets(FAKE_CREDS, { pageSize: 999999 });

    const fetchMock2 = vi.fn(async (url: string) => {
      expect(url).toContain('pageSize=1');
      return makeRes({ body: { files: [] } });
    });
    globalThis.fetch = fetchMock2 as unknown as typeof fetch;
    await listSpreadsheets(FAKE_CREDS, { pageSize: 0 });
  });
});

// ════════════════════════════════════════════════════════════════════
// listSheets — Sheets API single round-trip
// ════════════════════════════════════════════════════════════════════

describe('listSheets', () => {
  it('returns [] when spreadsheetId empty (no fetch)', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await listSheets(FAKE_CREDS, '')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hits /v4/spreadsheets/{id} with fields mask', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('https://sheets.googleapis.com/v4/spreadsheets/sp-a');
      expect(url).toContain('fields=sheets.properties');
      expect(url).toContain('sheetId');
      expect(url).toContain('title');
      expect(url).toContain('rowCount');
      return makeRes({ body: {
        sheets: [
          { properties: {
              sheetId: 0, title: 'Customers', sheetType: 'GRID',
              gridProperties: { rowCount: 1000, columnCount: 26 },
          } },
          { properties: {
              sheetId: 12345, title: 'Orders', sheetType: 'GRID',
              gridProperties: { rowCount: 5000, columnCount: 10 },
          } },
        ],
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listSheets(FAKE_CREDS, 'sp-a');
    expect(out).toEqual([
      { id: 0,     title: 'Customers', rowCount: 1000, columnCount: 26, type: 'GRID' },
      { id: 12345, title: 'Orders',    rowCount: 5000, columnCount: 10, type: 'GRID' },
    ]);
  });

  it('encodes spreadsheetId with special chars', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain(encodeURIComponent('sp/special-id'));
      return makeRes({ body: { sheets: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listSheets(FAKE_CREDS, 'sp/special-id');
  });

  it('normalizes sheetType: GRID/OBJECT/UNKNOWN', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      sheets: [
        { properties: { sheetId: 1, title: 'a', sheetType: 'GRID' } },
        { properties: { sheetId: 2, title: 'b', sheetType: 'OBJECT' } },
        { properties: { sheetId: 3, title: 'c', sheetType: 'WHO_KNOWS' } },
        { properties: { sheetId: 4, title: 'd' /* no sheetType */ } },
        { properties: { sheetId: 5, title: 'e', sheetType: 'grid' /* lowercase */ } },
      ],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listSheets(FAKE_CREDS, 'sp-1');
    expect(out.map((s) => s.type)).toEqual([
      'GRID', 'OBJECT', 'UNKNOWN', 'UNKNOWN', 'GRID',
    ]);
  });

  it('handles missing sheetId/title defensively', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      sheets: [
        { properties: { /* missing sheetId, title */ } },
        { properties: null },
      ],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listSheets(FAKE_CREDS, 'sp-1');
    expect(out[0]).toEqual({ id: 0, title: '', rowCount: undefined, columnCount: undefined, type: 'UNKNOWN' });
    expect(out[1]).toEqual({ id: 0, title: '', rowCount: undefined, columnCount: undefined, type: 'UNKNOWN' });
  });

  it('returns [] when sheets array missing', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {} }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await listSheets(FAKE_CREDS, 'sp-1')).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// getSheetSchema — happy path + edge cases
// ════════════════════════════════════════════════════════════════════

describe('getSheetSchema', () => {
  it('throws when spreadsheetId or sheetTitle missing', async () => {
    await expect(getSheetSchema(FAKE_CREDS, '',     'Sheet1')).rejects.toThrow(/required/);
    await expect(getSheetSchema(FAKE_CREDS, 'sp-1', '')).rejects.toThrow(/required/);
  });

  it('throws when sheet not found in spreadsheet', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      sheets: [{ properties: { sheetId: 0, title: 'OtherSheet', sheetType: 'GRID' } }],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(getSheetSchema(FAKE_CREDS, 'sp-1', 'MissingSheet'))
      .rejects.toThrow(/sheet 'MissingSheet' not found/);
  });

  it('happy path: 4 columns inferred from sample rows', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        // listSheets
        expect(url).toContain('/spreadsheets/sp-a');
        return makeRes({ body: {
          sheets: [{ properties: {
            sheetId: 7, title: 'Customers', sheetType: 'GRID',
            gridProperties: { rowCount: 100, columnCount: 4 },
          } }],
        } });
      }
      // values fetch
      expect(url).toContain('/values/');
      expect(url).toContain('valueRenderOption=UNFORMATTED_VALUE');
      expect(url).toContain('dateTimeRenderOption=FORMATTED_STRING');
      return makeRes({ body: {
        values: [
          ['name', 'age', 'active', 'created_at'],
          ['alice', 30,    true,  '2026-04-27'],
          ['bob',   25,    false, '2026-04-28'],
          ['carol', 42,    true,  '2026-04-29'],
        ],
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp-a', 'Customers');
    expect(schema.spreadsheet).toEqual({ id: 'sp-a', name: undefined });
    expect(schema.sheet).toEqual({
      id: 7, title: 'Customers', rowCount: 100, columnCount: 4,
    });
    expect(schema.headerRow).toBe(1);
    expect(schema.fields).toEqual([
      { name: 'name',       position: 0, nativeType: 'googlesheets:string',  observedCount: 3 },
      { name: 'age',        position: 1, nativeType: 'googlesheets:number',  observedCount: 3 },
      { name: 'active',     position: 2, nativeType: 'googlesheets:boolean', observedCount: 3 },
      { name: 'created_at', position: 3, nativeType: 'googlesheets:date',    observedCount: 3 },
    ]);
  });

  it('respects headerRow override and uses it in range', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Data', sheetType: 'GRID' } }],
        } });
      }
      // headerRow=3, sampleRows=10 → range "Data!3:13"
      expect(url).toContain(encodeURIComponent('Data!3:13'));
      return makeRes({ body: { values: [['col_a'], [1], [2]] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'Data', {
      headerRow: 3, sampleRows: 10,
    });
    expect(schema.headerRow).toBe(3);
    expect(schema.fields[0].name).toBe('col_a');
  });

  it('clamps sampleRows to [1, 200]', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Data', sheetType: 'GRID' } }],
        } });
      }
      // sampleRows=99999 → clamped to 200 → range "Data!1:201"
      expect(url).toContain(encodeURIComponent('Data!1:201'));
      return makeRes({ body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getSheetSchema(FAKE_CREDS, 'sp', 'Data', { sampleRows: 99999 });

    let calls2 = 0;
    const fetchMock2 = vi.fn(async (url: string) => {
      calls2++;
      if (calls2 === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Data', sheetType: 'GRID' } }],
        } });
      }
      // sampleRows=0 → clamped to 1 → range "Data!1:2"
      expect(url).toContain(encodeURIComponent('Data!1:2'));
      return makeRes({ body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock2 as unknown as typeof fetch;
    await getSheetSchema(FAKE_CREDS, 'sp', 'Data', { sampleRows: 0 });
  });

  it('escapes sheet title with spaces using A1 quotes', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: "My Data", sheetType: 'GRID' } }],
        } });
      }
      // Title with space → wrapped as 'My Data' → URL-encoded
      expect(url).toContain(encodeURIComponent("'My Data'!1:21"));
      return makeRes({ body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getSheetSchema(FAKE_CREDS, 'sp', 'My Data');
  });

  it('escapes embedded single quote in sheet title', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: "Steve's", sheetType: 'GRID' } }],
        } });
      }
      // 'Steve''s' → URL-encoded
      expect(url).toContain(encodeURIComponent("'Steve''s'!1:21"));
      return makeRes({ body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getSheetSchema(FAKE_CREDS, 'sp', "Steve's");
  });

  it('empty values array → fields: []', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Empty', sheetType: 'GRID' } }],
        } });
      }
      return makeRes({ body: { values: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'Empty');
    expect(schema.fields).toEqual([]);
  });

  it('header row only (no data rows) → fields with observedCount=0', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'NewSheet', sheetType: 'GRID' } }],
        } });
      }
      return makeRes({ body: { values: [['name', 'age']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'NewSheet');
    expect(schema.fields).toEqual([
      { name: 'name', position: 0, nativeType: 'googlesheets:string', observedCount: 0 },
      { name: 'age',  position: 1, nativeType: 'googlesheets:string', observedCount: 0 },
    ]);
  });

  it('sparse columns (some rows shorter) → uses position-indexed access', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Sparse', sheetType: 'GRID' } }],
        } });
      }
      return makeRes({ body: { values: [
        ['a', 'b', 'c'],
        [1, 2, 3],
        [4, 5],         // missing column c
        [7],            // missing b and c
      ] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'Sparse');
    expect(schema.fields[0]).toMatchObject({ name: 'a', observedCount: 3 });
    expect(schema.fields[1]).toMatchObject({ name: 'b', observedCount: 2 });
    expect(schema.fields[2]).toMatchObject({ name: 'c', observedCount: 1 });
    // All number columns should infer :number
    expect(schema.fields.map((f) => f.nativeType)).toEqual([
      'googlesheets:number', 'googlesheets:number', 'googlesheets:number',
    ]);
  });

  it('mixed type column → :string default', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Mix', sheetType: 'GRID' } }],
        } });
      }
      return makeRes({ body: { values: [
        ['col'],
        [1],
        ['two'],
        [true],
      ] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'Mix');
    expect(schema.fields[0].nativeType).toBe('googlesheets:string');
  });

  it('header text trimmed', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'T', sheetType: 'GRID' } }],
        } });
      }
      return makeRes({ body: { values: [['  spaced  ', '\tname\t']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'T');
    expect(schema.fields.map((f) => f.name)).toEqual(['spaced', 'name']);
  });

  it('surfaces spreadsheetName when passed in opts', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          sheets: [{ properties: { sheetId: 0, title: 'Sheet1', sheetType: 'GRID' } }],
        } });
      }
      return makeRes({ body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const schema = await getSheetSchema(FAKE_CREDS, 'sp', 'Sheet1', {
      spreadsheetName: 'My Tracker',
    });
    expect(schema.spreadsheet).toEqual({ id: 'sp', name: 'My Tracker' });
  });
});
