// ═══════════════════════════════════════════════════════════════════
// lib/services/sharepoint/schema.test.ts — Fase 15.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro). Cubre los 3 helpers públicos + dual auth + type detection
// para los 10 native types.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getListSchema,
  getToken,
  listLists,
  listSites,
  sharepointTypeToNativeKey,
  type SharePointNativeType,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_OAUTH: ServiceCredentials  = { accessToken: 'oauth-token-x' };
const FAKE_NESTED: ServiceCredentials = { oauthTokenData: { access_token: 'nested-token-y' } };
const FAKE_PLAIN: ServiceCredentials  = { token: 'plain-token-z' };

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
// sharepointTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('sharepointTypeToNativeKey', () => {
  it.each([
    ['text',          'sharepoint:text'],
    ['number',        'sharepoint:number'],
    ['boolean',       'sharepoint:boolean'],
    ['date',          'sharepoint:date'],
    ['dateTime',      'sharepoint:dateTime'],
    ['choice',        'sharepoint:choice'],
    ['lookup',        'sharepoint:lookup'],
    ['personOrGroup', 'sharepoint:personOrGroup'],
    ['hyperlink',     'sharepoint:hyperlink'],
    ['currency',      'sharepoint:currency'],
    ['calculated',    'sharepoint:calculated'],
  ] as const)('%s → %s', (type, expected) => {
    expect(sharepointTypeToNativeKey(type as SharePointNativeType)).toBe(expected);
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
// listSites — search + pagination + sort
// ════════════════════════════════════════════════════════════════════

describe('listSites', () => {
  it('fetches /sites with default search=*  + sorts by lastModifiedDateTime desc', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { id: 'site-1', name: 'engineering', displayName: 'Engineering',
            webUrl: 'https://x.sharepoint.com/sites/eng',
            lastModifiedDateTime: '2026-04-15T10:00:00Z' },
          { id: 'site-2', name: 'sales', displayName: 'Sales Team',
            lastModifiedDateTime: '2026-04-22T08:00:00Z' },
          { id: 'site-3', name: 'archive', displayName: 'Archive' },
        ],
      },
    }));

    const out = await listSites(FAKE_OAUTH);
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('https://graph.microsoft.com/v1.0/sites?search=*');
    expect(call[0]).toContain('$select=');
    expect(call[1].headers.Authorization).toBe('Bearer oauth-token-x');

    expect(out).toHaveLength(3);
    expect(out[0]!.displayName).toBe('Sales Team');     // most recent first
    expect(out[1]!.displayName).toBe('Engineering');
    expect(out[2]!.displayName).toBe('Archive');         // no timestamp → name fallback
  });

  it('uses custom query when provided', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listSites(FAKE_OAUTH, { query: 'marketing' });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/sites?search=marketing');
  });

  it('paginates via @odata.nextLink', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: 's1', name: 'a', displayName: 'A' }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites?$skiptoken=cookie',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ id: 's2', name: 'b', displayName: 'B' }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listSites(FAKE_OAUTH);
    expect(out).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('respects pageSize cap (max 200)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listSites(FAKE_OAUTH, { pageSize: 5000 });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('$top=200');
  });

  it('respects custom pageSize when within bounds', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listSites(FAKE_OAUTH, { pageSize: 25 });
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('$top=25');
  });

  it('uses oauthTokenData fallback for token', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listSites(FAKE_NESTED);
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[1].headers.Authorization).toBe('Bearer nested-token-y');
  });

  it('uses plain token fallback', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listSites(FAKE_PLAIN);
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[1].headers.Authorization).toBe('Bearer plain-token-z');
  });

  it('throws on missing token', async () => {
    await expect(listSites({})).rejects.toThrow(/missing access token/);
  });

  it('throws on Graph API error with parsed message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 401,
      body: { error: { code: 'InvalidAuthenticationToken', message: 'Token expired' } },
    }));
    await expect(listSites(FAKE_OAUTH)).rejects.toThrow(/Token expired/);
  });

  it('falls back to error.code when message missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 403,
      body: { error: { code: 'Forbidden' } },
    }));
    await expect(listSites(FAKE_OAUTH)).rejects.toThrow(/Forbidden/);
  });

  it('returns empty array when no sites match', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    expect(await listSites(FAKE_OAUTH)).toEqual([]);
  });

  it('parses webUrl + description fields when present', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [{
          id: 's-x', name: 'team', displayName: 'Team',
          description: 'Tenant team site',
          webUrl: 'https://x.sharepoint.com/sites/team',
        }],
      },
    }));
    const out = await listSites(FAKE_OAUTH);
    expect(out[0]!.description).toBe('Tenant team site');
    expect(out[0]!.webUrl).toBe('https://x.sharepoint.com/sites/team');
  });
});

