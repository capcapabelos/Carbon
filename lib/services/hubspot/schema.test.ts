// ═══════════════════════════════════════════════════════════════════
// lib/services/hubspot/schema.test.ts — Fase 11.1
//
// Mockea `globalThis.fetch` (que es lo que `retryFetch` invoca por
// dentro) para cubrir los 4 helpers + type translation + auth.
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getProperties,
  getPipelines,
  getToken,
  hubspotTypeToNativeKey,
  listForms,
  listObjectTypes,
  objectTypeToHubspotPath,
} from './schema';
import type { ServiceCredentials } from '@/lib/services/credentials';

const FAKE_OAUTH:   ServiceCredentials = { accessToken: 'oauth-token-x' };
const FAKE_APPTOKEN: ServiceCredentials = { appToken:   'pat-na1-aaa' };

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
// listObjectTypes — static
// ════════════════════════════════════════════════════════════════════

describe('listObjectTypes', () => {
  it('returns the 6 supported resources', () => {
    const ots = listObjectTypes();
    expect(ots).toHaveLength(6);
    expect(ots.map((o) => o.id)).toEqual([
      'contact', 'company', 'deal', 'ticket', 'engagement', 'form',
    ]);
  });

  it('every entry has id + plural + label', () => {
    for (const o of listObjectTypes()) {
      expect(o.id).toBeTruthy();
      expect(o.plural).toBeTruthy();
      expect(o.label).toBeTruthy();
    }
  });

  it('returns defensive copy (not the same array reference)', () => {
    const a = listObjectTypes();
    const b = listObjectTypes();
    expect(a).not.toBe(b);
    a[0].label = 'Mutated';
    expect(listObjectTypes()[0].label).toBe('Contact');
  });
});

// ════════════════════════════════════════════════════════════════════
// objectTypeToHubspotPath
// ════════════════════════════════════════════════════════════════════

describe('objectTypeToHubspotPath', () => {
  it.each([
    ['contact',    'contacts'],
    ['company',    'companies'],
    ['deal',       'deals'],
    ['ticket',     'tickets'],
    ['engagement', 'notes'],   // engagement → notes baseline (Fase 11.0 decision)
    ['form',       'forms'],
  ])('%s → %s', (singular, plural) => {
    expect(objectTypeToHubspotPath(singular)).toBe(plural);
  });

  it('throws on unknown objectType', () => {
    expect(() => objectTypeToHubspotPath('product')).toThrow(/unknown objectType/);
    expect(() => objectTypeToHubspotPath('')).toThrow(/unknown objectType/);
  });
});

// ════════════════════════════════════════════════════════════════════
// hubspotTypeToNativeKey — type×fieldType matrix
// ════════════════════════════════════════════════════════════════════

