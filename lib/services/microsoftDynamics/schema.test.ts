// ═══════════════════════════════════════════════════════════════════
// lib/services/microsoftDynamics/schema.test.ts — Fase 13.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro). Cubre los 4 helpers públicos + type translation + auth.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DATAVERSE_API_VERSION,
  dataverseTypeToNativeKey,
  describeEntity,
  getAttributes,
  getBaseUrl,
  getOptionSetValues,
  getToken,
  listEntityDefinitions,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_OAUTH: ServiceCredentials = {
  accessToken: 'oauth-token-x',
  instanceUrl: 'https://acme.crm.dynamics.com',
};

const FAKE_NESTED: ServiceCredentials = {
  oauthTokenData: { access_token: 'nested-token-y' },
  url: 'https://acme.crm.dynamics.com/',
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
// dataverseTypeToNativeKey — pure
// ════════════════════════════════════════════════════════════════════

describe('dataverseTypeToNativeKey', () => {
  it('maps String + Format=Email → email', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'String', format: 'Email' }))
      .toBe('dynamics:email');
  });

  it('maps String + Format=Url → url', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'String', format: 'Url' }))
      .toBe('dynamics:url');
  });

  it('maps String + Format=Phone → phone', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'String', format: 'Phone' }))
      .toBe('dynamics:phone');
  });

  it('maps String + Format=TextArea → textLong', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'String', format: 'TextArea' }))
      .toBe('dynamics:textLong');
  });

  it('maps plain String (no format) → string', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'String' })).toBe('dynamics:string');
  });

  it('maps Memo → textLong', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Memo' })).toBe('dynamics:textLong');
  });

  it('maps integer family', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Integer' })).toBe('dynamics:integer');
    expect(dataverseTypeToNativeKey({ attributeType: 'BigInt' })).toBe('dynamics:integer');
  });

  it('maps decimal / double / money preserved separately', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Decimal' })).toBe('dynamics:decimal');
    expect(dataverseTypeToNativeKey({ attributeType: 'Double' })).toBe('dynamics:double');
    expect(dataverseTypeToNativeKey({ attributeType: 'Money' })).toBe('dynamics:money');
  });

  it('maps Boolean', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Boolean' })).toBe('dynamics:boolean');
  });

  it('maps DateTime + DateOnly → date, regular → datetime', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'DateTime', dateTimeBehavior: 'DateOnly' }))
      .toBe('dynamics:date');
    expect(dataverseTypeToNativeKey({ attributeType: 'DateTime', dateTimeBehavior: 'UserLocal' }))
      .toBe('dynamics:datetime');
    expect(dataverseTypeToNativeKey({ attributeType: 'DateTime' }))
      .toBe('dynamics:datetime');
  });

  it('maps Picklist / State / Status → enumeration', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Picklist' })).toBe('dynamics:enumeration');
    expect(dataverseTypeToNativeKey({ attributeType: 'State' })).toBe('dynamics:enumeration');
    expect(dataverseTypeToNativeKey({ attributeType: 'Status' })).toBe('dynamics:enumeration');
  });

  it('maps Virtual + MultiSelectPicklistType → multipleEnums', () => {
    expect(dataverseTypeToNativeKey({
      attributeType: 'Virtual', attributeTypeName: 'MultiSelectPicklistType',
    })).toBe('dynamics:multipleEnums');
  });

  it('maps Virtual + ImageType / FileType → binary', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Virtual', attributeTypeName: 'ImageType' }))
      .toBe('dynamics:binary');
    expect(dataverseTypeToNativeKey({ attributeType: 'Virtual', attributeTypeName: 'FileType' }))
      .toBe('dynamics:binary');
  });

  it('maps Virtual unknown → json (defensive fallback)', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Virtual', attributeTypeName: 'WeirdType' }))
      .toBe('dynamics:json');
  });

  it('maps Lookup / Customer / Owner → lookup (polymorphic preserved via Targets)', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Lookup' })).toBe('dynamics:lookup');
    expect(dataverseTypeToNativeKey({ attributeType: 'Customer' })).toBe('dynamics:lookup');
    expect(dataverseTypeToNativeKey({ attributeType: 'Owner' })).toBe('dynamics:lookup');
  });

  it('maps Uniqueidentifier → guid', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'Uniqueidentifier' })).toBe('dynamics:guid');
  });

  it('maps PartyList / CalendarRules → json', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'PartyList' })).toBe('dynamics:json');
    expect(dataverseTypeToNativeKey({ attributeType: 'CalendarRules' })).toBe('dynamics:json');
  });

  it('case-insensitive', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'PICKLIST' })).toBe('dynamics:enumeration');
    expect(dataverseTypeToNativeKey({ attributeType: 'memo' })).toBe('dynamics:textLong');
  });

  it('falls back to string for unknown types', () => {
    expect(dataverseTypeToNativeKey({ attributeType: 'AnyType' })).toBe('dynamics:string');
    expect(dataverseTypeToNativeKey({ attributeType: '' })).toBe('dynamics:string');
  });
});

