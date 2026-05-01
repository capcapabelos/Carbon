// ═══════════════════════════════════════════════════════════════════
// lib/services/supabase/schema.test.ts — Fase 22.1
//
// Mockea `globalThis.fetch` para cubrir OpenAPI parsing, type mapping,
// PK/identity detection, FK markers, spoof detection, y errors.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getOpenAPISpec,
  getTableSchema,
  isValidSupabaseIdentifier,
  listSchemas,
  listTables,
  supabaseFormatToNativeKey,
  SupabaseHostMismatchError,
  SupabaseOpenAPIError,
  type OpenAPISpec,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const CREDS: ServiceCredentials = {
  host:        'https://abcdproject.supabase.co',
  serviceRole: 'eyJhbGciOiJIUzI1NiJ9.fake.signature',
};

const realFetch = globalThis.fetch;

interface MockResponseInit {
  status?:  number;
  body?:    unknown;
  headers?: Record<string, string>;
  notJson?: boolean;
}
function makeRes(opts: MockResponseInit = {}): Response {
  const status  = opts.status ?? 200;
  const headers = new Headers(opts.headers ?? {});
  return {
    ok:      status >= 200 && status < 300,
    status,
    statusText: 'OK',
    headers,
    json:    async () => {
      if (opts.notJson) throw new Error('not json');
      return opts.body ?? {};
    },
    text:    async () => typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? ''),
  } as unknown as Response;
}

const VALID_HOST = 'abcdproject.supabase.co';

function specWithDefaults(overrides: Partial<OpenAPISpec> = {}): OpenAPISpec {
  return {
    swagger: '2.0',
    host:    VALID_HOST,
    basePath: '/rest/v1',
    info:    { title: 'PostgREST API', version: '12.0.0 (PG 15.1)' },
    paths:   {},
    definitions: {},
    ...overrides,
  };
}

beforeEach(() => { globalThis.fetch = realFetch; });
afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });

// ════════════════════════════════════════════════════════════════════
// isValidSupabaseIdentifier
// ════════════════════════════════════════════════════════════════════

describe('isValidSupabaseIdentifier', () => {
  it('accepts simple lowercase identifiers', () => {
    expect(isValidSupabaseIdentifier('users')).toBe(true);
    expect(isValidSupabaseIdentifier('public')).toBe(true);
    expect(isValidSupabaseIdentifier('my_table')).toBe(true);
  });
  it('accepts mixed case + underscores + dollar signs', () => {
    expect(isValidSupabaseIdentifier('Users')).toBe(true);
    expect(isValidSupabaseIdentifier('_internal')).toBe(true);
    expect(isValidSupabaseIdentifier('table$x')).toBe(true);
  });
  it('rejects identifiers with spaces, semicolons, or quotes', () => {
    expect(isValidSupabaseIdentifier('my table')).toBe(false);
    expect(isValidSupabaseIdentifier('users;DROP')).toBe(false);
    expect(isValidSupabaseIdentifier('users"')).toBe(false);
    expect(isValidSupabaseIdentifier("users'")).toBe(false);
  });
  it('rejects identifier starting with digit', () => {
    expect(isValidSupabaseIdentifier('1users')).toBe(false);
  });
  it('rejects empty / non-string / overlong', () => {
    expect(isValidSupabaseIdentifier('')).toBe(false);
    expect(isValidSupabaseIdentifier('a'.repeat(64))).toBe(false);
    expect(isValidSupabaseIdentifier('a'.repeat(63))).toBe(true);
    expect(isValidSupabaseIdentifier(null as any)).toBe(false);
    expect(isValidSupabaseIdentifier(undefined as any)).toBe(false);
  });
});

// ════════════════════════════════════════════════════════════════════
// supabaseFormatToNativeKey
// ════════════════════════════════════════════════════════════════════