describe('hubspotTypeToNativeKey', () => {
  // String family
  it.each([
    ['string', 'text',        'hubspot:string'],
    ['string', 'textarea',    'hubspot:string'],
    ['string', 'phonenumber', 'hubspot:phone'],
    ['string', 'html',        'hubspot:html'],
    ['string', undefined,     'hubspot:string'],
    ['STRING', 'TEXT',        'hubspot:string'],   // case-insensitive
  ])('string + %s → %s', (type, ft, expected) => {
    expect(hubspotTypeToNativeKey(type, ft as any)).toBe(expected);
  });

  // Number family
  it.each([
    ['number', 'number',         'hubspot:number'],
    ['number', 'currency',       'hubspot:currency'],
    ['number', 'currencyhubspot','hubspot:currency'],
    ['number', undefined,        'hubspot:number'],
  ])('number + %s → %s', (type, ft, expected) => {
    expect(hubspotTypeToNativeKey(type, ft as any)).toBe(expected);
  });

  // Modern unified types
  it('currency_number → :currency', () => {
    expect(hubspotTypeToNativeKey('currency_number')).toBe('hubspot:currency');
  });

  it('phone_number → :phone (regardless of fieldType)', () => {
    expect(hubspotTypeToNativeKey('phone_number')).toBe('hubspot:phone');
    expect(hubspotTypeToNativeKey('phone_number', 'text')).toBe('hubspot:phone');
  });

  // Enumeration family
  it.each([
    ['enumeration', 'select',          'hubspot:enumeration'],
    ['enumeration', 'radio',           'hubspot:enumeration'],
    ['enumeration', 'checkbox',        'hubspot:multipleEnums'],
    ['enumeration', 'booleancheckbox', 'hubspot:bool'],
    ['enumeration', undefined,         'hubspot:enumeration'],
  ])('enumeration + %s → %s', (type, ft, expected) => {
    expect(hubspotTypeToNativeKey(type, ft as any)).toBe(expected);
  });

  // Other types
  it.each([
    ['date',               undefined, 'hubspot:date'],
    ['datetime',           undefined, 'hubspot:datetime'],
    ['bool',               undefined, 'hubspot:bool'],
    ['json',               undefined, 'hubspot:json'],
    ['object_coordinates', undefined, 'hubspot:objectCoordinates'],
  ])('%s → %s', (type, ft, expected) => {
    expect(hubspotTypeToNativeKey(type, ft as any)).toBe(expected);
  });

  it('unknown type defaults to :string (defensive)', () => {
    expect(hubspotTypeToNativeKey('composite_field')).toBe('hubspot:string');
    expect(hubspotTypeToNativeKey('calculation_score')).toBe('hubspot:string');
    expect(hubspotTypeToNativeKey('')).toBe('hubspot:string');
  });
});

// ════════════════════════════════════════════════════════════════════
// getToken — credential resolution
// ════════════════════════════════════════════════════════════════════

describe('getToken', () => {
  it('reads accessToken (OAuth2 path)', () => {
    expect(getToken({ accessToken: 'oauth-x' })).toBe('oauth-x');
  });

  it('reads appToken (Private App path)', () => {
    expect(getToken({ appToken: 'pat-na1-yyy' })).toBe('pat-na1-yyy');
  });

  it('accessToken takes precedence over appToken', () => {
    expect(getToken({ accessToken: 'oauth-x', appToken: 'pat-na1-yyy' })).toBe('oauth-x');
  });

  it('falls back to generic token', () => {
    expect(getToken({ token: 'generic-z' })).toBe('generic-z');
  });

  it('returns "" when no token present', () => {
    expect(getToken({})).toBe('');
    expect(getToken({ apiKey: 'legacy' })).toBe(''); // apiKey legacy NOT supported
  });
});

// ════════════════════════════════════════════════════════════════════
// getProperties — discover schema per objectType
// ════════════════════════════════════════════════════════════════════

