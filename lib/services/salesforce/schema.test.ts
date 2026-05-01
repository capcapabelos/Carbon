// ═══════════════════════════════════════════════════════════════════
// lib/services/salesforce/schema.test.ts — Fase 12.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro). Cubre los 5 helpers públicos + type translation + auth.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  describeSObject,
  getFields,
  getInstanceUrl,
  getPicklistValues,
  getRecordTypes,
  getToken,
  listSObjects,
  salesforceTypeToNativeKey,
  SALESFORCE_API_VERSION,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_OAUTH: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  instanceUrl: 'https://acme.my.salesforce.com',
};

const FAKE_OAUTH_NESTED: ServiceCredentials = {
  oauthTokenData: {
    access_token: 'nested-token-y',
    instance_url: 'https://acme.my.salesforce.com/',  // trailing slash to verify strip
  },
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
// salesforceTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('salesforceTypeToNativeKey', () => {
  it('maps id → reference (record IDs are reference-shape)', () => {
    expect(salesforceTypeToNativeKey('id')).toBe('salesforce:reference');
  });

  it('maps string family', () => {
    expect(salesforceTypeToNativeKey('string')).toBe('salesforce:string');
    expect(salesforceTypeToNativeKey('combobox')).toBe('salesforce:string');
    expect(salesforceTypeToNativeKey('encryptedstring')).toBe('salesforce:string');
    expect(salesforceTypeToNativeKey('anyType')).toBe('salesforce:string');
  });

  it('maps textarea → textLong', () => {
    expect(salesforceTypeToNativeKey('textarea')).toBe('salesforce:textLong');
  });

  it('maps semantic strings (email, url, phone)', () => {
    expect(salesforceTypeToNativeKey('email')).toBe('salesforce:email');
    expect(salesforceTypeToNativeKey('url')).toBe('salesforce:url');
    expect(salesforceTypeToNativeKey('phone')).toBe('salesforce:phone');
  });

  it('maps number family', () => {
    expect(salesforceTypeToNativeKey('int')).toBe('salesforce:number');
    expect(salesforceTypeToNativeKey('long')).toBe('salesforce:number');
    expect(salesforceTypeToNativeKey('double')).toBe('salesforce:number');
  });

  it('preserves currency / percent as semantic numbers', () => {
    expect(salesforceTypeToNativeKey('currency')).toBe('salesforce:currency');
    expect(salesforceTypeToNativeKey('percent')).toBe('salesforce:percent');
  });

  it('maps temporal types', () => {
    expect(salesforceTypeToNativeKey('date')).toBe('salesforce:date');
    expect(salesforceTypeToNativeKey('datetime')).toBe('salesforce:datetime');
    expect(salesforceTypeToNativeKey('time')).toBe('salesforce:time');
  });

  it('maps picklist family', () => {
    expect(salesforceTypeToNativeKey('picklist')).toBe('salesforce:enumeration');
    expect(salesforceTypeToNativeKey('multipicklist')).toBe('salesforce:multipleEnums');
    expect(salesforceTypeToNativeKey('junctionIdList')).toBe('salesforce:multipleEnums');
  });

  it('maps reference (lookup/master-detail)', () => {
    expect(salesforceTypeToNativeKey('reference')).toBe('salesforce:reference');
  });

  it('maps boolean', () => {
    expect(salesforceTypeToNativeKey('boolean')).toBe('salesforce:bool');
  });

  it('maps compound fields', () => {
    expect(salesforceTypeToNativeKey('address')).toBe('salesforce:address');
    expect(salesforceTypeToNativeKey('location')).toBe('salesforce:geolocation');
  });

  it('maps base64-like as base64', () => {
    expect(salesforceTypeToNativeKey('base64')).toBe('salesforce:base64');
    expect(salesforceTypeToNativeKey('byte')).toBe('salesforce:base64');
  });

  it('maps complexvalue → json', () => {
    expect(salesforceTypeToNativeKey('complexvalue')).toBe('salesforce:json');
  });

  it('case-insensitive', () => {
    expect(salesforceTypeToNativeKey('PICKLIST')).toBe('salesforce:enumeration');
    expect(salesforceTypeToNativeKey('DateTime')).toBe('salesforce:datetime');
  });

  it('falls back to string for unknown types', () => {
    expect(salesforceTypeToNativeKey('polymorphic-future-type')).toBe('salesforce:string');
    expect(salesforceTypeToNativeKey('')).toBe('salesforce:string');
    expect(salesforceTypeToNativeKey(undefined as any)).toBe('salesforce:string');
  });
});