describe('supabaseFormatToNativeKey', () => {
  it('maps integer formats', () => {
    expect(supabaseFormatToNativeKey('integer', 'integer')).toEqual({ native: 'supabase:integer', data: 'integer' });
    expect(supabaseFormatToNativeKey('int4', 'integer').data).toBe('integer');
    expect(supabaseFormatToNativeKey('bigint', 'integer').data).toBe('bigint');
    expect(supabaseFormatToNativeKey('smallint', 'integer').data).toBe('smallint');
  });
  it('maps text-family formats', () => {
    expect(supabaseFormatToNativeKey('text', 'string').data).toBe('text');
    expect(supabaseFormatToNativeKey('character varying', 'string').data).toBe('varchar');
    expect(supabaseFormatToNativeKey('varchar', 'string').data).toBe('varchar');
    expect(supabaseFormatToNativeKey('character', 'string').data).toBe('char');
  });
  it('maps numeric / decimal / real / double_precision', () => {
    expect(supabaseFormatToNativeKey('numeric', 'number').data).toBe('numeric');
    expect(supabaseFormatToNativeKey('decimal', 'number').data).toBe('decimal');
    expect(supabaseFormatToNativeKey('real', 'number').data).toBe('real');
    expect(supabaseFormatToNativeKey('double precision', 'number').data).toBe('double_precision');
  });
  it('maps boolean', () => {
    expect(supabaseFormatToNativeKey('boolean', 'boolean').data).toBe('boolean');
    expect(supabaseFormatToNativeKey('bool', 'boolean').data).toBe('boolean');
  });
  it('maps datetime family', () => {
    expect(supabaseFormatToNativeKey('date', 'string').data).toBe('date');
    expect(supabaseFormatToNativeKey('time without time zone', 'string').data).toBe('time');
    expect(supabaseFormatToNativeKey('time with time zone', 'string').data).toBe('timetz');
    expect(supabaseFormatToNativeKey('timestamp without time zone', 'string').data).toBe('timestamp');
    expect(supabaseFormatToNativeKey('timestamp with time zone', 'string').data).toBe('timestamptz');
    expect(supabaseFormatToNativeKey('interval', 'string').data).toBe('interval');
  });
  it('maps uuid + json + jsonb + bytea + vector', () => {
    expect(supabaseFormatToNativeKey('uuid', 'string').data).toBe('uuid');
    expect(supabaseFormatToNativeKey('json', 'object').data).toBe('json');
    expect(supabaseFormatToNativeKey('jsonb', 'object').data).toBe('jsonb');
    expect(supabaseFormatToNativeKey('bytea', 'string').data).toBe('bytea');
    expect(supabaseFormatToNativeKey('vector', 'string').data).toBe('vector');
  });
  it('maps SERIAL family to underlying integer', () => {
    expect(supabaseFormatToNativeKey('serial', 'integer').data).toBe('integer');
    expect(supabaseFormatToNativeKey('bigserial', 'integer').data).toBe('bigint');
    expect(supabaseFormatToNativeKey('smallserial', 'integer').data).toBe('smallint');
  });
  it('maps array umbrella from `_` prefix or Swagger array type', () => {
    expect(supabaseFormatToNativeKey('_int4', '').data).toBe('array');
    expect(supabaseFormatToNativeKey('', 'array').data).toBe('array');
  });
  it('maps object Swagger type → jsonb fallback', () => {
    expect(supabaseFormatToNativeKey(undefined, 'object').data).toBe('jsonb');
  });
  it('falls back to type when format unknown', () => {
    expect(supabaseFormatToNativeKey('unknown_format', 'integer').data).toBe('integer');
    expect(supabaseFormatToNativeKey('unknown_format', 'string').data).toBe('text');
  });
  it('returns unknown when both format and type unrecognized', () => {
    const r = supabaseFormatToNativeKey('weird_xtype', 'weirder');
    expect(r.data).toBe('unknown');
    expect(r.native).toBe('supabase:unknown');
  });
  it('namespaced native always starts with `supabase:`', () => {
    for (const fmt of ['integer', 'text', 'jsonb', 'uuid', 'boolean', 'array']) {
      const r = supabaseFormatToNativeKey(fmt, '');
      expect(r.native.startsWith('supabase:')).toBe(true);
    }
  });
});

// ════════════════════════════════════════════════════════════════════
// getOpenAPISpec — happy path + auth headers
// ════════════════════════════════════════════════════════════════════