describe('getProperties', () => {
  it('returns [] when objectType is empty', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await getProperties(FAKE_OAUTH, '')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws for "form" (use listForms instead)', async () => {
    await expect(getProperties(FAKE_OAUTH, 'form')).rejects.toThrow(/no properties/);
  });

  it('happy path: parses contact properties with type translation', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/properties/contacts');
      expect(url).toContain('archived=false');
      return makeRes({ body: { results: [
        {
          name: 'email',     label: 'Email',     type: 'string', fieldType: 'text',
          groupName: 'contactinformation',
        },
        {
          name: 'phone',     label: 'Phone',     type: 'string', fieldType: 'phonenumber',
        },
        {
          name: 'lifecyclestage', label: 'Lifecycle Stage', type: 'enumeration', fieldType: 'select',
          options: [
            { value: 'lead',          label: 'Lead',          displayOrder: 0 },
            { value: 'opportunity',   label: 'Opportunity',   displayOrder: 1 },
            { value: 'customer',      label: 'Customer',      displayOrder: 2 },
          ],
        },
        {
          name: 'createdate', label: 'Created', type: 'datetime', fieldType: 'date',
          calculated: true, hubspotDefined: true,
        },
      ] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const props = await getProperties(FAKE_OAUTH, 'contact');
    expect(props).toHaveLength(4);
    expect(props[0]).toMatchObject({
      name: 'email', label: 'Email',
      type: 'string', fieldType: 'text', nativeType: 'hubspot:string',
      groupName: 'contactinformation',
    });
    expect(props[1].nativeType).toBe('hubspot:phone');
    expect(props[2]).toMatchObject({
      nativeType: 'hubspot:enumeration',
      options: [
        { value: 'lead',          label: 'Lead',          displayOrder: 0 },
        { value: 'opportunity',   label: 'Opportunity',   displayOrder: 1 },
        { value: 'customer',      label: 'Customer',      displayOrder: 2 },
      ],
    });
    expect(props[3]).toMatchObject({
      nativeType: 'hubspot:datetime',
      calculated: true, hubspotDefined: true,
    });
  });

  it('passes archived=true when opts.includeArchived', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('archived=true');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getProperties(FAKE_OAUTH, 'contact', { includeArchived: true });
  });

  it('throws on API failure with human-readable message', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 401,
      body: { message: 'Authentication credentials not found' },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(getProperties(FAKE_OAUTH, 'contact')).rejects.toThrow(
      /HubSpot API: Authentication credentials not found/,
    );
  });

  it('sets Authorization Bearer header (OAuth2 + AppToken both work)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer oauth-token-x');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getProperties(FAKE_OAUTH, 'contact');

    const fetchMock2 = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer pat-na1-aaa');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock2 as unknown as typeof fetch;
    await getProperties(FAKE_APPTOKEN, 'contact');
  });

  it('encodes objectType plural in path', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/properties/companies');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getProperties(FAKE_OAUTH, 'company');
  });

  it('engagement maps to /crm/v3/properties/notes (baseline)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/properties/notes');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await getProperties(FAKE_OAUTH, 'engagement');
  });

  it('handles missing/null fields defensively', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: { results: [
      { /* completely empty property */ },
      { name: 'partial', /* missing label/type/fieldType */ },
    ] } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const props = await getProperties(FAKE_OAUTH, 'contact');
    expect(props).toHaveLength(2);
    expect(props[0]).toMatchObject({
      name: '', label: '',
      type: 'string', fieldType: 'text',
      nativeType: 'hubspot:string',
    });
    expect(props[1].name).toBe('partial');
  });

  it('omits options array when property has no enum values', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: { results: [
      { name: 'firstname', label: 'First Name', type: 'string', fieldType: 'text' },
    ] } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const props = await getProperties(FAKE_OAUTH, 'contact');
    expect(props[0].options).toBeUndefined();
  });

  it('returns [] when results array missing', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {} }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await getProperties(FAKE_OAUTH, 'contact')).toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════
// getPipelines — deal/ticket only
// ════════════════════════════════════════════════════════════════════

