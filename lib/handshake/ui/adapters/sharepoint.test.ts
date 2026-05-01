// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/sharepoint.test.ts — Fase 15.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  SHAREPOINT_OPERATIONS_PER_RESOURCE,
  SHAREPOINT_RESOURCES,
  sharepointLocators,
  sharepointUIAdapter,
  validateSharepointBody,
} from './sharepoint';
import type {
  HandshakeDraft,
  OutboundBinding,
  SharePointColumnDescriptor,
  SharePointSchemaData,
} from '@/lib/handshake/types';
import { sharepointHandshakeAdapter } from '@/lib/handshake/adapters/sharepoint';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('sharepointUIAdapter: auto-registration', () => {
  it('registers under service key "sharepoint" on import', () => {
    expect(tryGetUIAdapter('sharepoint')).toBe(sharepointUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('sharepoint')).toBe(sharepointUIAdapter);
  });

  it('displayName is "Microsoft SharePoint"', () => {
    expect(sharepointUIAdapter.displayName).toBe('Microsoft SharePoint');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('sharepointUIAdapter: supported* introspection', () => {
  it('supportedResources returns [item, list]', () => {
    expect(sharepointUIAdapter.supportedResources()).toEqual(['item', 'list']);
  });

  it('supportedOperations(item) → 4 ops', () => {
    expect(sharepointUIAdapter.supportedOperations('item')).toEqual([
      'create', 'update', 'get', 'getMany',
    ]);
  });

  it('supportedOperations(list) → 1 op', () => {
    expect(sharepointUIAdapter.supportedOperations('list')).toEqual(['getMany']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(sharepointUIAdapter.supportedOperations('site')).toEqual([]);
    expect(sharepointUIAdapter.supportedOperations('drive')).toEqual([]);
  });

  it('total ops = 5 (matches backend)', () => {
    let total = 0;
    for (const r of SHAREPOINT_RESOURCES) {
      total += (SHAREPOINT_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(5);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('sharepointUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(sharepointUIAdapter.actionProfile('site', 'getMany')).toBeNull();
  });

  it('returns null for governed/unsupported ops on item', () => {
    expect(sharepointUIAdapter.actionProfile('item', 'delete')).toBeNull();
    expect(sharepointUIAdapter.actionProfile('item', 'upsert')).toBeNull();
  });

  it('returns null for unsupported ops on list', () => {
    expect(sharepointUIAdapter.actionProfile('list', 'get')).toBeNull();
    expect(sharepointUIAdapter.actionProfile('list', 'create')).toBeNull();
  });

  it('item:create → reciprocal + externalId + outbound + inbound', () => {
    const p = sharepointUIAdapter.actionProfile('item', 'create');
    expect(p).toMatchObject({
      service: 'sharepoint', resource: 'item', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_itemId');
  });

  it('item:update → reciprocal + needsIdentity', () => {
    const p = sharepointUIAdapter.actionProfile('item', 'update');
    expect(p).toMatchObject({
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true,
    });
  });

  it('item:get → inbound + needsIdentity', () => {
    const p = sharepointUIAdapter.actionProfile('item', 'get');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    });
  });

  it('item:getMany → inbound batch insertOnly', () => {
    const p = sharepointUIAdapter.actionProfile('item', 'getMany');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
  });

  it('list:getMany → inbound batch + list metadata response fields', () => {
    const p = sharepointUIAdapter.actionProfile('list', 'getMany');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
    expect(p?.staticResponseFields).toContain('displayName');
    expect(p?.staticResponseFields).toContain('template');
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of SHAREPOINT_RESOURCES) {
      for (const op of SHAREPOINT_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = sharepointUIAdapter.actionProfile(resource, op);
        const be = sharepointHandshakeAdapter.actionProfile(resource, op);
        expect(ui).toBeTruthy();
        expect(ui!.contract).toBe(be.contract);
        expect(ui!.identityKind).toBe(be.identityKind);
        expect(ui!.hasOutbound).toBe(be.hasOutbound);
        expect(ui!.hasInbound).toBe(be.hasInbound);
        expect(ui!.batchInbound).toBe(be.batchInbound);
      }
    }
  });
});

// ──────────────────────────────────────────────────────────────────
// Locators
// ──────────────────────────────────────────────────────────────────

describe('sharepointLocators', () => {
  it('exports 2 locators: siteId (root), listId (parent: siteId)', () => {
    expect(sharepointLocators).toHaveLength(2);
    expect(sharepointLocators[0]!.id).toBe('siteId');
    expect(sharepointLocators[1]!.id).toBe('listId');
  });

  it('siteId is root locator (no parent)', () => {
    expect(sharepointLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('listId has parent=siteId', () => {
    expect(sharepointLocators[1]!.parentLocatorId).toBe('siteId');
  });

  it('siteId.buildFetchUrl encodes credentialId', () => {
    const url = sharepointLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/sharepoint/sites?credentialId=cred%2Fspecial');
  });

  it('listId.buildFetchUrl returns null without parent value', () => {
    const url = sharepointLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('listId.buildFetchUrl includes siteId when parent set', () => {
    const url = sharepointLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { siteId: 'site-1' },
    });
    expect(url).toBe('/api/services/sharepoint/lists?credentialId=abc&siteId=site-1');
  });

  it('listId.buildFetchUrl encodes composite siteId with commas', () => {
    const url = sharepointLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { siteId: 'tenant.sharepoint.com,abc,def' },
    });
    expect(url).toContain('siteId=tenant.sharepoint.com%2Cabc%2Cdef');
  });

  it('siteId.parseResponse with relative time hint', () => {
    const recent = new Date(Date.now() - 30 * 60_000).toISOString();
    const opts = sharepointLocators[0]!.parseResponse({
      success: true,
      sites: [
        { id: 's1', displayName: 'Engineering', name: 'eng', lastModifiedDateTime: recent },
        { id: 's2', displayName: 'Archive' },  // no timestamp
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.value).toBe('s1');
    expect(opts[0]!.label).toContain('Engineering');
    expect(opts[0]!.label).toContain('ago');
    expect(opts[1]!.label).toBe('Archive');
  });

  it('siteId.parseResponse falls back to name then id', () => {
    const opts = sharepointLocators[0]!.parseResponse({
      success: true,
      sites: [
        { id: 's1', name: 'just-name' },
        { id: 's2' },  // only id
      ],
    });
    expect(opts[0]!.label).toContain('just-name');
    expect(opts[1]!.label).toBe('s2');
  });

  it('listId.parseResponse appends template hint', () => {
    const opts = sharepointLocators[1]!.parseResponse({
      success: true,
      lists: [
        { id: 'l1', displayName: 'Tasks', template: 'genericList' },
        { id: 'l2', displayName: 'Docs', template: 'documentLibrary' },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.value).toBe('l1');
    expect(opts[0]!.label).toBe('Tasks · genericList');
    expect(opts[1]!.label).toBe('Docs · documentLibrary');
  });

  it('listId.parseResponse omits template hint when absent', () => {
    const opts = sharepointLocators[1]!.parseResponse({
      success: true,
      lists: [{ id: 'l1', displayName: 'NoTemplate' }],
    });
    expect(opts[0]!.label).toBe('NoTemplate');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      sharepointLocators[0]!.parseResponse({ success: false, error: 'auth failed' }),
    ).toThrow(/auth failed/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      sharepointLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'sites' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeColumn(over: Partial<SharePointColumnDescriptor>): SharePointColumnDescriptor {
  return {
    id:           over.id ?? `c-${over.name ?? 'X'}`,
    name:         over.name ?? 'Title',
    displayName:  over.displayName ?? over.name ?? 'Title',
    required:     over.required ?? false,
    readOnly:     over.readOnly ?? false,
    hidden:       over.hidden ?? false,
    inferredType: over.inferredType ?? 'text',
    nativeType:   over.nativeType ?? 'sharepoint:text',
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'Title',
    serviceNativeType: over.serviceNativeType ?? 'sharepoint:text',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'title' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<SharePointSchemaData>;
}): HandshakeDraft {
  const schemaData: SharePointSchemaData = {
    resource: over.schemaData?.resource ?? over.resource ?? 'item',
    siteId:   over.schemaData?.siteId ?? 'site-1',
    listId:   over.schemaData?.listId ?? 'list-1',
    list: over.schemaData?.list ?? {
      id: 'list-1', name: 'tasks', displayName: 'Tasks',
      template: 'genericList', hidden: false,
    },
    columns: over.schemaData?.columns ?? [],
  };
  return {
    service:               'sharepoint',
    resource:              over.resource ?? 'item',
    operation:             over.operation ?? 'create',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'itemId' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'sharepoint',
      version: 'v1.0',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for get/update
// ──────────────────────────────────────────────────────────────────

describe('validateSharepointBody — Rule 1: identity for get/update', () => {
  it('flags item:update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(true);
  });

  it('flags item:get without externalId identity', () => {
    const draft = makeDraft({
      operation: 'get',
      identity: { kind: 'none' } as any,
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(true);
  });

  it('does NOT flag item:create when identity missing (it is captured from response)', () => {
    const draft = makeDraft({
      operation: 'create',
      identity: { kind: 'none' } as any,
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [makeBinding({ serviceField: 'Title' })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag item:getMany without identity (insertOnly batch)', () => {
    const draft = makeDraft({
      operation: 'getMany',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag list:getMany without identity', () => {
    const draft = makeDraft({
      resource: 'list', operation: 'getMany',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'list', listId: undefined, list: undefined },
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when item:update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'itemId' } as any,
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: read-only fields rejection
// ──────────────────────────────────────────────────────────────────

describe('validateSharepointBody — Rule 2: read-only fields rejection', () => {
  it('flags binding to calculated column (read-only)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Total', inferredType: 'calculated', readOnly: true,
          nativeType: 'sharepoint:calculated',
        })],
      },
      outbound: [makeBinding({ serviceField: 'Total', serviceNativeType: 'sharepoint:calculated' })],
    });
    const issues = validateSharepointBody(draft);
    const errIssues = issues.filter((i) => i.severity === 'error' && i.code === 'invalid_binding_source');
    expect(errIssues).toHaveLength(1);
    expect(errIssues[0]!.message).toMatch(/calculated/);
  });

  it('flags binding to readOnly text column (system field)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({ name: 'Modified', inferredType: 'dateTime', readOnly: true })],
      },
      outbound: [makeBinding({ serviceField: 'Modified', serviceNativeType: 'sharepoint:dateTime' })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_binding_source')).toBe(true);
  });

  it('does NOT flag writable columns', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [makeBinding({ serviceField: 'Title' })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'invalid_binding_source')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateSharepointBody — Rule 3: drift detection', () => {
  it('warns on outbound binding to unknown column', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [makeBinding({ serviceField: 'GhostColumn' })],
    });
    const issues = validateSharepointBody(draft);
    const drift = issues.filter((i) => i.code === 'unknown_service_field');
    expect(drift).toHaveLength(1);
    expect(drift[0]!.severity).toBe('warning');
    expect(drift[0]!.message).toMatch(/GhostColumn/);
  });

  it('does NOT warn for known columns', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [makeBinding({ serviceField: 'Title' })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('does NOT warn for system request params (siteId, listId, itemId, etc.)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [
        makeBinding({ serviceField: 'siteId', serviceNativeType: 'sharepoint:siteId' }),
        makeBinding({ serviceField: 'listId', serviceNativeType: 'sharepoint:listId' }),
        makeBinding({ serviceField: 'itemId', serviceNativeType: 'sharepoint:itemId' }),
        makeBinding({ serviceField: 'limit',  serviceNativeType: 'sharepoint:limit' }),
        makeBinding({ serviceField: 'cursor', serviceNativeType: 'sharepoint:cursor' }),
      ],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('skips drift detection when columns is empty (e.g. resource=list)', () => {
    const draft = makeDraft({
      resource: 'list', operation: 'getMany',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'list', columns: [], listId: undefined, list: undefined },
    });
    const issues = validateSharepointBody(draft);
    expect(issues).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: choice value validation
// ──────────────────────────────────────────────────────────────────

describe('validateSharepointBody — Rule 4: choice value validation', () => {
  it('warns when static value not in allowed choices', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
          choices: ['Low', 'Medium', 'High'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'static', value: 'Critical' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    const choiceIssues = issues.filter((i) => i.message.includes('not in allowed'));
    expect(choiceIssues).toHaveLength(1);
    expect(choiceIssues[0]!.severity).toBe('warning');
    expect(choiceIssues[0]!.message).toMatch(/Low, Medium, High/);
  });

  it('passes when static value matches allowed choices', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
          choices: ['Low', 'Medium', 'High'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'static', value: 'High' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('skips validation when binding source is property (dynamic value)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
          choices: ['Low', 'Medium'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'property', otProperty: 'priority' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('skips validation when choices not populated in snapshot', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
          // no choices field
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'static', value: 'Anything' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('truncates preview when choices exceed 5', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Status', inferredType: 'choice', nativeType: 'sharepoint:choice',
          choices: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Status', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'static', value: 'Z' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    const choiceIssue = issues.find((i) => i.message.includes('not in allowed'))!;
    expect(choiceIssue.message).toMatch(/A, B, C, D, E, …/);
  });

  it('B.2: skips Rule 4 when column has allowTextEntry=true', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
          choices: ['Low', 'Medium', 'High'],
          allowTextEntry: true,
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'static', value: 'Critical' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('B.2: still validates when allowTextEntry=false (or absent)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [makeColumn({
          name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
          choices: ['Low', 'High'],
          allowTextEntry: false,
        })],
      },
      outbound: [makeBinding({
        serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
        source: { kind: 'static', value: 'Critical' } as any,
      })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(true);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: empty bindings warning
// ──────────────────────────────────────────────────────────────────

describe('validateSharepointBody — Rule 5: empty bindings warning', () => {
  it('warns on item:create with no data bindings', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('does NOT warn when at least one data binding present', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [makeBinding({ serviceField: 'Title' })],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('does NOT warn when only system request params bound (no data fields)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [
        makeBinding({ serviceField: 'siteId', serviceNativeType: 'sharepoint:siteId' }),
      ],
    });
    const issues = validateSharepointBody(draft);
    // System params only → no data bindings → warning fires
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('skips empty-bindings warning for non-create ops', () => {
    const draft = makeDraft({
      operation: 'update',
      schemaData: { columns: [makeColumn({ name: 'Title' })] },
      outbound: [],
    });
    const issues = validateSharepointBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Sanity / opt-out
// ──────────────────────────────────────────────────────────────────

describe('validateSharepointBody — sanity', () => {
  it('returns [] for unknown operation', () => {
    const draft = makeDraft({ operation: 'futureFeature' });
    expect(validateSharepointBody(draft)).toEqual([]);
  });

  it('returns [] for ops on unknown resource', () => {
    const draft = makeDraft({ resource: 'site', operation: 'create' });
    expect(validateSharepointBody(draft)).toEqual([]);
  });

  it('valid create with bindings produces no issues', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        columns: [
          makeColumn({ name: 'Title' }),
          makeColumn({
            name: 'Priority', inferredType: 'choice', nativeType: 'sharepoint:choice',
            choices: ['Low', 'High'],
          }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'Title' }),
        makeBinding({
          serviceField: 'Priority', serviceNativeType: 'sharepoint:choice',
          source: { kind: 'static', value: 'High' } as any,
        }),
      ],
    });
    expect(validateSharepointBody(draft)).toEqual([]);
  });

  it('valid item:get with externalId produces no issues', () => {
    const draft = makeDraft({
      operation: 'get',
      identity: { kind: 'externalId', value: '42', serviceField: 'itemId' } as any,
    });
    expect(validateSharepointBody(draft)).toEqual([]);
  });
});