// ════════════════════════════════════════════════════════════════════
// getToken / getBaseUrl — pure
// ════════════════════════════════════════════════════════════════════

describe('getToken', () => {
  it('reads accessToken (canonical OAuth2)', () => {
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

describe('getBaseUrl', () => {
  it('reads instanceUrl + appends /api/data/v9.2', () => {
    expect(getBaseUrl({ instanceUrl: 'https://acme.crm.dynamics.com' }))
      .toBe('https://acme.crm.dynamics.com/api/data/v9.2');
  });

  it('falls back to creds.url', () => {
    expect(getBaseUrl({ url: 'https://contoso.crm4.dynamics.com' }))
      .toBe('https://contoso.crm4.dynamics.com/api/data/v9.2');
  });

  it('strips trailing slashes before appending', () => {
    expect(getBaseUrl({ instanceUrl: 'https://acme.crm.dynamics.com///' }))
      .toBe('https://acme.crm.dynamics.com/api/data/v9.2');
  });

  it('respects URL that already includes /api/data/', () => {
    expect(getBaseUrl({ instanceUrl: 'https://acme.crm.dynamics.com/api/data/v9.0' }))
      .toBe('https://acme.crm.dynamics.com/api/data/v9.0');
  });

  it('returns empty string when missing', () => {
    expect(getBaseUrl({})).toBe('');
  });
});

// ════════════════════════════════════════════════════════════════════
// listEntityDefinitions
// ════════════════════════════════════════════════════════════════════

describe('listEntityDefinitions', () => {
  it('fetches /EntityDefinitions and parses entities (advancedFindOnly default)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'account', EntitySetName: 'accounts',
            DisplayName: { UserLocalizedLabel: { Label: 'Account' } },
            DisplayCollectionName: { UserLocalizedLabel: { Label: 'Accounts' } },
            IsCustomEntity: false, IsActivity: false,
            IsValidForAdvancedFind: true,
            PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name' },
          { LogicalName: 'contact', EntitySetName: 'contacts',
            DisplayName: { UserLocalizedLabel: { Label: 'Contact' } },
            IsCustomEntity: false, IsActivity: false,
            IsValidForAdvancedFind: true,
            PrimaryIdAttribute: 'contactid' },
          { LogicalName: 'audit', EntitySetName: 'audits',
            DisplayName: { UserLocalizedLabel: { Label: 'Audit' } },
            IsCustomEntity: false, IsActivity: false,
            IsValidForAdvancedFind: false,  // skipea por default
            PrimaryIdAttribute: 'auditid' },
        ],
      },
    }));

    const out = await listEntityDefinitions(FAKE_OAUTH);

    const fetched = (globalThis.fetch as any).mock.calls[0];
    expect(fetched[0]).toContain('/api/data/v9.2/EntityDefinitions?$select=');
    expect(fetched[1].headers.Authorization).toBe('Bearer oauth-token-x');
    expect(fetched[1].headers['OData-Version']).toBe('4.0');

    expect(out).toHaveLength(2);  // audit filtered out
    expect(out.map((e) => e.logicalName)).toEqual(['account', 'contact']);
    expect(out[0].entitySetName).toBe('accounts');
    expect(out[0].primaryIdAttribute).toBe('accountid');
    expect(out[0].primaryNameAttribute).toBe('name');
  });

  it('opt-out of advancedFindOnly includes audit/system tables', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'account', EntitySetName: 'accounts',
            DisplayName: { UserLocalizedLabel: { Label: 'Account' } },
            IsCustomEntity: false, IsValidForAdvancedFind: true,
            PrimaryIdAttribute: 'accountid' },
          { LogicalName: 'audit', EntitySetName: 'audits',
            DisplayName: { UserLocalizedLabel: { Label: 'Audit' } },
            IsCustomEntity: false, IsValidForAdvancedFind: false,
            PrimaryIdAttribute: 'auditid' },
        ],
      },
    }));
    const out = await listEntityDefinitions(FAKE_OAUTH, { advancedFindOnly: false });
    expect(out).toHaveLength(2);
  });

  it('filters customOnly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'account', EntitySetName: 'accounts', IsCustomEntity: false, IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Account' } }, PrimaryIdAttribute: 'accountid' },
          { LogicalName: 'new_project', EntitySetName: 'new_projects', IsCustomEntity: true, IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Project' } }, PrimaryIdAttribute: 'new_projectid' },
        ],
      },
    }));
    const out = await listEntityDefinitions(FAKE_OAUTH, { customOnly: true });
    expect(out.map((e) => e.logicalName)).toEqual(['new_project']);
  });

  it('filters activityOnly', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'account', EntitySetName: 'accounts', IsActivity: false, IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Account' } }, PrimaryIdAttribute: 'accountid' },
          { LogicalName: 'task', EntitySetName: 'tasks', IsActivity: true, IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Task' } }, PrimaryIdAttribute: 'activityid' },
        ],
      },
    }));
    const out = await listEntityDefinitions(FAKE_OAUTH, { activityOnly: true });
    expect(out.map((e) => e.logicalName)).toEqual(['task']);
  });

  it('filters excludeActivity', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'account', EntitySetName: 'accounts', IsActivity: false, IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Account' } }, PrimaryIdAttribute: 'accountid' },
          { LogicalName: 'task', EntitySetName: 'tasks', IsActivity: true, IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Task' } }, PrimaryIdAttribute: 'activityid' },
        ],
      },
    }));
    const out = await listEntityDefinitions(FAKE_OAUTH, { excludeActivity: true });
    expect(out.map((e) => e.logicalName)).toEqual(['account']);
  });

  it('sorts results by display name alphabetically', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'zebra', EntitySetName: 'zebras', IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Zebra' } }, PrimaryIdAttribute: 'zebraid' },
          { LogicalName: 'alpha', EntitySetName: 'alphas', IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Alpha' } }, PrimaryIdAttribute: 'alphaid' },
          { LogicalName: 'mango', EntitySetName: 'mangos', IsValidForAdvancedFind: true,
            DisplayName: { UserLocalizedLabel: { Label: 'Mango' } }, PrimaryIdAttribute: 'mangoid' },
        ],
      },
    }));
    const out = await listEntityDefinitions(FAKE_OAUTH);
    expect(out.map((e) => e.displayName)).toEqual(['Alpha', 'Mango', 'Zebra']);
  });

  it('uses oauthTokenData fallback for token + creds.url for instance', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ body: { value: [] } }));
    await listEntityDefinitions(FAKE_NESTED);
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain('https://acme.crm.dynamics.com/api/data/v9.2/EntityDefinitions');
    expect(call[1].headers.Authorization).toBe('Bearer nested-token-y');
  });

  it('handles missing DisplayName gracefully (uses logicalName)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        value: [
          { LogicalName: 'naked', EntitySetName: 'nakeds', IsValidForAdvancedFind: true,
            PrimaryIdAttribute: 'nakedid' },
        ],
      },
    }));
    const out = await listEntityDefinitions(FAKE_OAUTH);
    expect(out[0].displayName).toBe('naked');
  });

  it('throws on missing token', async () => {
    await expect(listEntityDefinitions({ instanceUrl: 'https://x.com' }))
      .rejects.toThrow(/missing access token/);
  });

  it('throws on missing instanceUrl', async () => {
    await expect(listEntityDefinitions({ accessToken: 'abc' }))
      .rejects.toThrow(/missing instanceUrl/);
  });

  it('throws on API error with parsed error.message', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      status: 401,
      body:   { error: { code: '0x80060888', message: 'Authentication failed' } },
    }));
    await expect(listEntityDefinitions(FAKE_OAUTH))
      .rejects.toThrow(/Authentication failed/);
  });

  it('throws with HTTP fallback when no body', async () => {
    // Use 500 (non-retryable) to keep test fast.
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({ status: 500, body: {} }));
    await expect(listEntityDefinitions(FAKE_OAUTH)).rejects.toThrow(/HTTP 500/);
  });
});

