// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/hubspot.test.ts — Fase 11.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  HUBSPOT_OPERATIONS_PER_RESOURCE,
  HUBSPOT_RESOURCES,
  hubspotLocators,
  hubspotUIAdapter,
  validateHubspotBody,
} from './hubspot';
import type {
  HubSpotSchemaData,
  HandshakeDraft,
  OutboundBinding,
} from '@/lib/handshake/types';
import { hubspotHandshakeAdapter } from '@/lib/handshake/adapters/hubspot';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('hubspotUIAdapter: auto-registration', () => {
  it('registers under service key "hubspot" on import', () => {
    expect(tryGetUIAdapter('hubspot')).toBe(hubspotUIAdapter);
  });

  it('getUIAdapter("hubspot") returns the same adapter instance', () => {
    expect(getUIAdapter('hubspot')).toBe(hubspotUIAdapter);
  });

  it('adapter has displayName "HubSpot"', () => {
    expect(hubspotUIAdapter.displayName).toBe('HubSpot');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('hubspotUIAdapter: supported* introspection', () => {
  it('supportedResources returns the 6 supported resources', () => {
    expect(hubspotUIAdapter.supportedResources()).toEqual([
      'contact', 'company', 'deal', 'ticket', 'engagement', 'form',
    ]);
  });

  it.each([
    ['contact',    ['create', 'update', 'get', 'getAll', 'search']],
    ['company',    ['create', 'update', 'get', 'getAll', 'search']],
    ['deal',       ['create', 'update', 'get', 'getAll', 'search']],
    ['ticket',     ['create', 'update', 'get', 'getAll']],
    ['engagement', ['create', 'get', 'getAll']],
    ['form',       ['getSubmissions']],
  ])('supportedOperations(%s) → %j', (resource, ops) => {
    expect(hubspotUIAdapter.supportedOperations(resource)).toEqual(ops);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(hubspotUIAdapter.supportedOperations('product')).toEqual([]);
  });

  it('HUBSPOT_RESOURCES has length 6, HUBSPOT_OPERATIONS_PER_RESOURCE matches', () => {
    expect(HUBSPOT_RESOURCES).toHaveLength(6);
    let total = 0;
    for (const r of HUBSPOT_RESOURCES) {
      total += (HUBSPOT_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(23);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('hubspotUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(hubspotUIAdapter.actionProfile('product', 'create')).toBeNull();
  });

  it('returns null for governed/unsupported operations', () => {
    expect(hubspotUIAdapter.actionProfile('contact', 'delete')).toBeNull();
    expect(hubspotUIAdapter.actionProfile('ticket', 'search')).toBeNull(); // ticket has no search
    expect(hubspotUIAdapter.actionProfile('engagement', 'update')).toBeNull();
    expect(hubspotUIAdapter.actionProfile('form', 'get')).toBeNull();
  });

  it('contact:create returns reciprocal + none', () => {
    const p = hubspotUIAdapter.actionProfile('contact', 'create');
    expect(p).toMatchObject({
      service: 'hubspot', resource: 'contact', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toEqual(['id', 'createdAt', 'updatedAt', 'archived']);
  });

  it('engagement:get hasOutbound:true (Fase 11.4 — engagementType binding)', () => {
    const p = hubspotUIAdapter.actionProfile('engagement', 'get');
    expect(p?.hasOutbound).toBe(true);
  });

  it('form:getSubmissions: inbound batch + insertOnly', () => {
    const p = hubspotUIAdapter.actionProfile('form', 'getSubmissions');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('hubspotUIAdapter: parity with backend HandshakeServiceAdapter', () => {
  // Generate all valid (resource, operation) tuples from HUBSPOT_OPERATIONS_PER_RESOURCE
  const tuples: Array<[string, string]> = [];
  for (const r of HUBSPOT_RESOURCES) {
    for (const op of HUBSPOT_OPERATIONS_PER_RESOURCE[r]!) {
      tuples.push([r, op]);
    }
  }

  it.each(tuples)('%s:%s — contract / identity / batch flags match backend', (resource, op) => {
    const ui = hubspotUIAdapter.actionProfile(resource, op)!;
    const be = hubspotHandshakeAdapter.actionProfile(resource, op);
    expect(ui.contract).toBe(be.contract);
    expect(ui.needsIdentity).toBe(be.needsIdentity);
    expect(ui.identityKind).toBe(be.identityKind);
    expect(ui.hasOutbound).toBe(be.hasOutbound);
    expect(ui.hasInbound).toBe(be.hasInbound);
    expect(ui.batchInbound).toBe(be.batchInbound);
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — shape
// ──────────────────────────────────────────────────────────────────

describe('hubspotLocators: shape', () => {
  it('exposes 2 locators: objectType + formId', () => {
    expect(hubspotLocators).toHaveLength(2);
    expect(hubspotLocators.map((l) => l.id)).toEqual(['objectType', 'formId']);
  });

  it('objectType is root, formId depends on objectType', () => {
    expect(hubspotLocators[0].parentLocatorId).toBeUndefined();
    expect(hubspotLocators[1].parentLocatorId).toBe('objectType');
  });

  it('every locator has label and placeholder', () => {
    for (const loc of hubspotLocators) {
      expect(loc.label).toBeTruthy();
      expect(loc.placeholder).toBeTruthy();
    }
  });

  it('adapter exposes locators on the contract', () => {
    expect(hubspotUIAdapter.locators).toBe(hubspotLocators);
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — buildFetchUrl
// ──────────────────────────────────────────────────────────────────

describe('hubspotLocators: buildFetchUrl', () => {
  const objType = hubspotLocators[0];
  const formId  = hubspotLocators[1];

  it('objectType URL embeds credentialId', () => {
    expect(objType.buildFetchUrl({ credentialId: 'cred-1', parentValues: {} }))
      .toBe('/api/services/hubspot/objectTypes?credentialId=cred-1');
  });

  it('objectType URL encodes credentialId', () => {
    expect(objType.buildFetchUrl({ credentialId: 'cred with space', parentValues: {} }))
      .toBe('/api/services/hubspot/objectTypes?credentialId=cred%20with%20space');
  });

  it('formId returns null when objectType !== "form"', () => {
    expect(formId.buildFetchUrl({
      credentialId: 'c', parentValues: { objectType: 'contact' },
    })).toBeNull();
    expect(formId.buildFetchUrl({
      credentialId: 'c', parentValues: { objectType: 'deal' },
    })).toBeNull();
    expect(formId.buildFetchUrl({
      credentialId: 'c', parentValues: {},
    })).toBeNull();
  });

  it('formId fetches when objectType=form', () => {
    expect(formId.buildFetchUrl({
      credentialId: 'c-1', parentValues: { objectType: 'form' },
    })).toBe('/api/services/hubspot/forms?credentialId=c-1');
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators — parseResponse
// ──────────────────────────────────────────────────────────────────

describe('hubspotLocators: parseResponse', () => {
  const objType = hubspotLocators[0];
  const formId  = hubspotLocators[1];

  it('objectType parses success envelope into options', () => {
    const opts = objType.parseResponse({
      success: true,
      objectTypes: [
        { id: 'contact', plural: 'contacts', label: 'Contact' },
        { id: 'deal',    plural: 'deals',    label: 'Deal' },
      ],
    });
    expect(opts).toEqual([
      { value: 'contact', label: 'Contact' },
      { value: 'deal',    label: 'Deal' },
    ]);
  });

  it('objectType throws on success=false', () => {
    expect(() => objType.parseResponse({ success: false, error: 'denied' }))
      .toThrow('denied');
  });

  it('objectType throws on missing array', () => {
    expect(() => objType.parseResponse({ success: true }))
      .toThrow(/missing 'objectTypes' array/);
  });

  it('formId surfaces formType in label', () => {
    const opts = formId.parseResponse({
      success: true,
      forms: [
        { id: 'f-1', name: 'Newsletter Signup',  formType: 'NEWSLETTER' },
        { id: 'f-2', name: 'Contact Sales',      formType: 'CONTACT_LEAD' },
        { id: 'f-3', name: 'Plain' },
      ],
    });
    expect(opts).toEqual([
      { value: 'f-1', label: 'Newsletter Signup · newsletter' },
      { value: 'f-2', label: 'Contact Sales · contact lead' },
      { value: 'f-3', label: 'Plain' },
    ]);
  });

  it('formId throws on null response', () => {
    expect(() => formId.parseResponse(null)).toThrow(/Empty response/);
  });
});

// ──────────────────────────────────────────────────────────────────
// React slots
// ──────────────────────────────────────────────────────────────────

describe('hubspotUIAdapter: React slots', () => {
  it('exposes FieldDescriptor', () => {
    expect(typeof hubspotUIAdapter.FieldDescriptor).toBe('function');
  });

  it('exposes NativeTypeConfig (enum dropdown + json textarea)', () => {
    expect(typeof hubspotUIAdapter.NativeTypeConfig).toBe('function');
  });

  it('does NOT expose ResourceLocator (uses declarative locators)', () => {
    expect(hubspotUIAdapter.ResourceLocator).toBeUndefined();
  });

  it('exposes validateBody', () => {
    expect(typeof hubspotUIAdapter.validateBody).toBe('function');
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 11.5 (9 rules)
// ──────────────────────────────────────────────────────────────────

function makeOutbound(
  serviceField: string,
  opts: { source?: OutboundBinding['source']; id?: string } = {},
): OutboundBinding {
  return {
    id:                opts.id ?? `ob_${serviceField}`,
    handshakeId:       'hs_test',
    serviceField,
    serviceNativeType: `hubspot:${serviceField === 'engagementType' ? 'engagementType' : 'string'}`,
    required:          false,
    source:            opts.source ?? { kind: 'static', value: '', literalType: 'String' },
    sortOrder:         0,
  };
}

const DEFAULT_CONTACT_SCHEMA: HubSpotSchemaData = {
  objectType: 'contact',
  properties: [
    { name: 'email',          label: 'Email',          type: 'string',      fieldType: 'text',
      nativeType: 'hubspot:string' },
    { name: 'firstname',      label: 'First Name',     type: 'string',      fieldType: 'text',
      nativeType: 'hubspot:string' },
    { name: 'lifecyclestage', label: 'Lifecycle Stage', type: 'enumeration', fieldType: 'select',
      nativeType: 'hubspot:enumeration',
      options: [
        { value: 'lead',     label: 'Lead' },
        { value: 'customer', label: 'Customer' },
      ] },
    { name: 'hs_lifecyclestage_lead_date', label: 'Lead Date', type: 'datetime', fieldType: 'date',
      nativeType: 'hubspot:datetime', calculated: true, hubspotDefined: true },
  ],
};

const DEAL_SCHEMA: HubSpotSchemaData = {
  objectType: 'deal',
  properties: [
    { name: 'dealname',  label: 'Deal Name', type: 'string', fieldType: 'text',
      nativeType: 'hubspot:string' },
    { name: 'dealstage', label: 'Stage',     type: 'enumeration', fieldType: 'select',
      nativeType: 'hubspot:enumeration',
      options: [
        { value: 'qualified',   label: 'Qualified' },
        { value: 'closedwon',   label: 'Closed Won' },
        { value: 'closedlost',  label: 'Closed Lost' },
      ] },
  ],
  pipelines: [
    {
      id: 'default', label: 'Sales Pipeline',
      stages: [
        { id: 'qualified',  label: 'Qualified',  displayOrder: 0 },
        { id: 'closedwon',  label: 'Closed Won', displayOrder: 1 },
        { id: 'closedlost', label: 'Closed Lost', displayOrder: 2 },
      ],
    },
    {
      id: 'enterprise', label: 'Enterprise Pipeline',
      stages: [
        { id: 'discovery', label: 'Discovery', displayOrder: 0 },
        { id: 'proposal',  label: 'Proposal',  displayOrder: 1 },
      ],
    },
  ],
};

const TICKET_SCHEMA: HubSpotSchemaData = {
  objectType: 'ticket',
  properties: [],
  pipelines: [
    {
      id: 'support', label: 'Support',
      stages: [
        { id: 'new',      label: 'New' },
        { id: 'pending',  label: 'Pending' },
        { id: 'resolved', label: 'Resolved' },
      ],
    },
  ],
};

function makeDraft(overrides: {
  resource?:   string;
  operation?:  string;
  identity?:   HandshakeDraft['identity'];
  outbound?:   OutboundBinding[];
  schemaData?: HubSpotSchemaData | null;
} = {}): HandshakeDraft {
  const schema = overrides.schemaData === null
    ? null
    : overrides.schemaData ?? DEFAULT_CONTACT_SCHEMA;

  return {
    actionTypeId: 'at-1',
    workspaceId:  'ws-1',
    objectTypeId: 'ot-1',
    contract:    'reciprocal',
    service:     'hubspot',
    resource:    overrides.resource ?? 'contact',
    operation:   overrides.operation ?? 'create',
    identity:    overrides.identity ?? { kind: 'none' },
    outbound:    overrides.outbound ?? [],
    inbound:     [],
    policies:    {},
    serviceSchemaSnapshot: {
      service:      'hubspot',
      version:      'v3',
      discoveredAt: '2026-04-28T00:00:00Z',
      serviceData:  schema as any,
    },
  };
}

// ── Out-of-scope operations ────────────────────────────────────────

describe('validateHubspotBody — out of scope', () => {
  it('returns [] for governed operations', () => {
    expect(validateHubspotBody(makeDraft({ operation: 'delete' }))).toEqual([]);
  });
});

// ── Rule 1: Required field per resource (create) ───────────────────

describe('validateHubspotBody — required fields per create', () => {
  it('contact:create without email → ERROR', () => {
    const draft = makeDraft({ resource: 'contact', operation: 'create', outbound: [] });
    const errors = validateHubspotBody(draft).filter((i) => i.severity === 'error');
    expect(errors.some((e) => e.message.includes('email'))).toBe(true);
  });

  it('contact:create with email → no required-field error', () => {
    const draft = makeDraft({
      resource: 'contact', operation: 'create',
      outbound: [makeOutbound('email')],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.code === 'missing_required_outbound',
    );
    expect(errors).toEqual([]);
  });

  it('company:create requires name', () => {
    const draft = makeDraft({
      resource: 'company', operation: 'create',
      schemaData: { objectType: 'company', properties: [] },
      outbound: [],
    });
    const errors = validateHubspotBody(draft).filter((i) => i.severity === 'error');
    expect(errors.some((e) => e.message.includes("'name'"))).toBe(true);
  });

  it('deal:create requires dealName + stage (both errors when missing)', () => {
    const draft = makeDraft({
      resource: 'deal', operation: 'create',
      schemaData: DEAL_SCHEMA,
      outbound: [],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.code === 'missing_required_outbound',
    );
    expect(errors.length).toBeGreaterThanOrEqual(2);
    const messages = errors.map((e) => e.message).join('|');
    expect(messages).toContain('dealName');
    expect(messages).toContain('stage');
  });

  it('ticket:create requires ticketName + pipelineId + stageId', () => {
    const draft = makeDraft({
      resource: 'ticket', operation: 'create',
      schemaData: TICKET_SCHEMA,
      outbound: [],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.code === 'missing_required_outbound',
    );
    const messages = errors.map((e) => e.message).join('|');
    expect(messages).toContain('ticketName');
    expect(messages).toContain('pipelineId');
    expect(messages).toContain('stageId');
  });
});

// ── Rule 2: engagement:create engagementType ───────────────────────

describe('validateHubspotBody — engagement:create engagementType', () => {
  it('without engagementType → ERROR', () => {
    const draft = makeDraft({
      resource: 'engagement', operation: 'create',
      schemaData: { objectType: 'engagement', properties: [] },
      outbound: [makeOutbound('hs_note_body')],
    });
    const errors = validateHubspotBody(draft).filter((i) => i.severity === 'error');
    expect(errors.some((e) => e.message.includes('engagementType'))).toBe(true);
  });

  it('with engagementType → no engagementType error', () => {
    const draft = makeDraft({
      resource: 'engagement', operation: 'create',
      schemaData: { objectType: 'engagement', properties: [] },
      outbound: [makeOutbound('engagementType'), makeOutbound('hs_note_body')],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.message.includes('engagementType'),
    );
    expect(errors).toEqual([]);
  });
});

// ── Rule 3: form:getSubmissions formId ─────────────────────────────

describe('validateHubspotBody — form:getSubmissions formId', () => {
  it('without formId binding AND without snapshot.form → ERROR', () => {
    const draft = makeDraft({
      resource: 'form', operation: 'getSubmissions',
      schemaData: { objectType: 'form', properties: [] },
      identity: { kind: 'insertOnly' },
      outbound: [],
    });
    const errors = validateHubspotBody(draft).filter((i) => i.severity === 'error');
    expect(errors.some((e) => e.message.includes('formId'))).toBe(true);
  });

  it('with formId from snapshot.form.id → no error', () => {
    const draft = makeDraft({
      resource: 'form', operation: 'getSubmissions',
      schemaData: { objectType: 'form', properties: [], form: { id: 'f-x', name: 'Form X' } },
      identity: { kind: 'insertOnly' },
      outbound: [],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.message.includes('formId'),
    )).toEqual([]);
  });

  it('with formId outbound binding → no error', () => {
    const draft = makeDraft({
      resource: 'form', operation: 'getSubmissions',
      schemaData: { objectType: 'form', properties: [] },
      identity: { kind: 'insertOnly' },
      outbound: [makeOutbound('formId')],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.message.includes('formId'),
    )).toEqual([]);
  });
});

// ── Rule 4: engagement v1 deprecation warning ──────────────────────

describe('validateHubspotBody — engagement v1 deprecation nudge', () => {
  it('engagement:get without engagementType → WARNING (not error)', () => {
    const draft = makeDraft({
      resource: 'engagement', operation: 'get',
      schemaData: { objectType: 'engagement', properties: [] },
      identity: { kind: 'externalId', otProperty: 'rowId', serviceField: 'id' },
      outbound: [],
    });
    const issues = validateHubspotBody(draft);
    const warnings = issues.filter((i) => i.severity === 'warning');
    const errors = issues.filter((i) => i.severity === 'error');
    expect(warnings.some((w) => w.message.includes('legacy /engagements/v1/'))).toBe(true);
    expect(errors.some((e) => e.message.includes('legacy'))).toBe(false);
  });

  it('engagement:get with engagementType → no v1 warning', () => {
    const draft = makeDraft({
      resource: 'engagement', operation: 'get',
      schemaData: { objectType: 'engagement', properties: [] },
      identity: { kind: 'externalId', otProperty: 'rowId', serviceField: 'id' },
      outbound: [makeOutbound('engagementType')],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.message.includes('legacy /engagements/v1/'),
    )).toEqual([]);
  });

  it('engagement:getAll without engagementType → WARNING', () => {
    const draft = makeDraft({
      resource: 'engagement', operation: 'getAll',
      schemaData: { objectType: 'engagement', properties: [] },
      identity: { kind: 'insertOnly' },
      outbound: [],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.severity === 'warning' && i.message.includes('legacy'),
    )).toHaveLength(1);
  });
});

// ── Rule 5: Drift detection ────────────────────────────────────────

describe('validateHubspotBody — drift detection', () => {
  it('outbound binding to non-existent property → WARNING', () => {
    const draft = makeDraft({
      operation: 'create',
      outbound: [
        makeOutbound('email'),         // exists
        makeOutbound('phantom_field'), // drift
      ],
    });
    const warnings = validateHubspotBody(draft).filter(
      (i) => i.severity === 'warning' && i.code === 'unknown_service_field',
    );
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toContain('phantom_field');
  });

  it('system field bindings do NOT trigger drift', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeOutbound('limit'),
        makeOutbound('archived'),
        makeOutbound('query'),
      ],
    });
    const warnings = validateHubspotBody(draft).filter(
      (i) => i.code === 'unknown_service_field',
    );
    expect(warnings).toEqual([]);
  });

  it('snapshot empty (no properties) → no drift warnings', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { objectType: 'contact', properties: [] },
      outbound: [makeOutbound('email'), makeOutbound('phantom')],
    });
    const warnings = validateHubspotBody(draft).filter(
      (i) => i.code === 'unknown_service_field',
    );
    expect(warnings).toEqual([]);
  });
});

// ── Rule 6: Calculated property in outbound ────────────────────────

describe('validateHubspotBody — calculated read-only property in outbound', () => {
  it('outbound binding to calculated property → ERROR', () => {
    const draft = makeDraft({
      operation: 'create',
      outbound: [
        makeOutbound('email'),
        makeOutbound('hs_lifecyclestage_lead_date'), // calculated:true in snapshot
      ],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.code === 'invalid_binding_source',
    );
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('hs_lifecyclestage_lead_date');
    expect(errors[0].message).toContain('computed by HubSpot');
  });
});

// ── Rule 7: Static enum value validation ───────────────────────────

describe('validateHubspotBody — enum static value validation', () => {
  it('enum static value not in options → ERROR', () => {
    const draft = makeDraft({
      operation: 'create',
      outbound: [
        makeOutbound('email'),
        makeOutbound('lifecyclestage', {
          source: { kind: 'static', value: 'NOT_A_REAL_STAGE', literalType: 'String' },
        }),
      ],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.code === 'type_mismatch',
    );
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('NOT_A_REAL_STAGE');
    expect(errors[0].message).toContain('lead');
  });

  it('enum static value in options → no error', () => {
    const draft = makeDraft({
      operation: 'create',
      outbound: [
        makeOutbound('email'),
        makeOutbound('lifecyclestage', {
          source: { kind: 'static', value: 'lead', literalType: 'String' },
        }),
      ],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.code === 'type_mismatch',
    )).toEqual([]);
  });

  it('skips check for non-static sources (property/computed)', () => {
    const draft = makeDraft({
      operation: 'create',
      outbound: [
        makeOutbound('email'),
        makeOutbound('lifecyclestage', {
          source: { kind: 'property', otProperty: 'stage' },
        }),
      ],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.code === 'type_mismatch',
    )).toEqual([]);
  });

  it('multi-select: validates each value in array', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        objectType: 'contact',
        properties: [
          { name: 'email', label: 'Email', type: 'string', fieldType: 'text',
            nativeType: 'hubspot:string' },
          { name: 'tags', label: 'Tags', type: 'enumeration', fieldType: 'checkbox',
            nativeType: 'hubspot:multipleEnums',
            options: [
              { value: 'vip',   label: 'VIP' },
              { value: 'beta',  label: 'Beta' },
            ] },
        ],
      },
      outbound: [
        makeOutbound('email'),
        makeOutbound('tags', {
          source: { kind: 'static', value: ['vip', 'INVALID', 'beta'], literalType: 'Array' },
        }),
      ],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.code === 'type_mismatch',
    );
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('INVALID');
  });

  it('property without options → no enum check', () => {
    const draft = makeDraft({
      operation: 'create',
      outbound: [
        makeOutbound('email'),
        makeOutbound('firstname', {
          source: { kind: 'static', value: 'whatever', literalType: 'String' },
        }),
      ],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.code === 'type_mismatch',
    )).toEqual([]);
  });
});

// ── Rule 8: Pipeline-stage matrix (deal/ticket create) ─────────────

describe('validateHubspotBody — pipeline-stage matrix', () => {
  it('deal:create with valid pipeline+stage → no error', () => {
    const draft = makeDraft({
      resource: 'deal', operation: 'create',
      schemaData: DEAL_SCHEMA,
      outbound: [
        makeOutbound('dealName',  { source: { kind: 'static', value: 'X',         literalType: 'String' } }),
        makeOutbound('stage',     { source: { kind: 'static', value: 'qualified', literalType: 'String' } }),
      ],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.code === 'invalid_binding_source' && i.message.includes('pipeline'),
    )).toEqual([]);
  });

  it('deal:create with stage not in any pipeline → ERROR', () => {
    const draft = makeDraft({
      resource: 'deal', operation: 'create',
      schemaData: DEAL_SCHEMA,
      outbound: [
        makeOutbound('dealName', { source: { kind: 'static', value: 'X',                   literalType: 'String' } }),
        makeOutbound('stage',    { source: { kind: 'static', value: 'NONEXISTENT_STAGE',   literalType: 'String' } }),
      ],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.code === 'invalid_binding_source',
    );
    expect(errors.some((e) => e.message.includes('NONEXISTENT_STAGE'))).toBe(true);
  });

  it('ticket:create with pipelineId+stageId mismatched → ERROR', () => {
    const draft = makeDraft({
      resource: 'ticket', operation: 'create',
      schemaData: TICKET_SCHEMA,
      outbound: [
        makeOutbound('ticketName', { source: { kind: 'static', value: 'X',          literalType: 'String' } }),
        makeOutbound('pipelineId', { source: { kind: 'static', value: 'support',    literalType: 'String' } }),
        makeOutbound('stageId',    { source: { kind: 'static', value: 'BAD_STAGE',  literalType: 'String' } }),
      ],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.code === 'invalid_binding_source',
    );
    expect(errors.some((e) => e.message.includes("'BAD_STAGE'"))).toBe(true);
    expect(errors[0].message).toContain('support');
  });

  it('ticket:create with non-existent pipeline → ERROR', () => {
    const draft = makeDraft({
      resource: 'ticket', operation: 'create',
      schemaData: TICKET_SCHEMA,
      outbound: [
        makeOutbound('ticketName', { source: { kind: 'static', value: 'X',                  literalType: 'String' } }),
        makeOutbound('pipelineId', { source: { kind: 'static', value: 'NOT_A_PIPELINE',     literalType: 'String' } }),
        makeOutbound('stageId',    { source: { kind: 'static', value: 'new',                literalType: 'String' } }),
      ],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.code === 'invalid_binding_source',
    );
    expect(errors.some((e) => e.message.includes('NOT_A_PIPELINE'))).toBe(true);
  });

  it('skips matrix check when bindings are non-static', () => {
    const draft = makeDraft({
      resource: 'deal', operation: 'create',
      schemaData: DEAL_SCHEMA,
      outbound: [
        makeOutbound('dealName', { source: { kind: 'property', otProperty: 'name' } }),
        makeOutbound('stage',    { source: { kind: 'property', otProperty: 'stage' } }),
      ],
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.code === 'invalid_binding_source',
    )).toEqual([]);
  });
});

// ── Rule 9: Identity validation ────────────────────────────────────

describe('validateHubspotBody — identity validation for update/get', () => {
  it('contact:update without externalId identity → ERROR', () => {
    const draft = makeDraft({
      resource: 'contact', operation: 'update',
      identity: { kind: 'none' },
      outbound: [],
    });
    const errors = validateHubspotBody(draft).filter(
      (i) => i.severity === 'error' && i.code === 'invalid_identity',
    );
    expect(errors).toHaveLength(1);
  });

  it('contact:get with externalId identity → no error', () => {
    const draft = makeDraft({
      resource: 'contact', operation: 'get',
      identity: { kind: 'externalId', otProperty: 'id', serviceField: 'id' },
    });
    expect(validateHubspotBody(draft).filter(
      (i) => i.code === 'invalid_identity',
    )).toEqual([]);
  });
});

// ── Severity discrimination ────────────────────────────────────────

describe('validateHubspotBody — severity discrimination', () => {
  it('happy path contact:create → 0 errors, 0 warnings', () => {
    const draft = makeDraft({
      resource: 'contact', operation: 'create',
      outbound: [
        makeOutbound('email'),
        makeOutbound('firstname'),
      ],
    });
    expect(validateHubspotBody(draft)).toEqual([]);
  });

  it('warnings do NOT block sign (no errors when valid setup with v1 nudge)', () => {
    const draft = makeDraft({
      resource: 'engagement', operation: 'getAll',
      schemaData: { objectType: 'engagement', properties: [] },
      identity: { kind: 'insertOnly' },
      outbound: [],
    });
    const issues = validateHubspotBody(draft);
    expect(issues.some((i) => i.severity === 'error')).toBe(false);
    expect(issues.some((i) => i.severity === 'warning')).toBe(true);
  });
});