// ════════════════════════════════════════════════════════════════════
// getToken / getInstanceUrl — pure
// ════════════════════════════════════════════════════════════════════

describe('getToken', () => {
  it('reads accessToken (canonical OAuth2 path)', () => {
    expect(getToken({ accessToken: 'abc' })).toBe('abc');
  });

  it('falls back to oauthTokenData.access_token', () => {
    expect(getToken({ oauthTokenData: { access_token: 'nested' } })).toBe('nested');
  });

  it('falls back to plain token field', () => {
    expect(getToken({ token: 'plain' })).toBe('plain');
  });

  it('accessToken wins over nested', () => {
    expect(getToken({
      accessToken: 'top',
      oauthTokenData: { access_token: 'nested' },
    })).toBe('top');
  });

  it('returns empty string when no token present', () => {
    expect(getToken({})).toBe('');
  });
});

describe('getInstanceUrl', () => {
  it('reads creds.instanceUrl', () => {
    expect(getInstanceUrl({ instanceUrl: 'https://x.com' })).toBe('https://x.com');
  });

  it('falls back to oauthTokenData.instance_url', () => {
    expect(getInstanceUrl({
      oauthTokenData: { instance_url: 'https://nested.com' },
    })).toBe('https://nested.com');
  });

  it('strips trailing slashes', () => {
    expect(getInstanceUrl({ instanceUrl: 'https://x.com///' })).toBe('https://x.com');
  });

  it('returns empty string when missing', () => {
    expect(getInstanceUrl({})).toBe('');
  });
});

// ════════════════════════════════════════════════════════════════════
// listSObjects — pagination-less list with filters
// ════════════════════════════════════════════════════════════════════

describe('listSObjects', () => {
  it('fetches /sobjects and returns parsed entries (queryable filter default)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Account', label: 'Account', labelPlural: 'Accounts', custom: false,
            queryable: true, createable: true, updateable: true, deletable: true,
            triggerable: true, searchable: true, retrieveable: true, keyPrefix: '001' },
          { name: 'Lead', label: 'Lead', labelPlural: 'Leads', custom: false,
            queryable: true, createable: true, updateable: true, deletable: true,
            triggerable: true, searchable: true, retrieveable: true, keyPrefix: '00Q' },
          { name: 'AggregateResult', label: 'Aggregate Result', labelPlural: 'Aggregate Results',
            custom: false, queryable: false, createable: false, updateable: false,
            deletable: false, triggerable: false, searchable: false, retrieveable: false },
        ],
      },
    }));

    const out = await listSObjects(FAKE_OAUTH);

    const fetched = (globalThis.fetch as any).mock.calls[0];
    expect(fetched[0]).toBe(`https://acme.my.salesforce.com/services/data/${SALESFORCE_API_VERSION}/sobjects`);
    expect(fetched[1].headers.Authorization).toBe('Bearer oauth-token-x');

    expect(out).toHaveLength(2);  // AggregateResult filtered out (queryable=false)
    expect(out.map((s) => s.name)).toEqual(['Account', 'Lead']);
    expect(out[0].keyPrefix).toBe('001');
  });

  it('sorts results by label alphabetically', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Zoo__c', label: 'Zoo', queryable: true },
          { name: 'Apple__c', label: 'Apple', queryable: true },
          { name: 'Mango__c', label: 'Mango', queryable: true },
        ],
      },
    }));

    const out = await listSObjects(FAKE_OAUTH);
    expect(out.map((s) => s.label)).toEqual(['Apple', 'Mango', 'Zoo']);
  });

  it('filters customOnly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Account', custom: false, queryable: true },
          { name: 'My__c',   custom: true,  queryable: true },
        ],
      },
    }));
    const out = await listSObjects(FAKE_OAUTH, { customOnly: true });
    expect(out.map((s) => s.name)).toEqual(['My__c']);
  });

  it('filters standardOnly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Account', custom: false, queryable: true },
          { name: 'My__c',   custom: true,  queryable: true },
        ],
      },
    }));
    const out = await listSObjects(FAKE_OAUTH, { standardOnly: true });
    expect(out.map((s) => s.name)).toEqual(['Account']);
  });

  it('filters createable=true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Account',     queryable: true, createable: true },
          { name: 'View__c',     queryable: true, createable: false },
        ],
      },
    }));
    const out = await listSObjects(FAKE_OAUTH, { createable: true });
    expect(out.map((s) => s.name)).toEqual(['Account']);
  });

  it('filters triggerable=true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Account', queryable: true, triggerable: true },
          { name: 'Static__c', queryable: true, triggerable: false },
        ],
      },
    }));
    const out = await listSObjects(FAKE_OAUTH, { triggerable: true });
    expect(out.map((s) => s.name)).toEqual(['Account']);
  });

  it('opt-out of queryable filter (queryable=false includes all)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        sobjects: [
          { name: 'Account', queryable: true },
          { name: 'NotQueryable__c', queryable: false },
        ],
      },
    }));
    const out = await listSObjects(FAKE_OAUTH, { queryable: false });
    expect(out.map((s) => s.name).sort()).toEqual(['Account', 'NotQueryable__c']);
  });

  it('uses oauthTokenData fallback for token + instance_url', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { sobjects: [] } }));
    await listSObjects(FAKE_OAUTH_NESTED);
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toBe(`https://acme.my.salesforce.com/services/data/${SALESFORCE_API_VERSION}/sobjects`);
    expect(call[1].headers.Authorization).toBe('Bearer nested-token-y');
  });

  it('returns empty array on empty payload', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: {} }));
    expect(await listSObjects(FAKE_OAUTH)).toEqual([]);
  });

  it('throws on missing token', async () => {
    await expect(listSObjects({ instanceUrl: 'https://x.com' }))
      .rejects.toThrow(/missing access token/);
  });

  it('throws on missing instanceUrl', async () => {
    await expect(listSObjects({ accessToken: 'abc' }))
      .rejects.toThrow(/missing instanceUrl/);
  });

  it('throws on API error with parsed message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 401,
      body:   [{ message: 'Session expired or invalid', errorCode: 'INVALID_SESSION_ID' }],
    }));
    await expect(listSObjects(FAKE_OAUTH))
      .rejects.toThrow(/Session expired or invalid/);
  });

  it('throws with generic HTTP message when no body', async () => {
    // status=500 is non-retryable (retryFetch only retries 429/502/503/504)
    // — keeps the test fast.
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ status: 500, body: {} }));
    await expect(listSObjects(FAKE_OAUTH)).rejects.toThrow(/HTTP 500/);
  });
});

