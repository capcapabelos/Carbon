// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/googleBigQuery.executor.test.ts — Fase 9.4
//
// Cubre las 3 rutas + parsing + cursor roundtrip.
//   · Sync legacy (singlePage=false, async=false): retro-compat 100%
//   · Async + singlePage: composite cursor surfaced en meta.pageToken
//   · Continuation path (options.pageToken set): GET /queries/{jobId}
//   · castValue: BIGNUMERIC string passthrough, INT64 precision fallback,
//                TIMESTAMP ISO, DATE/TIME passthrough
//   · parseRowsWithSchema: REPEATED scalars, STRUCT nesting, REPEATED STRUCT
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  castValue,
  googleBigQueryExecutor,
  parseRowsWithSchema,
} from './googleBigQuery.executor';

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
// castValue — type coercion exhaustivo
// ════════════════════════════════════════════════════════════════════

describe('castValue', () => {
  it('null/undefined return null', () => {
    expect(castValue(null,      'STRING')).toBeNull();
    expect(castValue(undefined, 'INT64')).toBeNull();
  });

  it('STRING/BYTES/default passthrough', () => {
    expect(castValue('hello',    'STRING')).toBe('hello');
    expect(castValue('aGVsbG8=', 'BYTES')).toBe('aGVsbG8=');
    expect(castValue('whatever', 'UNKNOWN_TYPE')).toBe('whatever');
  });

  it('INT64 → number when safe', () => {
    expect(castValue('42',  'INT64')).toBe(42);
    expect(castValue('42',  'INTEGER')).toBe(42);
    expect(castValue('-7',  'INT64')).toBe(-7);
    expect(castValue('0',   'INT64')).toBe(0);
  });

  it('INT64 → string fallback when exceeds MAX_SAFE_INTEGER', () => {
    expect(castValue('9007199254740993', 'INT64')).toBe('9007199254740993');
    expect(castValue('99999999999999999999', 'INT64')).toBe('99999999999999999999');
  });

  it('FLOAT64 → number (parseFloat)', () => {
    expect(castValue('3.14',  'FLOAT64')).toBe(3.14);
    expect(castValue('-0.5',  'FLOAT')).toBe(-0.5);
    expect(castValue('1e10',  'FLOAT64')).toBe(1e10);
  });

  it('NUMERIC → string passthrough (preserves precision)', () => {
    expect(castValue('123.456789', 'NUMERIC')).toBe('123.456789');
    expect(castValue('0',          'NUMERIC')).toBe('0');
  });

  it('BIGNUMERIC → string passthrough (76-digit precision intact)', () => {
    const huge = '99999999999999999999999999999999999999.999999999';
    expect(castValue(huge, 'BIGNUMERIC')).toBe(huge);
  });

  it('BOOL/BOOLEAN normalize', () => {
    expect(castValue('true',  'BOOL')).toBe(true);
    expect(castValue('false', 'BOOLEAN')).toBe(false);
    expect(castValue(true,    'BOOL')).toBe(true);
  });

  it('TIMESTAMP → ISO 8601 (epoch float seconds → Date.toISOString)', () => {
    // 1730000000s = 2024-10-27T03:33:20Z UTC
    expect(castValue('1730000000', 'TIMESTAMP')).toBe('2024-10-27T03:33:20.000Z');
    // Sub-second: +500ms
    expect(castValue('1730000000.5', 'TIMESTAMP')).toBe('2024-10-27T03:33:20.500Z');
  });

  it('TIMESTAMP defensive: non-numeric → raw passthrough', () => {
    expect(castValue('not-a-number', 'TIMESTAMP')).toBe('not-a-number');
  });

  it('DATE / DATETIME / TIME passthrough (BQ already canonical)', () => {
    expect(castValue('2026-04-27',                 'DATE')).toBe('2026-04-27');
    expect(castValue('2026-04-27T10:30:00.123456', 'DATETIME')).toBe('2026-04-27T10:30:00.123456');
    expect(castValue('10:30:00.5',                 'TIME')).toBe('10:30:00.5');
  });

  it('GEOGRAPHY passthrough (raw WKT)', () => {
    expect(castValue('POINT(1.5 2.5)', 'GEOGRAPHY')).toBe('POINT(1.5 2.5)');
  });

  it('JSON passthrough (BQ devuelve string JSON-encoded)', () => {
    expect(castValue('{"k":"v"}', 'JSON')).toBe('{"k":"v"}');
  });
});

