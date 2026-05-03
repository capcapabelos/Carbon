// ═══════════════════════════════════════════════════════════════════
// lib/executors/services/hubspot.executor.test.ts — Fase 11.4
//
// Cubre:
//   · CRM core ops (contact/company/deal/ticket): create + update + get
//     happy paths (no singlePage relevant — single-item ops)
//   · getAll/search/getFormSubmissions: singlePage + composite cursor
//   · Engagement v3 migration: create/get/delete/getAll routing por
//     engagementType + association type IDs matrix
//   · Retro-compat: legacy callers (sin singlePage / sin engagementType)
//     siguen sus paths v1 originales
// ═══════════════════════════════════════════════════════════════════

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hubspotExecutor } from './hubspot.executor';

const FAKE_CREDS: any = { accessToken: 'oauth-token-x' };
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
// CRM core single-item ops (create/update/get) — sanity
// ════════════════════════════════════════════════════════════════════

describe('crmCreate — happy path', () => {
  it('contact:create POSTs to /crm/v3/objects/contacts with properties', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://api.hubapi.com/crm/v3/objects/contacts');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body);
      expect(body.properties).toMatchObject({
        email: 'alice@x.com', firstname: 'Alice',
      });
      return makeRes({ body: {
        id: '101',
        properties: { email: 'alice@x.com', firstname: 'Alice' },
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'create',
      parameters: {
        email: 'alice@x.com',
        additionalFields: { firstname: 'Alice' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect((res.data as any).id).toBe('101');
  });

  it('deal:create maps dealName → dealname, stage → dealstage', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.properties).toMatchObject({
        dealname:  'Q4 Renewal',
        dealstage: 'qualified',
        amount:    '50000',
      });
      return makeRes({ body: { id: 'D-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'deal', operation: 'create',
      parameters: {
        dealName: 'Q4 Renewal',
        stage:    'qualified',
        additionalFields: { amount: '50000' },
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('ticket:create maps ticketName → subject, pipelineId/stageId → hs_pipeline*', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.properties).toMatchObject({
        subject:           'Login broken',
        hs_pipeline:       'support',
        hs_pipeline_stage: 'new',
      });
      return makeRes({ body: { id: 'T-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'ticket', operation: 'create',
      parameters: {
        ticketName: 'Login broken',
        pipelineId: 'support',
        stageId:    'new',
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('crmUpdate / crmGet', () => {
  it('contact:update PATCHes /crm/v3/objects/contacts/{id}', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://api.hubapi.com/crm/v3/objects/contacts/101');
      expect(init.method).toBe('PATCH');
      const body = JSON.parse(init.body);
      expect(body.properties).toMatchObject({ firstname: 'Updated' });
      return makeRes({ body: { id: '101', properties: { firstname: 'Updated' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'update',
      parameters: { contactId: '101', updateFields: { firstname: 'Updated' } },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('contact:get GETs by id (uses contactId)', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://api.hubapi.com/crm/v3/objects/contacts/101');
      return makeRes({ body: { id: '101', properties: { email: 'a@b.com' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'contact', operation: 'get',
      parameters: { contactId: '101' },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// crmGetAll — singlePage + composite cursor (Fase 11.4)
// ════════════════════════════════════════════════════════════════════

describe('crmGetAll — handshake singlePage path', () => {
  it('emits meta.pageToken composite cursor when more pages exist', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/objects/contacts?limit=100');
      return makeRes({ body: {
        results: [{ id: '1', properties: { email: 'a@b.com' } }],
        paging: { next: { after: 'cursor-xyz' } },
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'getAll',
      parameters: { singlePage: true, limit: 100 },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.pageToken).toBe(JSON.stringify({ a: 'cursor-xyz', v: 'v3' }));
    expect(res.meta?.total).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('meta.pageToken=null on last page (no paging.next.after)', async () => {
    const fetchMock = vi.fn(async () => makeRes({ body: {
      results: [{ id: '1', properties: {} }],
    } }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'getAll',
      parameters: { singlePage: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.pageToken).toBeNull();
  });

  it('passes after cursor as URL query param', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('after=tok-789');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'contact', operation: 'getAll',
      parameters: { singlePage: true, after: 'tok-789' },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('passes archived=true when set', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('archived=true');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'contact', operation: 'getAll',
      parameters: { singlePage: true, archived: true },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('clamps limit to [1, 100]', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('limit=100');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'contact', operation: 'getAll',
      parameters: { singlePage: true, limit: 99999 },
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('crmGetAll — legacy path retro-compat', () => {
  it('without singlePage: legacy single-call behavior preserved', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('limit=50');
      // Legacy returns RAW response (whatever HubSpot returns), not extracted results.
      return makeRes({ body: { results: [{ id: 'x' }] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'getAll',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    // Legacy: meta.pageToken NOT surfaced
    expect(res.meta?.pageToken).toBeUndefined();
  });
});

// ════════════════════════════════════════════════════════════════════
// crmSearch — singlePage + filterGroups (Fase 11.4 + 11.5 prep)
// ════════════════════════════════════════════════════════════════════

describe('crmSearch — handshake singlePage path', () => {
  it('POSTs /search with query + emits meta.pageToken', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://api.hubapi.com/crm/v3/objects/contacts/search');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body);
      expect(body.query).toBe('alice');
      expect(body.limit).toBe(100);
      return makeRes({ body: {
        results: [{ id: '1', properties: { email: 'alice@x.com' } }],
        paging: { next: { after: 'next-50' } },
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'search',
      parameters: { singlePage: true, searchTerm: 'alice' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
    expect(res.meta?.pageToken).toBe(JSON.stringify({ a: 'next-50', v: 'v3' }));
  });

  it('passes after cursor in body (POST body, not URL query)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.after).toBe('cursor-X');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'contact', operation: 'search',
      parameters: { singlePage: true, searchTerm: 'a', after: 'cursor-X' },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('supports filterGroups (Fase 11.5 opt-in)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.filterGroups).toEqual([
        { filters: [{ propertyName: 'email', operator: 'EQ', value: 'a@b.com' }] },
      ]);
      expect(body.query).toBeUndefined(); // optional when filterGroups set
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'contact', operation: 'search',
      parameters: {
        singlePage: true,
        filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: 'a@b.com' }] }],
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('rejects when neither searchTerm nor filterGroups provided', async () => {
    const res = await hubspotExecutor.execute({
      resource: 'contact', operation: 'search',
      parameters: { singlePage: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/searchTerm/);
  });
});

// ════════════════════════════════════════════════════════════════════
// getFormSubmissions — singlePage cursor (Fase 11.4)
// ════════════════════════════════════════════════════════════════════

describe('getFormSubmissions — handshake singlePage', () => {
  it('hits /form-integrations/v1/submissions/forms/{id} + cursor', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/form-integrations/v1/submissions/forms/form-abc');
      expect(url).toContain('limit=50');
      expect(url).toContain('after=sub-cursor');
      return makeRes({ body: {
        results: [{ submittedAt: 1730000000000 }],
        paging: { next: { after: 'next-page' } },
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'form', operation: 'getSubmissions',
      parameters: {
        singlePage: true, formId: 'form-abc',
        limit: 50, after: 'sub-cursor',
      },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.pageToken).toBe(JSON.stringify({ a: 'next-page', v: 'v3' }));
  });

  it('missing formId → error', async () => {
    const res = await hubspotExecutor.execute({
      resource: 'form', operation: 'getSubmissions',
      parameters: { singlePage: true },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/formId/);
  });
});

// ════════════════════════════════════════════════════════════════════
// Engagement v3 migration (Fase 11.4)
// ════════════════════════════════════════════════════════════════════

describe('createEngagement — v3 path (useV3:true + engagementType)', () => {
  it.each([
    ['NOTE',    'notes'],
    ['CALL',    'calls'],
    ['EMAIL',   'emails'],
    ['MEETING', 'meetings'],
    ['TASK',    'tasks'],
  ])('engagementType=%s routes to /crm/v3/objects/%s', async (type, plural) => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe(`https://api.hubapi.com/crm/v3/objects/${plural}`);
      expect(init.method).toBe('POST');
      return makeRes({ body: { id: 'eng-1', properties: {} } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: type,
        additionalFields: {},
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('builds v3 properties from additionalFields (skips association keys)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.properties).toEqual({
        hs_note_body:  'Hello',
        hs_timestamp:  '2026-04-28T10:00:00Z',
      });
      // contactIds NOT in properties (extracted to associations)
      expect(body.properties.contactIds).toBeUndefined();
      return makeRes({ body: { id: 'note-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: 'NOTE',
        additionalFields: {
          hs_note_body: 'Hello',
          hs_timestamp: '2026-04-28T10:00:00Z',
          contactIds: '12345',
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('builds v3 associations array from CSV contactIds (NOTE → 202)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.associations).toEqual([
        { to: { id: '12345' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] },
        { to: { id: '67890' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] },
      ]);
      return makeRes({ body: { id: 'note-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: 'NOTE',
        additionalFields: { contactIds: '12345,67890' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('builds v3 associations from array input (CALL → CONTACT/COMPANY)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.associations).toEqual([
        { to: { id: 'c1' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 194 }] }, // CALL→contact
        { to: { id: 'co1' }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 182 }] }, // CALL→company
      ]);
      return makeRes({ body: { id: 'call-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: 'CALL',
        additionalFields: { contactIds: ['c1'], companyIds: ['co1'] },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  // Fase 11.6 audit fix — boolean false should pass through to properties
  it('boolean false in additionalFields is preserved as property value', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      // false IS a valid HubSpot bool property value — must NOT be filtered
      expect(body.properties.hs_meeting_outcome_completed).toBe(false);
      expect(body.properties.hs_note_body).toBe('test');
      return makeRes({ body: { id: 'm-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: 'MEETING',
        additionalFields: {
          hs_note_body: 'test',
          hs_meeting_outcome_completed: false,
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('null + empty string in additionalFields are filtered (not bool false)', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.properties).not.toHaveProperty('null_field');
      expect(body.properties).not.toHaveProperty('empty_field');
      expect(body.properties).not.toHaveProperty('undef_field');
      // false + 0 + valid string preserved
      expect(body.properties.bool_false).toBe(false);
      expect(body.properties.zero).toBe(0);
      return makeRes({ body: { id: 'n-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: 'NOTE',
        additionalFields: {
          null_field:  null,
          empty_field: '',
          undef_field: undefined,
          bool_false:  false,
          zero:        0,
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('omits associations array when none provided', async () => {
    const fetchMock = vi.fn(async (_url: string, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.associations).toBeUndefined();
      return makeRes({ body: { id: 'eng-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        useV3: true, engagementType: 'NOTE',
        additionalFields: { hs_note_body: 'x' },
      },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('rejects unknown engagementType', async () => {
    const res = await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: { useV3: true, engagementType: 'BOGUS' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/unknown engagementType/);
  });
});

describe('createEngagement — legacy v1 path (without useV3)', () => {
  it('without useV3 flag: hits /engagements/v1/engagements (preserved)', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://api.hubapi.com/engagements/v1/engagements');
      const body = JSON.parse(init.body);
      expect(body.engagement).toBeDefined();
      expect(body.metadata).toBeDefined();
      expect(body.associations).toBeDefined();
      expect(body.associations.contactIds).toEqual([12345]);
      return makeRes({ body: { engagement: { id: 'eng-1', type: 'NOTE' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'create',
      parameters: {
        engagementType: 'NOTE',
        additionalFields: {
          body: 'Legacy note',
          contactIds: '12345',
        },
      },
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('getEngagement — v3 routing + v1 fallback', () => {
  it('with engagementType: routes to /crm/v3/objects/{plural}/{id}', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://api.hubapi.com/crm/v3/objects/calls/eng-1');
      return makeRes({ body: { id: 'eng-1' } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'get',
      parameters: { engagementId: 'eng-1', engagementType: 'CALL' },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('without engagementType: legacy v1 path /engagements/v1/{id}', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toBe('https://api.hubapi.com/engagements/v1/engagements/eng-1');
      return makeRes({ body: { engagement: { id: 'eng-1' } } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'get',
      parameters: { engagementId: 'eng-1' },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('unknown engagementType: falls through to v1', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/engagements/v1/engagements/');
      return makeRes({ body: {} });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'get',
      parameters: { engagementId: 'eng-1', engagementType: 'BOGUS' },
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('getAllEngagements — v3 singlePage + v1 legacy', () => {
  it('singlePage:true + engagementType=NOTE → v3 /crm/v3/objects/notes', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/crm/v3/objects/notes?limit=100');
      return makeRes({ body: {
        results: [{ id: 'n1' }],
        paging: { next: { after: 'next-cursor' } },
      } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'engagement', operation: 'getAll',
      parameters: { singlePage: true, engagementType: 'NOTE' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.meta?.pageToken).toBe(JSON.stringify({ a: 'next-cursor', v: 'v3' }));
  });

  it('singlePage but missing engagementType: falls through to v1 legacy', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/engagements/v1/engagements/paged');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'getAll',
      parameters: { singlePage: true },
      credentials: FAKE_CREDS,
    } as any);
  });

  it('legacy path (no singlePage) preserved', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/engagements/v1/engagements/paged?limit=50');
      return makeRes({ body: { results: [] } });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'getAll',
      parameters: {},
      credentials: FAKE_CREDS,
    } as any);
  });
});

describe('deleteEngagement — v3 + v1 fallback', () => {
  it('with engagementType: DELETE /crm/v3/objects/{plural}/{id}', async () => {
    const fetchMock = vi.fn(async (url: string, init: any) => {
      expect(url).toBe('https://api.hubapi.com/crm/v3/objects/tasks/eng-9');
      expect(init.method).toBe('DELETE');
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await hubspotExecutor.execute({
      resource: 'engagement', operation: 'delete',
      parameters: { engagementId: 'eng-9', engagementType: 'TASK' },
      credentials: FAKE_CREDS,
    } as any);
    expect(res.success).toBe(true);
  });

  it('without engagementType: legacy v1 DELETE preserved', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/engagements/v1/engagements/eng-9');
      return makeRes({ status: 204 });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await hubspotExecutor.execute({
      resource: 'engagement', operation: 'delete',
      parameters: { engagementId: 'eng-9' },
      credentials: FAKE_CREDS,
    } as any);
  });
});

// ════════════════════════════════════════════════════════════════════
// Descriptor sanity
// ════════════════════════════════════════════════════════════════════

describe('hubspotExecutor — descriptor', () => {
  it('declares 23 handshake-driven ops in defaultContractPerOperation', () => {
    const dc = hubspotExecutor.defaultContractPerOperation!;
    // Spot check: all 4 CRM resources have create=reciprocal, getAll=inbound
    for (const r of ['contact', 'company', 'deal', 'ticket']) {
      expect(dc[`${r}:create`]).toBe('reciprocal');
      expect(dc[`${r}:getAll`]).toBe('inbound');
    }
    expect(dc['engagement:create']).toBe('outbound');
    expect(dc['form:getSubmissions']).toBe('inbound');
  });

  it('supportedContracts includes all 4', () => {
    expect(hubspotExecutor.supportedContracts).toEqual(
      expect.arrayContaining(['governed', 'reciprocal', 'inbound', 'outbound']),
    );
  });
});