// ════════════════════════════════════════════════════════════════════
// describeSObject — full describe parsing
// ════════════════════════════════════════════════════════════════════

describe('describeSObject', () => {
  it('fetches /sobjects/{name}/describe and parses fields + recordTypes', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name:        'Account',
        label:       'Account',
        labelPlural: 'Accounts',
        custom:      false,
        fields: [
          { name: 'Id', label: 'Account ID', type: 'id',
            createable: false, updateable: false, calculated: false, nillable: false },
          { name: 'Name', label: 'Name', type: 'string',
            createable: true, updateable: true, calculated: false, nillable: false, length: 255 },
          { name: 'AnnualRevenue', label: 'Annual Revenue', type: 'currency',
            createable: true, updateable: true, calculated: false, nillable: true,
            precision: 18, scale: 0 },
          { name: 'Type', label: 'Type', type: 'picklist',
            createable: true, updateable: true, calculated: false, nillable: true,
            picklistValues: [
              { value: 'Customer',  label: 'Customer',  active: true,  defaultValue: false },
              { value: 'Prospect',  label: 'Prospect',  active: true,  defaultValue: true },
              { value: 'Inactive',  label: 'Inactive',  active: false, defaultValue: false },
            ],
            restrictedPicklist: true },
          { name: 'AccountSource__c', label: 'Source', type: 'string',
            createable: true, updateable: true, calculated: false, nillable: true, custom: true },
          { name: 'TotalSpend__c', label: 'Total Spend', type: 'currency',
            createable: false, updateable: false, calculated: true, nillable: true, custom: true },
          { name: 'OwnerId', label: 'Owner ID', type: 'reference',
            createable: true, updateable: true, calculated: false, nillable: false,
            referenceTo: ['User', 'Group'], relationshipName: 'Owner' },
        ],
        recordTypeInfos: [
          { recordTypeId: '012000000000000AAA', name: 'Master',         developerName: 'Master',
            available: true,  master: true,  defaultRecordTypeMapping: false },
          { recordTypeId: '012XX0000004CYZIA2', name: 'Standard Account', developerName: 'Standard',
            available: true,  master: false, defaultRecordTypeMapping: true  },
          { recordTypeId: '012XX0000004CZZIA2', name: 'VIP Account',      developerName: 'VIP',
            available: true,  master: false, defaultRecordTypeMapping: false },
          { recordTypeId: '012XX0000004CAAIA2', name: 'Hidden RT',         developerName: 'Hidden',
            available: false, master: false, defaultRecordTypeMapping: false },
        ],
      },
    }));

    const desc = await describeSObject(FAKE_OAUTH, 'Account');

    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toBe(
      `https://acme.my.salesforce.com/services/data/${SALESFORCE_API_VERSION}/sobjects/Account/describe`,
    );

    expect(desc.name).toBe('Account');
    expect(desc.fields).toHaveLength(7);

    const id = desc.fields.find((f) => f.name === 'Id')!;
    expect(id.nativeType).toBe('salesforce:reference');
    expect(id.writable).toBe(false);  // !createable && !updateable

    const name = desc.fields.find((f) => f.name === 'Name')!;
    expect(name.nativeType).toBe('salesforce:string');
    expect(name.writable).toBe(true);
    expect(name.length).toBe(255);

    const revenue = desc.fields.find((f) => f.name === 'AnnualRevenue')!;
    expect(revenue.nativeType).toBe('salesforce:currency');
    expect(revenue.precision).toBe(18);

    const typePick = desc.fields.find((f) => f.name === 'Type')!;
    expect(typePick.nativeType).toBe('salesforce:enumeration');
    expect(typePick.picklistValues).toHaveLength(3);
    expect(typePick.picklistValues![1]).toEqual({
      value: 'Prospect', label: 'Prospect', active: true, defaultValue: true,
    });
    expect(typePick.restrictedPicklist).toBe(true);

    const formula = desc.fields.find((f) => f.name === 'TotalSpend__c')!;
    expect(formula.calculated).toBe(true);
    expect(formula.writable).toBe(false);  // formula always read-only
    expect(formula.custom).toBe(true);

    const owner = desc.fields.find((f) => f.name === 'OwnerId')!;
    expect(owner.nativeType).toBe('salesforce:reference');
    expect(owner.referenceTo).toEqual(['User', 'Group']);
    expect(owner.relationshipName).toBe('Owner');

    expect(desc.recordTypeInfos).toHaveLength(4);  // describe returns ALL; getRecordTypes filters
    expect(desc.raw).toBeDefined();
  });

  it('encodes sObject name in URL (custom objects with special chars)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { name: 'My__c', fields: [], recordTypeInfos: [] },
    }));
    await describeSObject(FAKE_OAUTH, 'My__c');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('/sobjects/My__c/describe');
  });

  it('throws when sObjectName is empty', async () => {
    await expect(describeSObject(FAKE_OAUTH, '')).rejects.toThrow(/sObjectName is required/);
  });

  it('parses defaultValue when null/string/number/bool', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name: 'X',
        fields: [
          { name: 'A', type: 'string',  defaultValue: 'foo' },
          { name: 'B', type: 'int',     defaultValue: 42 },
          { name: 'C', type: 'boolean', defaultValue: false },
          { name: 'D', type: 'string',  defaultValue: null },
          { name: 'E', type: 'string'  /* no defaultValue */ },
          { name: 'F', type: 'string',  defaultValue: { complex: true } /* skip — not primitive */ },
        ],
        recordTypeInfos: [],
      },
    }));
    const desc = await describeSObject(FAKE_OAUTH, 'X');
    expect(desc.fields[0].defaultValue).toBe('foo');
    expect(desc.fields[1].defaultValue).toBe(42);
    expect(desc.fields[2].defaultValue).toBe(false);
    expect(desc.fields[3].defaultValue).toBeNull();
    expect(desc.fields[4].defaultValue).toBeUndefined();
    expect(desc.fields[5].defaultValue).toBeUndefined();  // complex object not preserved
  });

  it('prefers inlineHelpText over description for description field', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name: 'X',
        fields: [
          { name: 'A', type: 'string', inlineHelpText: 'inline help', description: 'desc' },
          { name: 'B', type: 'string', description: 'just desc' },
          { name: 'C', type: 'string' },
        ],
        recordTypeInfos: [],
      },
    }));
    const desc = await describeSObject(FAKE_OAUTH, 'X');
    expect(desc.fields[0].description).toBe('inline help');
    expect(desc.fields[1].description).toBe('just desc');
    expect(desc.fields[2].description).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// getFields — convenience wrapper