describe('getOpenAPISpec', () => {
  it('fetches /rest/v1/ with apikey + Bearer headers', async () => {
    const spec = specWithDefaults();
    const fetchMock = vi.fn().mockResolvedValue(makeRes({ body: spec }));
    globalThis.fetch = fetchMock as any;

    const result = await getOpenAPISpec(CREDS);
    expect(result.swagger).toBe('2.0');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://abcdproject.supabase.co/rest/v1/');
    expect(init.method).toBe('GET');
    expect(init.headers.apikey).toBe(CREDS.serviceRole);
    expect(init.headers.Authorization).toBe(`Bearer ${CREDS.serviceRole}`);
  });

  it('strips trailing slashes from host', async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeRes({ body: specWithDefaults() }));
    globalThis.fetch = fetchMock as any;
    await getOpenAPISpec({ ...CREDS, host: 'https://abcdproject.supabase.co/' });
    expect(fetchMock.mock.calls[0]![0]).toBe('https://abcdproject.supabase.co/rest/v1/');
  });

  it('sends Accept-Profile when schema != public', async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeRes({ body: specWithDefaults() }));
    globalThis.fetch = fetchMock as any;
    await getOpenAPISpec(CREDS, 'storage');
    const init = fetchMock.mock.calls[0]![1];
    expect(init.headers['Accept-Profile']).toBe('storage');
  });

  it('does NOT send Accept-Profile when schema is public', async () => {
    const fetchMock = vi.fn().mockResolvedValue(makeRes({ body: specWithDefaults() }));
    globalThis.fetch = fetchMock as any;
    await getOpenAPISpec(CREDS, 'public');
    const init = fetchMock.mock.calls[0]![1];
    expect(init.headers['Accept-Profile']).toBeUndefined();
  });

  it('rejects invalid schema identifier (no http call)', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
    await expect(getOpenAPISpec(CREDS, 'bad name')).rejects.toThrow(/invalid schema/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws on missing host', async () => {
    await expect(getOpenAPISpec({ serviceRole: 'x' })).rejects.toThrow(/host credential/);
  });

  it('throws on missing serviceRole', async () => {
    await expect(getOpenAPISpec({ host: 'https://x.supabase.co' })).rejects.toThrow(/serviceRole/);
  });

  it('throws SupabaseOpenAPIError on non-2xx', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ status: 401, body: 'unauthorized' })) as any;
    const err = await getOpenAPISpec(CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(SupabaseOpenAPIError);
    expect(err.status).toBe(401);
  });

  it('throws SupabaseOpenAPIError when JSON parse fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ notJson: true })) as any;
    const err = await getOpenAPISpec(CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(SupabaseOpenAPIError);
    expect(err.message).toMatch(/invalid JSON/);
  });

  it('throws SupabaseOpenAPIError when swagger field missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { paths: {} } })) as any;
    const err = await getOpenAPISpec(CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(SupabaseOpenAPIError);
    expect(err.message).toMatch(/OpenAPI 2.0/);
  });

  // ─────────────── Spoof detection ───────────────
  it('throws SupabaseHostMismatchError when spec.host != creds.host', async () => {
    const spec = specWithDefaults({ host: 'evilproject.supabase.co' });
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: spec })) as any;
    const err = await getOpenAPISpec(CREDS).catch((e) => e);
    expect(err).toBeInstanceOf(SupabaseHostMismatchError);
    expect(err.credsHost).toBe('abcdproject.supabase.co');
    expect(err.specHost).toBe('evilproject.supabase.co');
  });

  it('does NOT throw mismatch when spec.host omitted', async () => {
    const spec = specWithDefaults({ host: undefined });
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: spec })) as any;
    const result = await getOpenAPISpec(CREDS);
    expect(result.swagger).toBe('2.0');
  });

  it('case-insensitive host comparison', async () => {
    const spec = specWithDefaults({ host: 'ABCDPROJECT.SUPABASE.CO' });
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: spec })) as any;
    const result = await getOpenAPISpec(CREDS);
    expect(result.swagger).toBe('2.0');
  });
});

// ════════════════════════════════════════════════════════════════════
// listSchemas — probe-based
// ════════════════════════════════════════════════════════════════════