// ════════════════════════════════════════════════════════════════════
// parseRowsWithSchema — REPEATED + STRUCT
// ════════════════════════════════════════════════════════════════════

describe('parseRowsWithSchema', () => {
  it('parses flat schema into plain objects', () => {
    const out = parseRowsWithSchema(
      [
        { f: [{ v: '1' }, { v: 'alice' }, { v: '42' }] },
        { f: [{ v: '2' }, { v: 'bob'   }, { v: '17' }] },
      ],
      [
        { name: 'id',   type: 'INT64',  mode: 'REQUIRED' },
        { name: 'name', type: 'STRING', mode: 'NULLABLE' },
        { name: 'age',  type: 'INT64',  mode: 'NULLABLE' },
      ],
    );
    expect(out).toEqual([
      { id: 1, name: 'alice', age: 42 },
      { id: 2, name: 'bob',   age: 17 },
    ]);
  });

  it('REPEATED scalar → array of casted values', () => {
    const out = parseRowsWithSchema(
      [{ f: [{ v: [{ v: 'red' }, { v: 'blue' }, { v: 'green' }] }] }],
      [{ name: 'colors', type: 'STRING', mode: 'REPEATED' }],
    );
    expect(out).toEqual([{ colors: ['red', 'blue', 'green'] }]);
  });

  it('REPEATED INT64 → array of numbers', () => {
    const out = parseRowsWithSchema(
      [{ f: [{ v: [{ v: '10' }, { v: '20' }, { v: '30' }] }] }],
      [{ name: 'scores', type: 'INT64', mode: 'REPEATED' }],
    );
    expect(out).toEqual([{ scores: [10, 20, 30] }]);
  });

  it('REPEATED defensive: non-array val → null', () => {
    const out = parseRowsWithSchema(
      [{ f: [{ v: 'not-an-array' }] }],
      [{ name: 'colors', type: 'STRING', mode: 'REPEATED' }],
    );
    expect(out).toEqual([{ colors: null }]);
  });

  it('STRUCT/RECORD nesting parses recursively', () => {
    const out = parseRowsWithSchema(
      [{ f: [{
        v: {
          f: [
            { v: 'Main St' },
            { v: '94103' },
            { v: { f: [{ v: '37.7' }, { v: '-122.4' }] } },
          ],
        },
      }] }],
      [{
        name: 'address', type: 'RECORD', mode: 'NULLABLE',
        fields: [
          { name: 'street', type: 'STRING',  mode: 'REQUIRED' },
          { name: 'zip',    type: 'STRING',  mode: 'NULLABLE' },
          {
            name: 'geo', type: 'STRUCT', mode: 'NULLABLE',
            fields: [
              { name: 'lat', type: 'FLOAT64', mode: 'REQUIRED' },
              { name: 'lng', type: 'FLOAT64', mode: 'REQUIRED' },
            ],
          },
        ],
      }],
    );
    expect(out).toEqual([{
      address: {
        street: 'Main St',
        zip:    '94103',
        geo:    { lat: 37.7, lng: -122.4 },
      },
    }]);
  });

  it('REPEATED STRUCT → array of nested objects', () => {
    const out = parseRowsWithSchema(
      [{ f: [{
        v: [
          { v: { f: [{ v: 'sku-A' }, { v: '12.50' }] } },
          { v: { f: [{ v: 'sku-B' }, { v: '99.00' }] } },
        ],
      }] }],
      [{
        name: 'line_items', type: 'RECORD', mode: 'REPEATED',
        fields: [
          { name: 'sku',   type: 'STRING',  mode: 'REQUIRED' },
          { name: 'price', type: 'NUMERIC', mode: 'REQUIRED' },
        ],
      }],
    );
    expect(out).toEqual([{
      line_items: [
        { sku: 'sku-A', price: '12.50' },
        { sku: 'sku-B', price: '99.00' },
      ],
    }]);
  });

  it('null inside REPEATED preserves null', () => {
    const out = parseRowsWithSchema(
      [{ f: [{ v: [{ v: 'a' }, { v: null }, { v: 'c' }] }] }],
      [{ name: 'items', type: 'STRING', mode: 'REPEATED' }],
    );
    expect(out).toEqual([{ items: ['a', null, 'c'] }]);
  });

  it('non-array rawRows → []', () => {
    expect(parseRowsWithSchema(null as any, [])).toEqual([]);
    expect(parseRowsWithSchema(undefined as any, [])).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// queryRecords — sync legacy path (retro-compat)
// ════════════════════════════════════════════════════════════════════

describe('queryRecords — sync legacy path', () => {
  it('default (no singlePage, no async): single fetch, no meta.pageToken', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://bigquery.googleapis.com/bigquery/v2/projects/proj-a/queries');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body);
      expect(body.query).toBe('SELECT 1');
      expect(body.timeoutMs).toBeUndefined(); // sync default no se setea
      return makeRes({ body: {
        jobComplete: true,
        schema: { fields: [{ name: 'x', type: 'INT64', mode: 'REQUIRED' }] },
        rows:   [{ f: [{ v: '42' }] }],
        totalRows: '1',
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'proj-a', sqlQuery: 'SELECT 1' },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual([{ x: 42 }]);
    expect(res.meta?.pageToken).toBeUndefined(); // legacy: no surface
    expect(res.meta?.totalRows).toBe('1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returnAll legacy: paginates internally up to 100 pages', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          jobComplete: true,
          jobReference: { jobId: 'job-1', location: 'US' },
          schema: { fields: [{ name: 'id', type: 'INT64', mode: 'REQUIRED' }] },
          rows:   [{ f: [{ v: '1' }] }],
          pageToken: 'tok-1',
        } });
      }
      if (calls === 2) {
        return makeRes({ body: {
          rows: [{ f: [{ v: '2' }] }],
          pageToken: 'tok-2',
        } });
      }
      return makeRes({ body: { rows: [{ f: [{ v: '3' }] }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'proj-a', sqlQuery: 'SELECT 1', returnAll: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    // schema from first page is reused for subsequent (legacy behavior).
    expect((res.data as any[]).map((r: any) => r.id)).toEqual([1, 2, 3]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('limit: slices rows down', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      jobComplete: true,
      schema: { fields: [{ name: 'x', type: 'INT64' }] },
      rows: [
        { f: [{ v: '1' }] }, { f: [{ v: '2' }] },
        { f: [{ v: '3' }] }, { f: [{ v: '4' }] },
        { f: [{ v: '5' }] },
      ],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', sqlQuery: 'SELECT x', limit: 3 },
      credentials: FAKE_CREDS,
    } as any);

    expect((res.data as any[]).length).toBe(3);
  });

  it('dryRun returns stats only', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      expect(JSON.parse(init.body).dryRun).toBe(true);
      return makeRes({ body: {
        totalBytesProcessed: '12345', cacheHit: false,
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', sqlQuery: 'SELECT 1', options: { dryRun: true } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.dryRun).toBe(true);
    expect((res.data as any).totalBytesProcessed).toBe('12345');
  });

  it('missing projectId → error', async () => {
    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { sqlQuery: 'SELECT 1' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/projectId/);
  });

  it('missing sqlQuery (no continuation) → error', async () => {
    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/sqlQuery/);
  });
});

// ════════════════════════════════════════════════════════════════════
// queryRecords — async + singlePage path (handshake-driven)
// ════════════════════════════════════════════════════════════════════

describe('queryRecords — async + singlePage', () => {
  it('immediate completion: returns first page + composite cursor', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://bigquery.googleapis.com/bigquery/v2/projects/proj-a/queries');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body);
      expect(body.timeoutMs).toBe(30000); // async default
      return makeRes({ body: {
        jobComplete: true,
        jobReference: { jobId: 'job-xyz', location: 'EU' },
        schema: { fields: [{ name: 'id', type: 'INT64' }] },
        rows: [{ f: [{ v: '1' }] }, { f: [{ v: '2' }] }],
        pageToken: 'tok-page-2',
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: {
        projectId: 'proj-a', sqlQuery: 'SELECT id', singlePage: true,
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual([{ id: 1 }, { id: 2 }]);
    expect(res.meta?.pageToken).toBeTruthy();
    // Composite encoding: { j, l, p }
    const cursor = JSON.parse(res.meta!.pageToken);
    expect(cursor).toEqual({ j: 'job-xyz', l: 'EU', p: 'tok-page-2' });
    expect(res.meta?.jobId).toBe('job-xyz');
    expect(res.meta?.location).toBe('EU');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('last page: surfaces meta.pageToken=null', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      jobComplete: true,
      jobReference: { jobId: 'job-z', location: 'US' },
      schema: { fields: [{ name: 'x', type: 'INT64' }] },
      rows: [{ f: [{ v: '99' }] }],
      // No pageToken → last page
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', sqlQuery: 'SELECT x', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.pageToken).toBeNull();
  });

  it('jobComplete=false → polls getQueryResults until done', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        // POST /queries returns jobReference but jobComplete=false
        expect(url).toContain('/queries');
        return makeRes({ body: {
          jobComplete: false,
          jobReference: { jobId: 'job-slow', location: 'US' },
        } });
      }
      if (calls === 2) {
        expect(url).toContain('/projects/p/queries/job-slow');
        expect(url).toContain('timeoutMs=10000');
        expect(url).toContain('location=US');
        return makeRes({ body: { jobComplete: false, jobReference: { jobId: 'job-slow', location: 'US' } } });
      }
      // Eventually completes
      return makeRes({ body: {
        jobComplete: true,
        schema: { fields: [{ name: 'x', type: 'STRING' }] },
        rows: [{ f: [{ v: 'done' }] }],
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', sqlQuery: 'SELECT 1', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual([{ x: 'done' }]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('explicit options.async=true acts like singlePage trigger', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      // Async path uses default timeoutMs=30000
      expect(JSON.parse(init.body).timeoutMs).toBe(30000);
      return makeRes({ body: {
        jobComplete: true,
        jobReference: { jobId: 'j', location: 'US' },
        schema: { fields: [{ name: 'x', type: 'STRING' }] },
        rows: [{ f: [{ v: 'a' }] }],
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', sqlQuery: 'SELECT 1', async: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    // Without singlePage, async path paginates internally (no cursor surfaced).
    expect(res.meta?.pageToken).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// queryRecords — continuation path (options.pageToken set)
// ════════════════════════════════════════════════════════════════════

describe('queryRecords — continuation path', () => {
  it('decodes composite cursor and fetches next page', async () => {
    const cursor = JSON.stringify({ j: 'job-1', l: 'EU', p: 'tok-2' });
    const fetchMock = vi.fn(async (url: string, init: any) => {
      // Continuation does NOT POST — only GET /queries/{jobId}
      expect(init?.method ?? 'GET').toBe('GET');
      expect(url).toContain('/projects/proj-a/queries/job-1');
      expect(url).toContain('pageToken=tok-2');
      expect(url).toContain('location=EU');
      return makeRes({ body: {
        schema: { fields: [{ name: 'id', type: 'INT64' }] },
        rows: [{ f: [{ v: '3' }] }, { f: [{ v: '4' }] }],
        pageToken: 'tok-3', // more pages exist
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: {
        projectId: 'proj-a',
        // Note: no sqlQuery — continuation skips the body validation.
        options: { pageToken: cursor },
      },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.data).toEqual([{ id: 3 }, { id: 4 }]);
    const next = JSON.parse(res.meta!.pageToken);
    expect(next).toEqual({ j: 'job-1', l: 'EU', p: 'tok-3' });
    expect(res.meta?.jobId).toBe('job-1');
    expect(res.meta?.location).toBe('EU');
  });

  it('last page in continuation: meta.pageToken=null', async () => {
    const cursor = JSON.stringify({ j: 'job-1', p: 'tok-final' });
    const fetchMock = vi.fn(async () => makeRes({ body: {
      schema: { fields: [{ name: 'x', type: 'STRING' }] },
      rows: [{ f: [{ v: 'last' }] }],
      // No pageToken → end
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', options: { pageToken: cursor } },
      credentials: FAKE_CREDS,
    } as any);

    expect(res.success).toBe(true);
    expect(res.meta?.pageToken).toBeNull();
  });

  it('invalid cursor → error', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', options: { pageToken: 'not-json' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/invalid pageToken/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('cursor missing jobId → error', async () => {
    const cursor = JSON.stringify({ p: 'tok' }); // missing j
    const res = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', options: { pageToken: cursor } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
  });

  it('roundtrip: cursor from singlePage is consumable in continuation', async () => {
    // Round 1: singlePage initial
    const fetch1 = vi.fn(async () => makeRes({ body: {
      jobComplete: true,
      jobReference: { jobId: 'j-rt', location: 'US' },
      schema: { fields: [{ name: 'id', type: 'INT64' }] },
      rows: [{ f: [{ v: '1' }] }],
      pageToken: 'tok-2',
    } }));
    globalThis.fetch = fetch1 as unknown as typeof fetch;

    const r1 = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', sqlQuery: 'SELECT 1', singlePage: true },
      credentials: FAKE_CREDS,
    } as any);

    expect(r1.meta?.pageToken).toBeTruthy();

    // Round 2: continuation with cursor from r1
    const fetch2 = vi.fn(async (url: string) => {
      expect(url).toContain('/projects/p/queries/j-rt');
      expect(url).toContain('pageToken=tok-2');
      expect(url).toContain('location=US');
      return makeRes({ body: {
        schema: { fields: [{ name: 'id', type: 'INT64' }] },
        rows: [{ f: [{ v: '2' }] }],
      } });
    });
    globalThis.fetch = fetch2 as unknown as typeof fetch;

    const r2 = await googleBigQueryExecutor.execute({
      resource: 'record', operation: 'getAll',
      parameters: { projectId: 'p', options: { pageToken: r1.meta!.pageToken } },
      credentials: FAKE_CREDS,
    } as any);

    expect(r2.success).toBe(true);
    expect(r2.data).toEqual([{ id: 2 }]);
    expect(r2.meta?.pageToken).toBeNull();
  });
});

// ════════════════════════════════════════════════════════════════════
// supportedOperations + supportedContracts (sanity)
// ════════════════════════════════════════════════════════════════════

describe('googleBigQueryExecutor — descriptor', () => {
  it('exposes record:create and record:getAll', () => {
    expect(googleBigQueryExecutor.supportedOperations).toEqual([
      'record:create', 'record:getAll',
    ]);
  });

  it('declares governed + inbound contracts', () => {
    expect(googleBigQueryExecutor.supportedContracts).toContain('governed');
    expect(googleBigQueryExecutor.supportedContracts).toContain('inbound');
  });

  it('defaultContractPerOperation: getAll → inbound, create → governed', () => {
    expect(googleBigQueryExecutor.defaultContractPerOperation).toMatchObject({
      'record:getAll':  'inbound',
      'record:create':  'governed',
    });
  });
});