// ════════════════════════════════════════════════════════════════════

describe('getFields', () => {
  it('returns just the fields array from describe', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name:   'Lead',
        fields: [
          { name: 'Email', type: 'email', createable: true, updateable: true },
          { name: 'Phone', type: 'phone', createable: true, updateable: true },
        ],
        recordTypeInfos: [],
      },
    }));
    const fields = await getFields(FAKE_OAUTH, 'Lead');
    expect(fields).toHaveLength(2);
    expect(fields[0].nativeType).toBe('salesforce:email');
    expect(fields[1].nativeType).toBe('salesforce:phone');
  });
});

// ════════════════════════════════════════════════════════════════════
// getRecordTypes — filters master + non-available
// ════════════════════════════════════════════════════════════════════

describe('getRecordTypes', () => {
  it('filters master and non-available record types', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name:   'Opportunity',
        fields: [],
        recordTypeInfos: [
          { recordTypeId: 'M', name: 'Master',     developerName: 'Master',
            master: true,  available: true,  defaultRecordTypeMapping: false },
          { recordTypeId: 'A', name: 'New Biz',    developerName: 'NewBiz',
            master: false, available: true,  defaultRecordTypeMapping: true  },
          { recordTypeId: 'B', name: 'Renewal',    developerName: 'Renewal',
            master: false, available: true,  defaultRecordTypeMapping: false },
          { recordTypeId: 'C', name: 'Forbidden',  developerName: 'Forbidden',
            master: false, available: false, defaultRecordTypeMapping: false },
        ],
      },
    }));
    const rts = await getRecordTypes(FAKE_OAUTH, 'Opportunity');
    expect(rts.map((r) => r.developerName)).toEqual(['NewBiz', 'Renewal']);
  });

  it('returns empty when sObject has no record types', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { name: 'Account', fields: [], recordTypeInfos: [] },
    }));
    expect(await getRecordTypes(FAKE_OAUTH, 'Account')).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// getPicklistValues