// ════════════════════════════════════════════════════════════════════
// describeEntity
// ════════════════════════════════════════════════════════════════════

describe('describeEntity', () => {
  it('fetches /EntityDefinitions(LogicalName=X)?$expand=Attributes and parses', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        LogicalName: 'account',
        EntitySetName: 'accounts',
        SchemaName: 'Account',
        DisplayName: { UserLocalizedLabel: { Label: 'Account' } },
        DisplayCollectionName: { UserLocalizedLabel: { Label: 'Accounts' } },
        IsCustomEntity: false,
        IsActivity: false,
        PrimaryIdAttribute: 'accountid',
        PrimaryNameAttribute: 'name',
        Attributes: [
          { LogicalName: 'accountid', AttributeType: 'Uniqueidentifier',
            DisplayName: { UserLocalizedLabel: { Label: 'Account ID' } },
            IsValidForCreate: false, IsValidForUpdate: false, IsValidForRead: true,
            IsLogical: false, RequiredLevel: { Value: 'SystemRequired' } },
          { LogicalName: 'name', AttributeType: 'String', Format: 'Text',
            DisplayName: { UserLocalizedLabel: { Label: 'Account Name' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true,
            IsLogical: false, RequiredLevel: { Value: 'ApplicationRequired' },
            MaxLength: 160 },
          { LogicalName: 'emailaddress1', AttributeType: 'String', Format: 'Email',
            DisplayName: { UserLocalizedLabel: { Label: 'Email' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true,
            IsLogical: false, RequiredLevel: { Value: 'None' } },
          { LogicalName: 'revenue', AttributeType: 'Money',
            DisplayName: { UserLocalizedLabel: { Label: 'Annual Revenue' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true,
            IsLogical: false, Precision: 2 },
          { LogicalName: 'fullname', AttributeType: 'String',
            DisplayName: { UserLocalizedLabel: { Label: 'Full Name' } },
            IsLogical: true,  // computed field
            IsValidForCreate: false, IsValidForUpdate: false, IsValidForRead: true },
          { LogicalName: 'primarycontactid', AttributeType: 'Lookup',
            DisplayName: { UserLocalizedLabel: { Label: 'Primary Contact' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true,
            IsLogical: false, Targets: ['contact'] },
          { LogicalName: 'ownerid', AttributeType: 'Owner',
            DisplayName: { UserLocalizedLabel: { Label: 'Owner' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true,
            IsLogical: false, Targets: ['systemuser', 'team'] },
        ],
      },
    }));

    const desc = await describeEntity(FAKE_OAUTH, 'account');

    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain(
      "/EntityDefinitions(LogicalName='account')?$expand=",
    );

    expect(desc.entity.logicalName).toBe('account');
    expect(desc.entity.entitySetName).toBe('accounts');
    expect(desc.entity.primaryIdAttribute).toBe('accountid');
    expect(desc.attributes).toHaveLength(7);

    const id = desc.attributes.find((a) => a.logicalName === 'accountid')!;
    expect(id.nativeType).toBe('dynamics:guid');
    expect(id.writable).toBe(false);  // !create && !update

    const name = desc.attributes.find((a) => a.logicalName === 'name')!;
    expect(name.nativeType).toBe('dynamics:string');
    expect(name.writable).toBe(true);
    expect(name.requiredLevel).toBe('ApplicationRequired');
    expect(name.maxLength).toBe(160);

    const email = desc.attributes.find((a) => a.logicalName === 'emailaddress1')!;
    expect(email.nativeType).toBe('dynamics:email');

    const revenue = desc.attributes.find((a) => a.logicalName === 'revenue')!;
    expect(revenue.nativeType).toBe('dynamics:money');
    expect(revenue.precision).toBe(2);

    const fullname = desc.attributes.find((a) => a.logicalName === 'fullname')!;
    expect(fullname.isLogical).toBe(true);
    expect(fullname.writable).toBe(false);  // logical attributes are always read-only

    const lookup = desc.attributes.find((a) => a.logicalName === 'primarycontactid')!;
    expect(lookup.nativeType).toBe('dynamics:lookup');
    expect(lookup.targets).toEqual(['contact']);

    const owner = desc.attributes.find((a) => a.logicalName === 'ownerid')!;
    expect(owner.targets).toEqual(['systemuser', 'team']);  // polymorphic

    expect(desc.raw).toBeDefined();
  });

  it('encodes logicalName in URL', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: { LogicalName: 'new_project', EntitySetName: 'new_projects',
              DisplayName: { UserLocalizedLabel: { Label: 'Project' } },
              PrimaryIdAttribute: 'new_projectid', Attributes: [] },
    }));
    await describeEntity(FAKE_OAUTH, 'new_project');
    const call = (globalThis.fetch as any).mock.calls[0];
    expect(call[0]).toContain("/EntityDefinitions(LogicalName='new_project')");
  });

  it('throws when logicalName is empty', async () => {
    await expect(describeEntity(FAKE_OAUTH, ''))
      .rejects.toThrow(/logicalName is required/);
  });

  it('parses AttributeTypeName as object {Value} or string', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        LogicalName: 'x', EntitySetName: 'xs',
        DisplayName: { UserLocalizedLabel: { Label: 'X' } },
        PrimaryIdAttribute: 'xid',
        Attributes: [
          { LogicalName: 'tags', AttributeType: 'Virtual',
            AttributeTypeName: { Value: 'MultiSelectPicklistType' },
            DisplayName: { UserLocalizedLabel: { Label: 'Tags' } },
            IsValidForCreate: true, IsValidForUpdate: true,
            IsValidForRead: true, IsLogical: false },
          { LogicalName: 'avatar', AttributeType: 'Virtual',
            AttributeTypeName: 'ImageType',  // plain string variant
            DisplayName: { UserLocalizedLabel: { Label: 'Avatar' } },
            IsValidForCreate: false, IsValidForUpdate: false,
            IsValidForRead: true, IsLogical: false },
        ],
      },
    }));
    const desc = await describeEntity(FAKE_OAUTH, 'x');
    expect(desc.attributes[0].nativeType).toBe('dynamics:multipleEnums');
    expect(desc.attributes[1].nativeType).toBe('dynamics:binary');
  });

  it('parses DateTimeBehavior as object {Value} or string', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        LogicalName: 'x', EntitySetName: 'xs',
        DisplayName: { UserLocalizedLabel: { Label: 'X' } },
        PrimaryIdAttribute: 'xid',
        Attributes: [
          { LogicalName: 'birthdate', AttributeType: 'DateTime',
            DateTimeBehavior: { Value: 'DateOnly' },
            DisplayName: { UserLocalizedLabel: { Label: 'Birthdate' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true, IsLogical: false },
        ],
      },
    }));
    const desc = await describeEntity(FAKE_OAUTH, 'x');
    expect(desc.attributes[0].nativeType).toBe('dynamics:date');
  });

  it('hydrates option sets for picklist attributes (concurrency-bounded)', async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (url: string) => {
      callCount++;
      // Option set fetches use `Microsoft.Dynamics.CRM.<Cast>` casting in URL.
      if (url.includes('Microsoft.Dynamics.CRM.')) {
        return makeRes({
          body: {
            OptionSet: {
              Options: [
                { Value: 1, Label: { UserLocalizedLabel: { Label: 'Hot' } } },
                { Value: 2, Label: { UserLocalizedLabel: { Label: 'Warm' } } },
                { Value: 3, Label: { UserLocalizedLabel: { Label: 'Cold' } } },
              ],
            },
          },
        });
      }
      // First call — entity describe with picklist attribute (no Options inline)
      return makeRes({
        body: {
          LogicalName: 'lead', EntitySetName: 'leads',
          DisplayName: { UserLocalizedLabel: { Label: 'Lead' } },
          PrimaryIdAttribute: 'leadid',
          Attributes: [
            { LogicalName: 'leadqualitycode', AttributeType: 'Picklist',
              DisplayName: { UserLocalizedLabel: { Label: 'Lead Quality' } },
              IsValidForCreate: true, IsValidForUpdate: true,
              IsValidForRead: true, IsLogical: false },
          ],
        },
      });
    }) as unknown as typeof fetch;

    const desc = await describeEntity(FAKE_OAUTH, 'lead');
    expect(callCount).toBe(2);  // 1 describe + 1 option set fetch
    const attr = desc.attributes[0];
    expect(attr.options).toHaveLength(3);
    expect(attr.options![0]).toEqual({ value: 1, label: 'Hot' });
  });

  it('skips option set hydration when attribute already has options inline', async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      return makeRes({
        body: {
          LogicalName: 'x', EntitySetName: 'xs',
          DisplayName: { UserLocalizedLabel: { Label: 'X' } },
          PrimaryIdAttribute: 'xid',
          Attributes: [],
        },
      });
    });
    await describeEntity(FAKE_OAUTH, 'x');
    expect(callCount).toBe(1);  // no extra fetches
  });
});