describe('listSchemas', () => {
  it('returns only public when skipProbe=true (no http calls)', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as any;
    const r = await listSchemas(CREDS, { skipProbe: true });
    expect(r).toEqual([{ name: 'public', probed: false }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('probes public + storage + graphql_public by default', async () => {
    let i = 0;
    globalThis.fetch = vi.fn(async () => {
      i++;
      return makeRes({ body: specWithDefaults() });
    }) as any;
    const r = await listSchemas(CREDS);
    expect(r.map((s) => s.name)).toContain('public');
    expect(r.map((s) => s.name)).toContain('storage');
    expect(r.map((s) => s.name)).toContain('graphql_public');
    expect(r[0]!.name).toBe('public');
  });

  it('skips schemas that fail to probe', async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async (_url: any, init: any) => {
      calls++;
      const profile = init.headers['Accept-Profile'];
      if (profile === 'storage' || profile === 'graphql_public') {
        return makeRes({ status: 404, body: 'not found' });
      }
      return makeRes({ body: specWithDefaults() });
    }) as any;
    const r = await listSchemas(CREDS);
    expect(r.map((s) => s.name)).toEqual(['public']);
    expect(calls).toBe(3);
  });

  it('honors candidateSchemas opt-in', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithDefaults() })) as any;
    const r = await listSchemas(CREDS, { candidateSchemas: ['public', 'analytics'] });
    expect(r.map((s) => s.name).sort()).toEqual(['analytics', 'public']);
  });

  it('rejects invalid candidate identifiers silently', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithDefaults() })) as any;
    const r = await listSchemas(CREDS, { candidateSchemas: ['public', 'bad name'] });
    expect(r.map((s) => s.name)).toEqual(['public']);
  });

  it('still returns public unprobed when base call fails', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ status: 500 })) as any;
    const r = await listSchemas(CREDS, { candidateSchemas: ['public'] });
    expect(r).toEqual([{ name: 'public', probed: false }]);
  });

  it('public is always first in result', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithDefaults() })) as any;
    const r = await listSchemas(CREDS, { candidateSchemas: ['zoom', 'alpha', 'public'] });
    expect(r[0]!.name).toBe('public');
  });

  it('non-public schemas sorted alphabetic', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithDefaults() })) as any;
    const r = await listSchemas(CREDS, { candidateSchemas: ['public', 'zoom', 'alpha', 'middle'] });
    expect(r.map((s) => s.name)).toEqual(['public', 'alpha', 'middle', 'zoom']);
  });
});

// ════════════════════════════════════════════════════════════════════
// listTables
// ════════════════════════════════════════════════════════════════════