// ════════════════════════════════════════════════════════════════════

describe('getPicklistValues', () => {
  it('extracts picklist values for a picklist field', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name: 'Lead',
        fields: [
          { name: 'Status', type: 'picklist',
            picklistValues: [
              { value: 'Open',   label: 'Open',         active: true,  defaultValue: true  },
              { value: 'Closed', label: 'Closed - Won', active: true,  defaultValue: false },
            ] },
          { name: 'Email', type: 'email' },
        ],
        recordTypeInfos: [],
      },
    }));
    const opts = await getPicklistValues(FAKE_OAUTH, 'Lead', 'Status');
    expect(opts).toHaveLength(2);
    expect(opts[0]).toEqual({ value: 'Open', label: 'Open', active: true, defaultValue: true });
  });

  it('works for multipicklist', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name: 'Lead',
        fields: [
          { name: 'Tags__c', type: 'multipicklist',
            picklistValues: [
              { value: 'A', label: 'A', active: true, defaultValue: false },
            ] },
        ],
        recordTypeInfos: [],
      },
    }));
    const opts = await getPicklistValues(FAKE_OAUTH, 'Lead', 'Tags__c');
    expect(opts).toHaveLength(1);
  });

  it('throws when fieldName missing', async () => {
    await expect(getPicklistValues(FAKE_OAUTH, 'Lead', ''))
      .rejects.toThrow(/fieldName is required/);
  });

  it('throws when field not found', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { name: 'Lead', fields: [{ name: 'Email', type: 'email' }], recordTypeInfos: [] },
    }));
    await expect(getPicklistValues(FAKE_OAUTH, 'Lead', 'Status'))
      .rejects.toThrow(/'Status' not found on sObject 'Lead'/);
  });

  it('throws when field is not a picklist', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name: 'Lead',
        fields: [{ name: 'Email', type: 'email' }],
        recordTypeInfos: [],
      },
    }));
    await expect(getPicklistValues(FAKE_OAUTH, 'Lead', 'Email'))
      .rejects.toThrow(/type 'email', not picklist\/multipicklist/);
  });

  it('returns empty array when picklist has no values defined', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        name: 'X',
        fields: [{ name: 'P', type: 'picklist' /* no picklistValues */ }],
        recordTypeInfos: [],
      },
    }));
    expect(await getPicklistValues(FAKE_OAUTH, 'X', 'P')).toEqual([]);
  });
});