// ════════════════════════════════════════════════════════════════════
// listLists — siteId + hidden filter
// ════════════════════════════════════════════════════════════════════

describe('listLists', () => {
  it('fetches /sites/{id}/lists and skips hidden by default', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { id: 'l1', name: 'tasks', displayName: 'Tasks',
            list: { template: 'genericList', hidden: false } },
          { id: 'l2', name: 'forms', displayName: 'Form Templates',
            list: { template: 'forms', hidden: true } },
          { id: 'l3', name: 'docs', displayName: 'Documents',
            list: { template: 'documentLibrary', hidden: false } },
        ],
      },
    }));

    const out = await listLists(FAKE_OAUTH, 'site-abc');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/sites/site-abc/lists');

    expect(out).toHaveLength(2);
    expect(out.map((l) => l.displayName)).toEqual(['Tasks', 'Documents']);
  });

  it('opts in to hidden lists when includeHidden=true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { id: 'l1', name: 'tasks', displayName: 'Tasks', list: { hidden: false } },
          { id: 'l2', name: 'forms', displayName: 'Form Templates', list: { hidden: true } },
        ],
      },
    }));
    const out = await listLists(FAKE_OAUTH, 'site-abc', { includeHidden: true });
    expect(out).toHaveLength(2);
  });

  it('encodes siteId (composite IDs with commas pass through safely)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listLists(FAKE_OAUTH, 'tenant.sharepoint.com,abc-123,def-456');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/sites/tenant.sharepoint.com%2Cabc-123%2Cdef-456/lists');
  });

  it('throws when siteId empty', async () => {
    await expect(listLists(FAKE_OAUTH, '')).rejects.toThrow(/siteId is required/);
  });

  it('paginates via @odata.nextLink', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({
        body: {
          value: [{ id: 'p1', name: 'A', displayName: 'A', list: { hidden: false } }],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/sites/x/lists?$skiptoken=cookie',
        },
      }))
      .mockResolvedValueOnce(makeRes({
        body: { value: [{ id: 'p2', name: 'B', displayName: 'B', list: { hidden: false } }] },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const out = await listLists(FAKE_OAUTH, 'site-x');
    expect(out).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('captures template + timestamps in parse', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [{
          id: 'l1', name: 'tasks', displayName: 'Project Tasks',
          description: 'My tasks',
          createdDateTime: '2026-01-01T00:00:00Z',
          lastModifiedDateTime: '2026-04-01T12:00:00Z',
          list: { template: 'tasks', hidden: false },
        }],
      },
    }));
    const out = await listLists(FAKE_OAUTH, 'site-1');
    expect(out[0]!.template).toBe('tasks');
    expect(out[0]!.description).toBe('My tasks');
    expect(out[0]!.createdDateTime).toBe('2026-01-01T00:00:00Z');
    expect(out[0]!.lastModifiedDateTime).toBe('2026-04-01T12:00:00Z');
  });

  it('returns empty when value missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: {} }));
    expect(await listLists(FAKE_OAUTH, 'site-x')).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// getListSchema — 2 round-trips + 10 column types
// ════════════════════════════════════════════════════════════════════

function setupSchemaMocks(listMeta: any, columns: any[]): void {
  const fetchMock = vi.fn();
  fetchMock
    .mockResolvedValueOnce(makeRes({ body: listMeta }))
    .mockResolvedValueOnce(makeRes({ body: { value: columns } }));
  globalThis.fetch = fetchMock as unknown as typeof fetch;
}

describe('getListSchema — 2 round-trips', () => {
  it('fetches list metadata + columns and returns combined schema', async () => {
    setupSchemaMocks(
      {
        id: 'list-1', name: 'tasks', displayName: 'My Tasks',
        list: { template: 'genericList', hidden: false },
      },
      [
        { id: 'c1', name: 'Title', displayName: 'Title', required: true,
          text: { allowMultipleLines: false, maxLength: 255 } },
      ],
    );

    const schema = await getListSchema(FAKE_OAUTH, 'site-1', 'list-1');
    const calls = (globalThis.fetch as any).mock.calls;

    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toContain('/sites/site-1/lists/list-1?');
    expect(calls[1][0]).toContain('/sites/site-1/lists/list-1/columns');

    expect(schema.site.id).toBe('site-1');
    expect(schema.list.displayName).toBe('My Tasks');
    expect(schema.list.template).toBe('genericList');
    expect(schema.columns).toHaveLength(1);
    expect(schema.columns[0]!.name).toBe('Title');
  });

  it('throws when siteId empty', async () => {
    await expect(getListSchema(FAKE_OAUTH, '', 'list-1')).rejects.toThrow(/siteId is required/);
  });

  it('throws when listId empty', async () => {
    await expect(getListSchema(FAKE_OAUTH, 'site-1', '')).rejects.toThrow(/listId is required/);
  });
});

describe('getListSchema — column type detection', () => {
  it('detects text column with maxLength + allowMultipleLines', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Description', displayName: 'Description',
         text: { allowMultipleLines: true, maxLength: 5000 } }],
    );
    const s = await getListSchema(FAKE_OAUTH, 'site-1', 'list-1');
    const col = s.columns[0]!;
    expect(col.inferredType).toBe('text');
    expect(col.nativeType).toBe('sharepoint:text');
    expect(col.textOptions?.maxLength).toBe(5000);
    expect(col.textOptions?.allowMultipleLines).toBe(true);
  });

  it('detects number column with decimals + min/max', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Quantity', displayName: 'Quantity',
         number: { decimalPlaces: '2', minimum: 0, maximum: 1000 } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('number');
    expect(col.numberOptions?.decimalPlaces).toBe(2);
    expect(col.numberOptions?.minimum).toBe(0);
    expect(col.numberOptions?.maximum).toBe(1000);
  });

  it('handles number with decimalPlaces=automatic → undefined', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Auto', displayName: 'Auto',
         number: { decimalPlaces: 'automatic' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.numberOptions?.decimalPlaces).toBeUndefined();
  });

  it('detects boolean column', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'IsActive', displayName: 'Active', boolean: {} }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('boolean');
    expect(col.nativeType).toBe('sharepoint:boolean');
    expect(col.booleanOptions).toEqual({});
  });

  it('detects dateTime column with format=dateOnly → date', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'DueDate', displayName: 'Due',
         dateTime: { format: 'dateOnly', displayAs: 'standard' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('date');
    expect(col.nativeType).toBe('sharepoint:date');
    expect(col.dateTimeOptions?.format).toBe('dateOnly');
  });

  it('detects dateTime column with format=dateTime', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'CreatedAt', displayName: 'Created',
         dateTime: { format: 'dateTime' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('dateTime');
    expect(col.nativeType).toBe('sharepoint:dateTime');
  });

  it('detects choice column with choices array', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Priority', displayName: 'Priority',
         choice: { choices: ['Low', 'Medium', 'High'], allowTextEntry: false } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('choice');
    expect(col.choiceOptions?.choices).toEqual(['Low', 'Medium', 'High']);
    expect(col.choiceOptions?.allowTextEntry).toBe(false);
  });

  it('filters non-string entries from choice array', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Bad', displayName: 'Bad',
         choice: { choices: ['A', 42, null, 'B'] } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.choiceOptions?.choices).toEqual(['A', 'B']);
  });

  it('detects lookup column with target listId', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'AssignedTo', displayName: 'Assigned',
         lookup: { listId: 'people-list', columnName: 'Name', allowMultipleValues: false } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('lookup');
    expect(col.lookupOptions?.listId).toBe('people-list');
    expect(col.lookupOptions?.columnName).toBe('Name');
  });

  it('detects personOrGroup column', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Owner', displayName: 'Owner',
         personOrGroup: { allowMultipleSelection: true, chooseFromType: 'peopleAndGroups' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('personOrGroup');
    expect(col.personOrGroupOptions?.allowMultipleSelection).toBe(true);
    expect(col.personOrGroupOptions?.chooseFromType).toBe('peopleAndGroups');
  });

  it('detects hyperlink column', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Link', displayName: 'Link',
         hyperlinkOrPicture: { isPicture: false } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('hyperlink');
    expect(col.hyperlinkOptions?.isPicture).toBe(false);
  });

  it('detects currency column with locale', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Price', displayName: 'Price',
         currency: { locale: 'en-US' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('currency');
    expect(col.currencyOptions?.locale).toBe('en-US');
  });

  it('detects calculated column and forces readOnly=true', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Total', displayName: 'Total',
         readOnly: false,  // even if API claims false, we override
         calculated: { formula: '=[Price]*[Qty]', outputType: 'number' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('calculated');
    expect(col.readOnly).toBe(true);
    expect(col.calculatedOptions?.formula).toBe('=[Price]*[Qty]');
    expect(col.calculatedOptions?.outputType).toBe('number');
  });

  it('calculated wins over other type sub-objects (priority order)', async () => {
    // Edge case: API mistakenly populated both `text` AND `calculated`.
    // Calculated should win because output may be text but column is read-only.
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Computed', displayName: 'Computed',
         text: { allowMultipleLines: false },
         calculated: { formula: '=A&B', outputType: 'text' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('calculated');
  });

  it('lookup wins over choice (priority order)', async () => {
    // Lookup with predefined values can sometimes have a choice-like array
    // populated. Lookup should win.
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Cat', displayName: 'Category',
         choice: { choices: ['x'] },
         lookup: { listId: 'cats-list' } }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('lookup');
  });

  it('falls back to text when no type sub-object present', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Mystery', displayName: 'Mystery' }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.inferredType).toBe('text');
    expect(col.nativeType).toBe('sharepoint:text');
    expect(col.textOptions).toEqual({ allowMultipleLines: false, maxLength: undefined });
  });
});