describe('getPipelines', () => {
  it('throws for non-deal/ticket objectType', async () => {
    await expect(getPipelines(FAKE_OAUTH, 'contact')).rejects.toThrow(
      /only 'deal' and 'ticket'/,
    );
    await expect(getPipelines(FAKE_OAUTH, 'company')).rejects.toThrow(
      /only 'deal' and 'ticket'/,
    );
    await expect(getPipelines(FAKE_OAUTH, 'engagement')).rejects.toThrow(
      /only 'deal' and 'ticket'/,
    );
  });

  it('happy path: deal pipelines + stages sorted by displayOrder', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/pipelines/deals');
      return makeRes({ body: { results: [
        {
          id: 'default', label: 'Sales Pipeline',
          stages: [
            { id: 'closedwon',     label: 'Closed Won',     displayOrder: 5 },
            { id: 'qualifiedtobuy', label: 'Qualified',     displayOrder: 1 },
            { id: 'appointmentscheduled', label: 'Meeting', displayOrder: 0 },
            { id: 'closedlost',    label: 'Closed Lost',    displayOrder: 6 },
          ],
        },
      ] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const pipelines = await getPipelines(FAKE_OAUTH, 'deal');
    expect(pipelines).toHaveLength(1);
    expect(pipelines[0].id).toBe('default');
    expect(pipelines[0].stages.map((s) => s.id)).toEqual([
      'appointmentscheduled', 'qualifiedtobuy', 'closedwon', 'closedlost',
    ]);
  });

  it('happy path: ticket pipelines hits /tickets path', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/pipelines/tickets');
      return makeRes({ body: { results: [
        { id: 'support', label: 'Support', stages: [{ id: 'new', label: 'New' }] },
      ] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const pipelines = await getPipelines(FAKE_OAUTH, 'ticket');
    expect(pipelines[0].label).toBe('Support');
  });

  it('handles missing stages defensively', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: { results: [
      { id: 'p1', label: 'P1' /* no stages */ },
    ] } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const pipelines = await getPipelines(FAKE_OAUTH, 'deal');
    expect(pipelines[0].stages).toEqual([]);
  });

  it('returns [] when results array missing', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {} }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await getPipelines(FAKE_OAUTH, 'deal')).toEqual([]);
  });

  it('throws on API failure', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 403,
      body: { message: 'Insufficient permission' },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(getPipelines(FAKE_OAUTH, 'deal')).rejects.toThrow(
      /Insufficient permission/,
    );
  });
});

// ════════════════════════════════════════════════════════════════════
// listForms — pagination via after cursor
// ════════════════════════════════════════════════════════════════════

describe('listForms', () => {
  it('hits /marketing/v3/forms with archived=false default', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('https://api.hubapi.com/marketing/v3/forms');
      expect(url).toContain('archived=false');
      expect(url).toContain('limit=100');
      return makeRes({ body: { results: [
        {
          id: 'form-1', name: 'Newsletter Signup',
          createdAt: '2026-04-01T00:00:00Z',
          formType:  'newsletter',
        },
      ] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const forms = await listForms(FAKE_OAUTH);
    expect(forms).toEqual([{
      id: 'form-1', name: 'Newsletter Signup',
      createdAt: '2026-04-01T00:00:00Z',
      updatedAt: undefined,
      formType:  'newsletter',
      archived:  false,
    }]);
  });

  it('paginates via paging.next.after', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      calls++;
      if (calls === 1) {
        return makeRes({ body: {
          results: [{ id: 'f1', name: 'A' }],
          paging:  { next: { after: 'cursor-1' } },
        } });
      }
      if (calls === 2) {
        expect(url).toContain('after=cursor-1');
        return makeRes({ body: {
          results: [{ id: 'f2', name: 'B' }],
          paging:  { next: { after: 'cursor-2' } },
        } });
      }
      expect(url).toContain('after=cursor-2');
      return makeRes({ body: { results: [{ id: 'f3', name: 'C' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const forms = await listForms(FAKE_OAUTH);
    expect(forms.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('passes archived=true when opts.includeArchived', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('archived=true');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listForms(FAKE_OAUTH, { includeArchived: true });
  });

  it('clamps pageSize to [1, 100]', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('limit=100');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listForms(FAKE_OAUTH, { pageSize: 999999 });

    const fetchMock2 = vi.fn(async (url: string) => {
      expect(url).toContain('limit=1');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock2 as unknown as typeof fetch;
    await listForms(FAKE_OAUTH, { pageSize: 0 });
  });

  it('throws on API failure', async () => {
    const fetchMock = vi.fn(async () => makeRes({
      status: 401,
      body: { message: 'Authentication credentials not found' },
    }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await expect(listForms(FAKE_OAUTH)).rejects.toThrow(/Authentication/);
  });

  it('sets Authorization Bearer with appToken', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer pat-na1-aaa');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await listForms(FAKE_APPTOKEN);
  });

  it('returns [] when results missing', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {} }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    expect(await listForms(FAKE_OAUTH)).toEqual([]);
  });
});
