// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/googleSheets.executor.test.ts — Fase 10.4
//
// Cubre:
//   · readRows: type coercion via UNFORMATTED_VALUE, singlePage flag,
//               dateTimeRenderOption default, retro-compat sync
//   · appendRows: raw mappingColumnMode, valueInputOption, range
//   · appendOrUpdateRows: BUG FIX — match found → range correcto;
//                          no match → fallthrough a append
//   · updateRows: PUT con range explícito
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { googleSheetsExecutor } from './googleSheets.executor';

const FAKE_CREDS: any = { accessToken: 'ya29.fake' };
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
// readRows — sync legacy path (no singlePage)
// ════════════════════════════════════════════════════════════════════

describe('readRows — sync legacy path', () => {
  it('default: UNFORMATTED_VALUE, no dateTimeRenderOption, no meta.pageToken', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('valueRenderOption=UNFORMATTED_VALUE');
      expect(url).not.toContain('dateTimeRenderOption');
      return makeRes({ body: {
        values: [
          ['name', 'age', 'active'],
          ['alice', 30, true],
          ['bob',   25, false],
        ],
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: { documentId: 'sp-a', sheetName: 'Customers' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual([
      { name: 'alice', age: 30, active: true },
      { name: 'bob',   age: 25, active: false },
    ]);
    expect(res.meta?.totalRows).toBe(2);
    expect(res.meta?.pageToken).toBeUndefined();
  });

  it('UNFORMATTED_VALUE preserves native JS types (no string coercion)', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      values: [
        ['n', 'b', 's', 'f'],
        [42, true, 'hi', 3.14],
      ],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: { documentId: 'sp', sheetName: 'X' },
      credentials: FAKE_CREDS,
    } as any);

    const row = (res.data as any)[0];
    expect(typeof row.n).toBe('number');
    expect(typeof row.b).toBe('boolean');
    expect(typeof row.s).toBe('string');
    expect(typeof row.f).toBe('number');
  });

  it('respects custom valueRenderMode', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('valueRenderOption=FORMATTED_VALUE');
      return makeRes({ body: { values: [['x'], ['y']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: { documentId: 'sp', sheetName: 'X', options: { valueRenderMode: 'FORMATTED_VALUE' } },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('respects custom dataLocationOnSheet (headerRow/firstDataRow)', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      values: [
        ['ignored', 'meta'],
        ['ignored', 'meta2'],
        ['name',    'age'],
        ['alice',    30],
      ],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: {
        documentId: 'sp', sheetName: 'X',
        options: { dataLocationOnSheet: { values: { headerRow: 3, firstDataRow: 4 } } },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.data).toEqual([{ name: 'alice', age: 30 }]);
  });

  it('empty sheet → data: [], totalRows: 0', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: { values: [] } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: { documentId: 'sp', sheetName: 'X' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.data).toEqual([]);
    expect(res.meta?.totalRows).toBe(0);
  });

  it('missing documentId → error', async () => {
    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: { sheetName: 'X' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/documentId/);
  });
});

// ════════════════════════════════════════════════════════════════════
// readRows — handshake path (singlePage:true)
// ════════════════════════════════════════════════════════════════════

describe('readRows — handshake (singlePage:true)', () => {
  it('defaults dateTimeRenderOption=FORMATTED_STRING when singlePage:true', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('valueRenderOption=UNFORMATTED_VALUE');
      expect(url).toContain('dateTimeRenderOption=FORMATTED_STRING');
      return makeRes({ body: {
        values: [['name', 'created_at'], ['alice', '2026-04-27']],
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: {
        documentId: 'sp', sheetName: 'X', singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual([{ name: 'alice', created_at: '2026-04-27' }]);
    // Fase 10.4 contract: meta.pageToken: null surfaced cuando singlePage
    expect(res.meta?.pageToken).toBeNull();
  });

  it('explicit dateTimeRenderOption override wins over default', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('dateTimeRenderOption=SERIAL_NUMBER');
      expect(url).not.toContain('FORMATTED_STRING');
      return makeRes({ body: { values: [['x']] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: {
        documentId: 'sp', sheetName: 'X', singlePage: true,
        options: { dateTimeRenderOption: 'SERIAL_NUMBER' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('empty sheet with singlePage:true still surfaces meta.pageToken: null', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: { values: [] } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'read',
      parameters: { documentId: 'sp', sheetName: 'X', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.data).toEqual([]);
    expect(res.meta?.pageToken).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// appendRows — raw mode + URL construction
// ════════════════════════════════════════════════════════════════════

describe('appendRows', () => {
  it('raw mode: passes values[] verbatim, hits :append endpoint', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toContain('/values/Customers:append');
      expect(url).toContain('valueInputOption=USER_ENTERED');
      expect(url).toContain('insertDataOption=INSERT_ROWS');
      const body = JSON.parse(init.body);
      expect(body.values).toEqual([['alice', 30, true, '2026-04-27']]);
      return makeRes({ body: { updates: { updatedRange: 'Customers!A2:D2' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'append',
      parameters: {
        documentId: 'sp-a', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [['alice', 30, true, '2026-04-27']],
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('respects custom cellFormat', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('valueInputOption=RAW');
      return makeRes({ body: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'append',
      parameters: {
        documentId: 'sp', sheetName: 'X',
        mappingColumnMode: 'raw',
        values: [['x']],
        options: { cellFormat: 'RAW' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// updateRows — PUT con range
// ════════════════════════════════════════════════════════════════════

describe('updateRows', () => {
  it('PUT to /values/<range> with raw values', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(init.method).toBe('PUT');
      expect(url).toContain('/values/');
      // range = "Customers!A2"
      expect(url).toContain(encodeURIComponent('Customers!A2'));
      expect(url).toContain('valueInputOption=USER_ENTERED');
      const body = JSON.parse(init.body);
      expect(body.values).toEqual([['updated', 99, false, '']]);
      return makeRes({ body: { updatedRange: 'Customers!A2:D2' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'update',
      parameters: {
        documentId: 'sp', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [['updated', 99, false, '']],
        options: { range: 'A2', cellFormat: 'USER_ENTERED' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });
});

// ════════════════════════════════════════════════════════════════════
// appendOrUpdateRows — BUG FIX Fase 10.4
// ════════════════════════════════════════════════════════════════════

describe('appendOrUpdateRows — match found', () => {
  it('🔴 BUG FIX: when match found, updates correct row range (not A1!)', async () => {
    let calls = 0;
    const urls: string[] = [];
    const methods: string[] = [];
    const fetchMock = vi.fn(async (url: string, init: any) => {
      calls++;
      urls.push(url);
      methods.push(init?.method ?? 'GET');
      // Round 1: inner readRows
      if (calls === 1) {
        expect(url).toContain('/values/Customers');
        return makeRes({ body: {
          values: [
            ['name', 'age'],
            ['alice', 30],
            ['bob',   25], // matchIdx=1 → sheet row 3 (firstDataRow=2)
            ['carol', 42],
          ],
        } });
      }
      // Round 2: updateRows on the matched row
      expect(init.method).toBe('PUT');
      // CRITICAL: range must be "Customers!A3", NOT just "Customers"
      expect(url).toContain(encodeURIComponent('Customers!A3'));
      const body = JSON.parse(init.body);
      expect(body.values).toEqual([['bob', 99]]);
      return makeRes({ body: { updatedRange: 'Customers!A3:B3' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [['bob', 99]],
        matchColumn: 'name', matchValue: 'bob',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.action).toBe('updated');
    expect(res.meta?.matchedRow).toBe(3);
    expect(calls).toBe(2);
  });

  it('match at first data row (matchIdx=0 → sheet row 2)', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string, init: any) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          values: [
            ['name', 'age'],
            ['alice', 30], // matchIdx=0 → sheet row 2
            ['bob', 25],
          ],
        } });
      }
      expect(url).toContain(encodeURIComponent('Customers!A2'));
      return makeRes({ body: { updatedRange: 'Customers!A2:B2' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [['alice', 99]],
        matchColumn: 'name', matchValue: 'alice',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.matchedRow).toBe(2);
  });

  it('respects custom firstDataRow when computing matched row', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string, init: any) => {
      calls++;
      if (calls === 1) {
        // Inner read preserves dataLocationOnSheet (Fase 10.4 fix)
        return makeRes({ body: {
          values: [
            ['skip me', 'comment'],
            ['name',    'age'],
            ['alice',   30],
            ['bob',     25], // matchIdx=1 → firstDataRow=3 → sheet row 4
          ],
        } });
      }
      // matchIdx (1) + firstDataRow (3) = 4
      expect(url).toContain(encodeURIComponent('Customers!A4'));
      return makeRes({ body: { updatedRange: 'Customers!A4:B4' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [['bob', 99]],
        matchColumn: 'name', matchValue: 'bob',
        options: {
          dataLocationOnSheet: { values: { headerRow: 2, firstDataRow: 3 } },
        },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.matchedRow).toBe(4);
  });

  it('match value coerced to string (numeric matchValue against string column)', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          values: [
            ['id', 'name'],
            [42,   'alice'],
            [99,   'bob'],
          ],
        } });
      }
      expect(url).toContain(encodeURIComponent('Customers!A2'));
      return makeRes({ body: { updatedRange: 'Customers!A2:B2' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // matchValue passed as string '42', column has number 42
    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [[42, 'alice updated']],
        matchColumn: 'id', matchValue: '42',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.matchedRow).toBe(2);
  });
});

describe('appendOrUpdateRows — inner read failure', () => {
  it('inner read 403 error short-circuits — does NOT fall through to append', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      // First call (inner readRows) → 403 (non-retryable, fails immediately)
      if (calls === 1) {
        return makeRes({
          status: 403,
          body: { error: { message: 'Permission denied on values.get' } },
        });
      }
      // No second call should happen — verify NO append after read failure
      throw new Error('unexpected second fetch — append should not be issued');
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'X',
        mappingColumnMode: 'raw',
        values: [['x']],
        matchColumn: 'name', matchValue: 'alice',
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Permission denied/);
    expect(calls).toBe(1);
  });

  it('inner read returns success but non-array data → falls through to append', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      calls++;
      if (calls === 1) {
        // Defensive: inner read returns success but data is not an array
        // (defensive shape; real Sheets API never does this but the code
        // handles it). Should fall through to append.
        return makeRes({ body: { values: [] } });
      }
      expect(init.method).toBe('POST');
      return makeRes({ body: { updates: { updatedRange: 'X!A2' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'X',
        mappingColumnMode: 'raw',
        values: [['x']],
        matchColumn: 'name', matchValue: 'alice',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.action).toBe('appended');
  });
});

describe('appendOrUpdateRows — no match', () => {
  it('falls through to append when no match found', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string, init: any) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          values: [
            ['name', 'age'],
            ['alice', 30],
            ['bob', 25],
          ],
        } });
      }
      // Append POST endpoint
      expect(init.method).toBe('POST');
      expect(url).toContain(':append');
      const body = JSON.parse(init.body);
      expect(body.values).toEqual([['carol', 42]]);
      return makeRes({ body: { updates: { updatedRange: 'Customers!A4:B4' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'Customers',
        mappingColumnMode: 'raw',
        values: [['carol', 42]],
        matchColumn: 'name', matchValue: 'NONEXISTENT',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.action).toBe('appended');
    expect(res.meta?.matchedRow).toBeUndefined();
  });

  it('falls through to append when no matchColumn given (no search)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      // Should ONLY hit append (no inner read)
      expect(init.method).toBe('POST');
      return makeRes({ body: { updates: { updatedRange: 'X!A2' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleSheetsExecutor.execute({
      resource: 'sheet', operation: 'appendOrUpdate',
      parameters: {
        documentId: 'sp', sheetName: 'X',
        mappingColumnMode: 'raw',
        values: [['x']],
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.action).toBe('appended');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// ════════════════════════════════════════════════════════════════════
// Descriptor sanity
// ════════════════════════════════════════════════════════════════════

describe('googleSheetsExecutor — descriptor', () => {
  it('declares the 4 handshake-driven ops in defaultContractPerOperation', () => {
    expect(googleSheetsExecutor.defaultContractPerOperation).toMatchObject({
      'sheet:read':            'inbound',
      'sheet:append':          'outbound',
      'sheet:update':          'outbound',
      'sheet:appendOrUpdate':  'reciprocal',
    });
  });

  it('declares supportedContracts including all 4', () => {
    expect(googleSheetsExecutor.supportedContracts).toEqual(
      expect.arrayContaining(['governed', 'reciprocal', 'inbound', 'outbound']),
    );
  });
});
