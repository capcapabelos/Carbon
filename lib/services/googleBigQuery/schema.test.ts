// ═══════════════════════════════════════════════════════════════════
// lib/services/googleBigQuery/schema.test.ts — Fase 9.1
//
// Cubre los 4 helpers + el static locations + la translation de types.
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por dentro)
// para no tocar la red.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bigQueryTypeToNativeKey,
  getTableSchema,
  listDatasets,
  listLocations,
  listProjects,
  listTables,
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

beforeEach(() => {
  globalThis.fetch = realFetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
});

// ════════════════════════════════════════════════════════════════════
// bigQueryTypeToNativeKey — type translation
// ════════════════════════════════════════════════════════════════════

describe('bigQueryTypeToNativeKey', () => {
  it.each([
    ['STRING',     'NULLABLE', 'googlebigquery:string'],
    ['BYTES',      'NULLABLE', 'googlebigquery:bytes'],
    ['INTEGER',    'NULLABLE', 'googlebigquery:int64'],   // alias of INT64
    ['INT64',      'REQUIRED', 'googlebigquery:int64'],
    ['FLOAT',      'NULLABLE', 'googlebigquery:float64'], // alias of FLOAT64
    ['FLOAT64',    'NULLABLE', 'googlebigquery:float64'],
    ['NUMERIC',    'NULLABLE', 'googlebigquery:numeric'],
    ['BIGNUMERIC', 'NULLABLE', 'googlebigquery:bignumeric'],
    ['BOOLEAN',    'NULLABLE', 'googlebigquery:bool'],    // alias of BOOL
    ['BOOL',       'REQUIRED', 'googlebigquery:bool'],
    ['DATE',       'NULLABLE', 'googlebigquery:date'],
    ['DATETIME',   'NULLABLE', 'googlebigquery:datetime'],
    ['TIME',       'NULLABLE', 'googlebigquery:time'],
    ['TIMESTAMP',  'NULLABLE', 'googlebigquery:timestamp'],
    ['GEOGRAPHY',  'NULLABLE', 'googlebigquery:geography'],
    ['JSON',       'NULLABLE', 'googlebigquery:json'],
    ['RECORD',     'NULLABLE', 'googlebigquery:struct'],   // alias of STRUCT
    ['STRUCT',     'NULLABLE', 'googlebigquery:struct'],
  ] as const)('%s mode=%s → %s', (raw, mode, native) => {
    expect(bigQueryTypeToNativeKey(raw, mode as any)).toBe(native);
  });

  it('REPEATED collapses to :array regardless of inner type', () => {
    expect(bigQueryTypeToNativeKey('STRING',  'REPEATED')).toBe('googlebigquery:array');
    expect(bigQueryTypeToNativeKey('INT64',   'REPEATED')).toBe('googlebigquery:array');
    expect(bigQueryTypeToNativeKey('STRUCT',  'REPEATED')).toBe('googlebigquery:array');
    expect(bigQueryTypeToNativeKey('UNKNOWN', 'REPEATED')).toBe('googlebigquery:array');
  });

  it('unknown type defaults to :string (defensive against new BQ types)', () => {
    expect(bigQueryTypeToNativeKey('NEW_FANCY_TYPE')).toBe('googlebigquery:string');
  });

  it('case-insensitive match (lowercase user input)', () => {
    expect(bigQueryTypeToNativeKey('string')).toBe('googlebigquery:string');
    expect(bigQueryTypeToNativeKey('int64')).toBe('googlebigquery:int64');
  });
});

// ════════════════════════════════════════════════════════════════════
// listProjects — pagination + parsing
// ════════════════════════════════════════════════════════════════════