describe('getListSchema — system column filtering', () => {
  it('filters columns where hidden=true AND readOnly=true (system fields)', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [
        { id: 'sys1', name: 'ContentType', displayName: 'Content Type',
          hidden: true, readOnly: true, text: {} },
        { id: 'sys2', name: 'Modified', displayName: 'Modified',
          hidden: false, readOnly: true, dateTime: { format: 'dateTime' } },
        { id: 'usr1', name: 'Title', displayName: 'Title',
          hidden: false, readOnly: false, text: {} },
      ],
    );
    const s = await getListSchema(FAKE_OAUTH, 'site-1', 'list-1');
    expect(s.columns).toHaveLength(2);
    expect(s.columns.map((c) => c.name)).toEqual(['Modified', 'Title']);
  });

  it('keeps all columns when includeSystemColumns=true', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [
        { id: 'sys1', name: 'ContentType', displayName: 'Content Type',
          hidden: true, readOnly: true, text: {} },
        { id: 'usr1', name: 'Title', displayName: 'Title', text: {} },
      ],
    );
    const s = await getListSchema(FAKE_OAUTH, 'site-1', 'list-1', { includeSystemColumns: true });
    expect(s.columns).toHaveLength(2);
  });
});

describe('getListSchema — common column metadata', () => {
  it('captures required + readOnly + hidden + enforceUniqueValues', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'Email', displayName: 'Email',
         required: true, readOnly: false, hidden: false,
         enforceUniqueValues: true, description: 'User email',
         text: {} }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.required).toBe(true);
    expect(col.readOnly).toBe(false);
    expect(col.hidden).toBe(false);
    expect(col.enforceUniqueValues).toBe(true);
    expect(col.description).toBe('User email');
  });

  it('coerces missing flags to false defaults', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'X', displayName: 'X', text: {} }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.required).toBe(false);
    expect(col.readOnly).toBe(false);
    expect(col.hidden).toBe(false);
    expect(col.enforceUniqueValues).toBe(false);
  });

  it('omits empty description', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [{ id: 'c1', name: 'X', displayName: 'X', description: '', text: {} }],
    );
    const col = (await getListSchema(FAKE_OAUTH, 'site-1', 'list-1')).columns[0]!;
    expect(col.description).toBeUndefined();
  });
});

describe('getListSchema — error handling', () => {
  it('propagates list metadata fetch error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 404,
      body: { error: { message: 'List not found' } },
    }));
    await expect(getListSchema(FAKE_OAUTH, 'site-x', 'bad-list'))
      .rejects.toThrow(/List not found/);
  });

  it('propagates columns fetch error', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(makeRes({ body: { id: 'l1', name: 'x', displayName: 'X' } }))
      .mockResolvedValueOnce(makeRes({
        status: 403,
        body: { error: { message: 'Forbidden columns' } },
      }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(getListSchema(FAKE_OAUTH, 'site-1', 'list-1'))
      .rejects.toThrow(/Forbidden columns/);
  });

  it('handles columns response with missing value array', async () => {
    setupSchemaMocks(
      { id: 'l1', name: 'x', displayName: 'X' },
      [],
    );
    const s = await getListSchema(FAKE_OAUTH, 'site-1', 'list-1');
    expect(s.columns).toEqual([]);
  });
});