// ════════════════════════════════════════════════════════════════════
// getAttributes — convenience wrapper
// ════════════════════════════════════════════════════════════════════

describe('getAttributes', () => {
  it('returns just the attributes array from describeEntity', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        LogicalName: 'contact', EntitySetName: 'contacts',
        DisplayName: { UserLocalizedLabel: { Label: 'Contact' } },
        PrimaryIdAttribute: 'contactid',
        Attributes: [
          { LogicalName: 'firstname', AttributeType: 'String',
            DisplayName: { UserLocalizedLabel: { Label: 'First Name' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true, IsLogical: false },
          { LogicalName: 'emailaddress1', AttributeType: 'String', Format: 'Email',
            DisplayName: { UserLocalizedLabel: { Label: 'Email' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true, IsLogical: false },
        ],
      },
    }));
    const attrs = await getAttributes(FAKE_OAUTH, 'contact');
    expect(attrs).toHaveLength(2);
    expect(attrs[0].nativeType).toBe('dynamics:string');
    expect(attrs[1].nativeType).toBe('dynamics:email');
  });
});

// ════════════════════════════════════════════════════════════════════
// getOptionSetValues
// ════════════════════════════════════════════════════════════════════

describe('getOptionSetValues', () => {
  it('returns picklist options after describe + hydration', async () => {
    globalThis.fetch = vi.fn(async (url: string) => {
      if (url.includes('Microsoft.Dynamics.CRM.')) {
        return makeRes({
          body: {
            OptionSet: {
              Options: [
                { Value: 1, Label: { UserLocalizedLabel: { Label: 'Hot' } } },
                { Value: 2, Label: { UserLocalizedLabel: { Label: 'Cold' } } },
              ],
            },
          },
        });
      }
      return makeRes({
        body: {
          LogicalName: 'lead', EntitySetName: 'leads',
          DisplayName: { UserLocalizedLabel: { Label: 'Lead' } },
          PrimaryIdAttribute: 'leadid',
          Attributes: [
            { LogicalName: 'leadqualitycode', AttributeType: 'Picklist',
              DisplayName: { UserLocalizedLabel: { Label: 'Quality' } },
              IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true, IsLogical: false },
          ],
        },
      });
    }) as unknown as typeof fetch;
    const opts = await getOptionSetValues(FAKE_OAUTH, 'lead', 'leadqualitycode');
    expect(opts).toHaveLength(2);
    expect(opts[0]).toEqual({ value: 1, label: 'Hot' });
  });

  it('throws when attrLogicalName missing', async () => {
    await expect(getOptionSetValues(FAKE_OAUTH, 'lead', ''))
      .rejects.toThrow(/attrLogicalName is required/);
  });

  it('throws when attribute not found', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        LogicalName: 'lead', EntitySetName: 'leads',
        DisplayName: { UserLocalizedLabel: { Label: 'Lead' } },
        PrimaryIdAttribute: 'leadid',
        Attributes: [
          { LogicalName: 'firstname', AttributeType: 'String',
            DisplayName: { UserLocalizedLabel: { Label: 'First Name' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true, IsLogical: false },
        ],
      },
    }));
    await expect(getOptionSetValues(FAKE_OAUTH, 'lead', 'nonexistent'))
      .rejects.toThrow(/'nonexistent' not found on entity 'lead'/);
  });

  it('throws when attribute is not enum-shaped', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(makeRes({
      body: {
        LogicalName: 'lead', EntitySetName: 'leads',
        DisplayName: { UserLocalizedLabel: { Label: 'Lead' } },
        PrimaryIdAttribute: 'leadid',
        Attributes: [
          { LogicalName: 'firstname', AttributeType: 'String',
            DisplayName: { UserLocalizedLabel: { Label: 'First Name' } },
            IsValidForCreate: true, IsValidForUpdate: true, IsValidForRead: true, IsLogical: false },
        ],
      },
    }));
    await expect(getOptionSetValues(FAKE_OAUTH, 'lead', 'firstname'))
      .rejects.toThrow(/type 'String', not picklist/);
  });
});

// ════════════════════════════════════════════════════════════════════
// API_VERSION exported
// ════════════════════════════════════════════════════════════════════

describe('DATAVERSE_API_VERSION', () => {
  it('exposes v9.2', () => {
    expect(DATAVERSE_API_VERSION).toBe('v9.2');
  });
});