describe('listTables', () => {
  it('returns tables sorted alphabetic asc, filters /rpc/ and root', async () => {
    const spec = specWithDefaults({
      paths: {
        '/':            { get: {} },
        '/users':       { get: {}, post: {}, patch: {}, delete: {} },
        '/orders':      { get: {}, post: {} },
        '/active_view': { get: {} },
        '/rpc/my_func': { post: {} },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const r = await listTables(CREDS, 'public');
    expect(r.map((t) => t.name)).toEqual(['active_view', 'orders', 'users']);
  });

  it('classifies tableType: BASE TABLE when post/patch/delete present', async () => {
    const spec = specWithDefaults({
      paths: {
        '/users': { get: {}, post: {}, patch: {}, delete: {} },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const r = await listTables(CREDS, 'public');
    expect(r[0]!.tableType).toBe('BASE TABLE');
  });

  it('classifies tableType: VIEW when only get', async () => {
    const spec = specWithDefaults({
      paths: { '/active_users': { get: {} } },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const r = await listTables(CREDS, 'public');
    expect(r[0]!.tableType).toBe('VIEW');
  });

  it('throws on missing schema', async () => {
    await expect(listTables(CREDS, '')).rejects.toThrow(/schema is required/);
  });

  it('throws on invalid schema identifier', async () => {
    await expect(listTables(CREDS, 'bad name')).rejects.toThrow(/invalid schema/);
  });

  it('returns empty array when paths missing', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithDefaults({ paths: undefined }) })) as any;
    const r = await listTables(CREDS, 'public');
    expect(r).toEqual([]);
  });

  it('skips paths with invalid identifier names', async () => {
    const spec = specWithDefaults({
      paths: { '/users': { get: {} }, '/bad name': { get: {} } },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const r = await listTables(CREDS, 'public');
    expect(r.map((t) => t.name)).toEqual(['users']);
  });

  it('attaches description from definitions when present', async () => {
    const spec = specWithDefaults({
      paths: { '/users': { get: {}, post: {} } },
      definitions: {
        users: { type: 'object', description: 'User accounts.', properties: {} },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const r = await listTables(CREDS, 'public');
    expect(r[0]!.description).toBe('User accounts.');
  });
});

// ════════════════════════════════════════════════════════════════════
// getTableSchema — happy path
// ════════════════════════════════════════════════════════════════════

describe('getTableSchema', () => {
  function specWithUsers(): OpenAPISpec {
    return specWithDefaults({
      paths: {
        '/users': { get: {}, post: {}, patch: {}, delete: {} },
      },
      definitions: {
        users: {
          type: 'object',
          required: ['id', 'email'],
          properties: {
            id:         { type: 'integer', format: 'bigint', description: 'Note:\nThis is a Primary Key.<pk/>' },
            email:      { type: 'string', format: 'character varying', maxLength: 255 },
            display_name: { type: 'string', format: 'text' },
            is_active:  { type: 'boolean', format: 'boolean', default: true },
            created_at: { type: 'string', format: 'timestamp with time zone', default: 'now()' },
            metadata:   { type: 'object', format: 'jsonb' },
            tags:       { type: 'array', format: '_text', items: { type: 'string', format: 'text' } },
            account_id: { type: 'string', format: 'uuid', description: "Note:\nThis is a Foreign Key to `accounts.id`.<fk table='accounts' column='id'/>" },
          },
        },
      },
    });
  }

  it('parses 8 columns with correct names and ordinal positions', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.columns).toHaveLength(8);
    expect(s.columns.map((c) => c.name)).toEqual([
      'id', 'email', 'display_name', 'is_active', 'created_at', 'metadata', 'tags', 'account_id',
    ]);
    expect(s.columns.map((c) => c.ordinalPosition)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('detects primary key from <pk/> marker', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.primaryKey).toEqual(['id']);
    expect(s.columns.find((c) => c.name === 'id')!.isPrimaryKey).toBe(true);
    expect(s.columns.find((c) => c.name === 'email')!.isPrimaryKey).toBe(false);
  });

  it('detects identity column from PK + integer-family + no default', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.identityColumn).toBe('id');
    expect(s.columns.find((c) => c.name === 'id')!.isIdentity).toBe(true);
  });

  it('detects identity column from SERIAL legacy default `nextval(...)`', async () => {
    const spec = specWithDefaults({
      paths: { '/legacy': { get: {}, post: {} } },
      definitions: {
        legacy: {
          type: 'object',
          required: ['id'],
          properties: {
            id: {
              type: 'integer',
              format: 'integer',
              default: "nextval('legacy_id_seq'::regclass)",
              description: '<pk/>',
            },
            label: { type: 'string', format: 'text' },
          },
        },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const s = await getTableSchema(CREDS, 'public', 'legacy');
    expect(s.identityColumn).toBe('id');
    expect(s.columns.find((c) => c.name === 'id')!.isIdentity).toBe(true);
  });

  it('does NOT mark identity for PK uuid (no integer family)', async () => {
    const spec = specWithDefaults({
      paths: { '/items': { get: {}, post: {} } },
      definitions: {
        items: {
          type: 'object',
          required: ['id'],
          properties: {
            id:    { type: 'string', format: 'uuid', description: '<pk/>' },
            name:  { type: 'string', format: 'text' },
          },
        },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const s = await getTableSchema(CREDS, 'public', 'items');
    expect(s.identityColumn).toBeUndefined();
    expect(s.columns.find((c) => c.name === 'id')!.isIdentity).toBe(false);
  });

  it('parses foreign key marker into foreignKeyRef', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    const fk = s.columns.find((c) => c.name === 'account_id')!;
    expect(fk.isForeignKey).toBe(true);
    expect(fk.foreignKeyRef).toEqual({ schema: undefined, table: 'accounts', column: 'id' });
  });

  it('parses foreign key with schema= prefix variant', async () => {
    const spec = specWithDefaults({
      paths: { '/orders': { get: {}, post: {} } },
      definitions: {
        orders: {
          type: 'object',
          required: ['id'],
          properties: {
            id:      { type: 'integer', format: 'bigint', description: '<pk/>' },
            user_id: { type: 'integer', format: 'bigint', description: "<fk schema='public' table='users' column='id'/>" },
          },
        },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const s = await getTableSchema(CREDS, 'public', 'orders');
    expect(s.columns.find((c) => c.name === 'user_id')!.foreignKeyRef).toEqual({
      schema: 'public', table: 'users', column: 'id',
    });
  });

  it('strips markers from cleaned description', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    const id = s.columns.find((c) => c.name === 'id')!;
    expect(id.description).not.toMatch(/<pk\/>/);
    expect(id.description).toBe('This is a Primary Key.');
  });

  it('marks nullable from absence in required[]', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.columns.find((c) => c.name === 'id')!.nullable).toBe(false);
    expect(s.columns.find((c) => c.name === 'email')!.nullable).toBe(false);
    expect(s.columns.find((c) => c.name === 'display_name')!.nullable).toBe(true);
  });

  it('captures characterMaxLength from OpenAPI maxLength', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.columns.find((c) => c.name === 'email')!.characterMaxLength).toBe(255);
  });

  it('captures column default raw', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.columns.find((c) => c.name === 'is_active')!.columnDefault).toBe('true');
    expect(s.columns.find((c) => c.name === 'created_at')!.columnDefault).toBe('now()');
  });

  it('maps all 8 column types correctly', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    const byName = Object.fromEntries(s.columns.map((c) => [c.name, c]));
    expect(byName.id!.dataType).toBe('bigint');
    expect(byName.email!.dataType).toBe('varchar');
    expect(byName.display_name!.dataType).toBe('text');
    expect(byName.is_active!.dataType).toBe('boolean');
    expect(byName.created_at!.dataType).toBe('timestamptz');
    expect(byName.metadata!.dataType).toBe('jsonb');
    expect(byName.tags!.dataType).toBe('array');
    expect(byName.account_id!.dataType).toBe('uuid');
  });

  it('captures arrayElementType for array columns', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    const tags = s.columns.find((c) => c.name === 'tags')!;
    expect(tags.dataType).toBe('array');
    expect(tags.arrayElementType).toBe('text');
  });

  it('upgrades dataType to enum when text+enum array present', async () => {
    const spec = specWithDefaults({
      paths: { '/orders': { get: {}, post: {} } },
      definitions: {
        orders: {
          type: 'object',
          required: ['id', 'status'],
          properties: {
            id:     { type: 'integer', format: 'bigint', description: '<pk/>' },
            status: { type: 'string', format: 'text', enum: ['pending', 'shipped', 'delivered'] },
          },
        },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const s = await getTableSchema(CREDS, 'public', 'orders');
    const status = s.columns.find((c) => c.name === 'status')!;
    expect(status.dataType).toBe('enum');
    expect(status.enumValues).toEqual(['pending', 'shipped', 'delivered']);
  });

  it('classifies tableType: VIEW when only GET path present', async () => {
    const spec = specWithDefaults({
      paths: { '/active_users': { get: {} } },
      definitions: {
        active_users: {
          type: 'object',
          properties: {
            id:    { type: 'integer', format: 'bigint' },
            email: { type: 'string',  format: 'text' },
          },
        },
      },
    });
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    const s = await getTableSchema(CREDS, 'public', 'active_users');
    expect(s.table.tableType).toBe('VIEW');
  });

  it('captures host + postgresVersion in result', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    const s = await getTableSchema(CREDS, 'public', 'users');
    expect(s.host).toBe('abcdproject.supabase.co');
    expect(s.postgresVersion).toContain('PG');
  });

  it('throws when table not in definitions', async () => {
    globalThis.fetch = vi.fn(async () => makeRes({ body: specWithUsers() })) as any;
    await expect(getTableSchema(CREDS, 'public', 'nonexistent')).rejects.toThrow(/not found/);
  });

  it('throws on missing/invalid args', async () => {
    await expect(getTableSchema(CREDS, '', 'users')).rejects.toThrow(/schema is required/);
    await expect(getTableSchema(CREDS, 'public', '')).rejects.toThrow(/table is required/);
    await expect(getTableSchema(CREDS, 'bad name', 'users')).rejects.toThrow(/invalid schema/);
    await expect(getTableSchema(CREDS, 'public', 'bad name')).rejects.toThrow(/invalid table/);
  });

  it('propagates SupabaseHostMismatchError from getOpenAPISpec', async () => {
    const spec = specWithUsers();
    spec.host = 'evil.supabase.co';
    globalThis.fetch = vi.fn(async () => makeRes({ body: spec })) as any;
    await expect(getTableSchema(CREDS, 'public', 'users')).rejects.toThrow(SupabaseHostMismatchError);
  });
});