describe('listProjects', () => {
  it('hits /projects once and parses friendlyName + numericId', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('https://bigquery.googleapis.com/bigquery/v2/projects');
      return makeRes({
        body: {
          projects: [
            { id: 'proj-a', friendlyName: 'Production', numericId: '12345' },
            { id: 'proj-b', friendlyName: 'Sandbox',    numericId: '67890' },
          ],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listProjects(FAKE_CREDS);
    expect(out).toEqual([
      { id: 'proj-a', friendlyName: 'Production', numericId: '12345' },
      { id: 'proj-b', friendlyName: 'Sandbox',    numericId: '67890' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('paginates via nextPageToken until exhausted', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      calls.push(url);
      if (calls.length === 1) {
        return makeRes({
          body: { projects: [{ id: 'p1' }], nextPageToken: 'tok1' },
        });
      }
      if (calls.length === 2) {
        expect(url).toContain('pageToken=tok1');
        return makeRes({
          body: { projects: [{ id: 'p2' }], nextPageToken: 'tok2' },
        });
      }
      expect(url).toContain('pageToken=tok2');
      return makeRes({ body: { projects: [{ id: 'p3' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listProjects(FAKE_CREDS);
    expect(out.map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws human-readable error on API failure', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 403,
      body: { error: { message: 'Permission bigquery.projects.list denied' } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(listProjects(FAKE_CREDS)).rejects.toThrow(
      /BigQuery API: Permission bigquery.projects.list denied/,
    );
  });

  it('sets Authorization Bearer with accessToken', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer ya29.fake');
      return makeRes({ body: { projects: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listProjects(FAKE_CREDS);
  });
});

// ════════════════════════════════════════════════════════════════════
// listDatasets — projectId in path + location passthrough
// ════════════════════════════════════════════════════════════════════

describe('listDatasets', () => {
  it('returns [] when projectId empty (no fetch)', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await listDatasets(FAKE_CREDS, '')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('hits /projects/{p}/datasets?all=true and parses datasetReference', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/projects/proj-a/datasets');
      expect(url).toContain('all=true');
      return makeRes({
        body: {
          datasets: [
            {
              datasetReference: { projectId: 'proj-a', datasetId: 'analytics' },
              friendlyName:     'Analytics',
              location:         'US',
            },
            {
              datasetReference: { projectId: 'proj-a', datasetId: '_hidden' },
              location:         'EU',
            },
          ],
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listDatasets(FAKE_CREDS, 'proj-a');
    expect(out).toEqual([
      { id: 'analytics', projectId: 'proj-a', friendlyName: 'Analytics', location: 'US' },
      { id: '_hidden',   projectId: 'proj-a', friendlyName: undefined,   location: 'EU' },
    ]);
  });

  it('encodes projectId with special chars in path', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain(encodeURIComponent('proj.special/x'));
      return makeRes({ body: { datasets: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listDatasets(FAKE_CREDS, 'proj.special/x');
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables — table types + nested path
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('returns [] when projectId or datasetId empty', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await listTables(FAKE_CREDS, '',     'ds')).toEqual([]);
    expect(await listTables(FAKE_CREDS, 'proj', '')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parses tables with type normalization (TABLE/VIEW/MATERIALIZED_VIEW/EXTERNAL/SNAPSHOT/CLONE)', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: {
        tables: [
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't1' }, type: 'TABLE' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't2' }, type: 'VIEW' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't3' }, type: 'MATERIALIZED_VIEW' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't4' }, type: 'EXTERNAL' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't5' }, type: 'SNAPSHOT' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't6' }, type: 'CLONE' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't7' }, type: 'WHO_KNOWS' },
          { tableReference: { projectId: 'p', datasetId: 'd', tableId: 't8' } },
        ],
      },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listTables(FAKE_CREDS, 'p', 'd');
    expect(out.map((t) => t.type)).toEqual([
      'TABLE', 'VIEW', 'MATERIALIZED_VIEW', 'EXTERNAL', 'SNAPSHOT', 'CLONE', 'UNKNOWN', 'UNKNOWN',
    ]);
  });

  it('encodes datasetId with special chars in path', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/projects/p/datasets/ds%20with%20space/tables');
      return makeRes({ body: { tables: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listTables(FAKE_CREDS, 'p', 'ds with space');
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableSchema — fields[] parsing + nested STRUCT + REPEATED
// ════════════════════════════════════════════════════════════════════

describe('getTableSchema', () => {
  it('throws when any of project/dataset/table is missing', async () => {
    await expect(getTableSchema(FAKE_CREDS, '',  'd', 't')).rejects.toThrow(/required/);
    await expect(getTableSchema(FAKE_CREDS, 'p', '',  't')).rejects.toThrow(/required/);
    await expect(getTableSchema(FAKE_CREDS, 'p', 'd', '')).rejects.toThrow(/required/);
  });

  it('parses flat schema with type + mode + nativeType', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/projects/p/datasets/d/tables/t');
      return makeRes({
        body: {
          type:        'TABLE',
          location:    'US',
          description: 'Customer master',
          numRows:     '1234567',
          schema: { fields: [
            { name: 'id',         type: 'STRING',    mode: 'REQUIRED' },
            { name: 'amount',     type: 'NUMERIC',   mode: 'NULLABLE', description: 'Order total' },
            { name: 'created_at', type: 'TIMESTAMP', mode: 'REQUIRED' },
            { name: 'tags',       type: 'STRING',    mode: 'REPEATED' },
          ] },
        },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await getTableSchema(FAKE_CREDS, 'p', 'd', 't');
    expect(out.type).toBe('TABLE');
    expect(out.location).toBe('US');
    expect(out.description).toBe('Customer master');
    expect(out.numRows).toBe('1234567');
    expect(out.fields).toEqual([
      { name: 'id',         type: 'STRING',    mode: 'REQUIRED', nativeType: 'googlebigquery:string' },
      { name: 'amount',     type: 'NUMERIC',   mode: 'NULLABLE', nativeType: 'googlebigquery:numeric', description: 'Order total' },
      { name: 'created_at', type: 'TIMESTAMP', mode: 'REQUIRED', nativeType: 'googlebigquery:timestamp' },
      { name: 'tags',       type: 'STRING',    mode: 'REPEATED', nativeType: 'googlebigquery:array' },
    ]);
  });

  it('parses nested STRUCT recursively', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: {
        type: 'TABLE',
        schema: { fields: [
          {
            name: 'address',
            type: 'RECORD',
            mode: 'NULLABLE',
            fields: [
              { name: 'street', type: 'STRING', mode: 'REQUIRED' },
              { name: 'zip',    type: 'STRING', mode: 'NULLABLE' },
              {
                name: 'geo',
                type: 'STRUCT',
                mode: 'NULLABLE',
                fields: [
                  { name: 'lat', type: 'FLOAT64', mode: 'REQUIRED' },
                  { name: 'lng', type: 'FLOAT64', mode: 'REQUIRED' },
                ],
              },
            ],
          },
        ] },
      },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await getTableSchema(FAKE_CREDS, 'p', 'd', 't');
    expect(out.fields).toHaveLength(1);
    const addr = out.fields[0];
    expect(addr.nativeType).toBe('googlebigquery:struct');
    expect(addr.fields).toBeDefined();
    expect(addr.fields).toHaveLength(3);
    expect(addr.fields![2].nativeType).toBe('googlebigquery:struct');
    expect(addr.fields![2].fields).toHaveLength(2);
    expect(addr.fields![2].fields![0]).toMatchObject({
      name: 'lat', type: 'FLOAT64', mode: 'REQUIRED', nativeType: 'googlebigquery:float64',
    });
  });

  it('REPEATED STRUCT is array (inner struct shape preserved in fields[])', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: {
        type: 'TABLE',
        schema: { fields: [
          {
            name: 'line_items',
            type: 'RECORD',
            mode: 'REPEATED',
            fields: [
              { name: 'sku',   type: 'STRING',  mode: 'REQUIRED' },
              { name: 'price', type: 'NUMERIC', mode: 'REQUIRED' },
            ],
          },
        ] },
      },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await getTableSchema(FAKE_CREDS, 'p', 'd', 't');
    expect(out.fields[0].nativeType).toBe('googlebigquery:array');
    expect(out.fields[0].mode).toBe('REPEATED');
    expect(out.fields[0].fields).toHaveLength(2);
  });

  it('defaults missing mode to NULLABLE', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: { type: 'TABLE', schema: { fields: [{ name: 'x', type: 'STRING' }] } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const out = await getTableSchema(FAKE_CREDS, 'p', 'd', 't');
    expect(out.fields[0].mode).toBe('NULLABLE');
  });

  it('defaults missing type to STRING (defensive)', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: { type: 'TABLE', schema: { fields: [{ name: 'mystery' }] } },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const out = await getTableSchema(FAKE_CREDS, 'p', 'd', 't');
    expect(out.fields[0].type).toBe('STRING');
    expect(out.fields[0].nativeType).toBe('googlebigquery:string');
  });

  it('returns empty fields[] when schema absent', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      body: { type: 'TABLE' },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const out = await getTableSchema(FAKE_CREDS, 'p', 'd', 't');
    expect(out.fields).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// listLocations — static list
// ════════════════════════════════════════════════════════════════════

describe('listLocations', () => {
  it('includes both multi-regions (US, EU)', () => {
    const ids = listLocations().map((l) => l.id);
    expect(ids).toContain('US');
    expect(ids).toContain('EU');
  });

  it('includes the major regions consumers actually use', () => {
    const ids = listLocations().map((l) => l.id);
    for (const must of [
      'us-central1', 'us-east1', 'us-west1',
      'europe-west1', 'europe-west4',
      'asia-northeast1', 'asia-southeast1',
      'australia-southeast1', 'southamerica-east1',
    ]) {
      expect(ids, `expected ${must} in static locations list`).toContain(must);
    }
  });

  it('every entry has id + label (no nullables)', () => {
    for (const loc of listLocations()) {
      expect(loc.id).toBeTruthy();
      expect(loc.label).toBeTruthy();
    }
  });

  it('ids are unique', () => {
    const ids = listLocations().map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
