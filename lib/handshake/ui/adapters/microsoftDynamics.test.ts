// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/microsoftDynamics.test.ts — Fase 13.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  DYNAMICS_OPERATIONS_PER_RESOURCE,
  DYNAMICS_RESOURCES,
  dynamicsLocators,
  microsoftDynamicsUIAdapter,
  validateDynamicsBody,
} from './microsoftDynamics';
import type {
  DynamicsAttributeDescriptor,
  DynamicsSchemaData,
  HandshakeDraft,
  OutboundBinding,
} from '@/lib/handshake/types';
import { microsoftDynamicsHandshakeAdapter } from '@/lib/handshake/adapters/microsoftDynamics';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('microsoftDynamicsUIAdapter: auto-registration', () => {
  it('registers under service key "microsoftdynamicscrm" on import', () => {
    expect(tryGetUIAdapter('microsoftdynamicscrm')).toBe(microsoftDynamicsUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('microsoftdynamicscrm')).toBe(microsoftDynamicsUIAdapter);
  });

  it('displayName is "Microsoft Dynamics 365"', () => {
    expect(microsoftDynamicsUIAdapter.displayName).toBe('Microsoft Dynamics 365');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('microsoftDynamicsUIAdapter: supported* introspection', () => {
  it('supportedResources returns [account] (Fase 13 baseline)', () => {
    expect(microsoftDynamicsUIAdapter.supportedResources()).toEqual(['account']);
  });

  it('supportedOperations(account) → 4 ops', () => {
    expect(microsoftDynamicsUIAdapter.supportedOperations('account')).toEqual([
      'create', 'update', 'get', 'getAll',
    ]);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(microsoftDynamicsUIAdapter.supportedOperations('contact')).toEqual([]);
  });

  it('total ops = 4 (matches backend)', () => {
    let total = 0;
    for (const r of DYNAMICS_RESOURCES) {
      total += (DYNAMICS_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(4);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('microsoftDynamicsUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(microsoftDynamicsUIAdapter.actionProfile('contact', 'create')).toBeNull();
  });

  it('returns null for governed/unsupported ops', () => {
    expect(microsoftDynamicsUIAdapter.actionProfile('account', 'delete')).toBeNull();
    expect(microsoftDynamicsUIAdapter.actionProfile('account', 'upsert')).toBeNull();
  });

  it('account:create → reciprocal + none', () => {
    const p = microsoftDynamicsUIAdapter.actionProfile('account', 'create');
    expect(p).toMatchObject({
      service: 'microsoftdynamicscrm', resource: 'account', operation: 'create',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('accountid');
    expect(p?.staticResponseFields).toContain('createdon');
  });

  it('account:update → reciprocal + externalId', () => {
    const p = microsoftDynamicsUIAdapter.actionProfile('account', 'update');
    expect(p?.identityKind).toBe('externalId');
    expect(p?.contract).toBe('reciprocal');
  });

  it('account:get → inbound + externalId, hasOutbound:false', () => {
    const p = microsoftDynamicsUIAdapter.actionProfile('account', 'get');
    expect(p?.contract).toBe('inbound');
    expect(p?.hasOutbound).toBe(false);
    expect(p?.hasInbound).toBe(true);
  });

  it('account:getAll → inbound batch insertOnly', () => {
    const p = microsoftDynamicsUIAdapter.actionProfile('account', 'getAll');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      batchInbound: true,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
// Backend ↔ UI parity
// ──────────────────────────────────────────────────────────────────

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of DYNAMICS_RESOURCES) {
      for (const op of DYNAMICS_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = microsoftDynamicsUIAdapter.actionProfile(resource, op);
        const be = microsoftDynamicsHandshakeAdapter.actionProfile(resource, op);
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

describe('dynamicsLocators', () => {
  it('exports 1 locator (entityLogicalName, no second locator)', () => {
    expect(dynamicsLocators).toHaveLength(1);
    expect(dynamicsLocators[0]!.id).toBe('entityLogicalName');
  });

  it('entityLogicalName is root locator (no parent)', () => {
    expect(dynamicsLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('buildFetchUrl encodes credentialId', () => {
    const url = dynamicsLocators[0]!.buildFetchUrl({
      credentialId: 'abc/def',
      parentValues: {},
    });
    expect(url).toBe('/api/services/microsoftDynamics/entities?credentialId=abc%2Fdef');
  });

  it('parseResponse parses standard entity row', () => {
    const opts = dynamicsLocators[0]!.parseResponse({
      success: true,
      entities: [
        { logicalName: 'account', entitySetName: 'accounts',
          displayName: 'Account', isCustomEntity: false, isActivity: false },
        { logicalName: 'contact', entitySetName: 'contacts',
          displayName: 'Contact', isCustomEntity: false, isActivity: false },
      ],
    });
    expect(opts).toEqual([
      { value: 'account', label: 'Account (account)' },
      { value: 'contact', label: 'Contact (contact)' },
    ]);
  });

  it('parseResponse marks custom entities with " · custom" suffix', () => {
    const opts = dynamicsLocators[0]!.parseResponse({
      success: true,
      entities: [
        { logicalName: 'new_project', entitySetName: 'new_projects',
          displayName: 'Project', isCustomEntity: true, isActivity: false },
      ],
    });
    expect(opts[0]!.label).toContain('custom');
    expect(opts[0]!.label).toContain('new_project');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      dynamicsLocators[0]!.parseResponse({ success: false, error: 'auth failed' }),
    ).toThrow(/auth failed/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      dynamicsLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'entities' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeAttr(over: Partial<DynamicsAttributeDescriptor>): DynamicsAttributeDescriptor {
  return {
    logicalName:      over.logicalName ?? 'foo',
    displayName:      over.displayName ?? over.logicalName ?? 'Foo',
    attributeType:    over.attributeType ?? 'String',
    nativeType:       over.nativeType ?? 'dynamics:string',
    isCustom:         over.isCustom ?? false,
    isLogical:        over.isLogical ?? false,
    isValidForCreate: over.isValidForCreate ?? true,
    isValidForUpdate: over.isValidForUpdate ?? true,
    isValidForRead:   over.isValidForRead ?? true,
    writable:         over.writable ?? true,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'name',
    serviceNativeType: over.serviceNativeType ?? 'dynamics:string',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'name' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<DynamicsSchemaData>;
}): HandshakeDraft {
  const schemaData: DynamicsSchemaData = {
    resource:           over.schemaData?.resource ?? over.resource ?? 'account',
    entityLogicalName:  over.schemaData?.entityLogicalName ?? 'account',
    entitySetName:      over.schemaData?.entitySetName ?? 'accounts',
    entityLabel:        over.schemaData?.entityLabel ?? 'Account',
    isCustomEntity:     over.schemaData?.isCustomEntity ?? false,
    primaryIdAttribute: over.schemaData?.primaryIdAttribute ?? 'accountid',
    primaryNameAttribute: over.schemaData?.primaryNameAttribute,
    attributes:         over.schemaData?.attributes ?? [],
  };
  return {
    service:               'microsoftdynamicscrm',
    resource:              over.resource ?? 'account',
    operation:             over.operation ?? 'create',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'none' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'microsoftdynamicscrm',
      version: 'v9.2',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: required fields
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 1: required fields', () => {
  it('flags missing ApplicationRequired field on create', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'name', requiredLevel: 'ApplicationRequired' }),
          makeAttr({ logicalName: 'description', requiredLevel: 'None' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'description' })],
    });
    const required = validateDynamicsBody(draft).find((i) =>
      i.code === 'missing_required_outbound',
    );
    expect(required?.severity).toBe('error');
    expect(required?.message).toContain("'name'");
    expect(required?.message).toContain('ApplicationRequired');
  });

  it('flags SystemRequired field same as ApplicationRequired', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'foo', requiredLevel: 'SystemRequired' })],
      },
    });
    const required = validateDynamicsBody(draft).find((i) =>
      i.code === 'missing_required_outbound',
    );
    expect(required?.severity).toBe('error');
  });

  it('skips primary key attribute (system-assigned)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        primaryIdAttribute: 'accountid',
        attributes: [
          makeAttr({ logicalName: 'accountid', requiredLevel: 'SystemRequired',
                     isValidForCreate: false, writable: false }),
        ],
      },
    });
    const issues = validateDynamicsBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });

  it('skips read-only attributes (writable=false)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'createdon', requiredLevel: 'ApplicationRequired',
                                writable: false })],
      },
    });
    const issues = validateDynamicsBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });

  it('does not run for non-create ops', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name', requiredLevel: 'ApplicationRequired' })],
      },
    });
    const issues = validateDynamicsBody(draft);
    expect(issues.filter((i) => i.code === 'missing_required_outbound')).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: identity for update / get
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 2: identity for update/get', () => {
  it('flags update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'none' },
    });
    expect(validateDynamicsBody(draft).find((i) => i.code === 'invalid_identity'))
      .toBeTruthy();
  });

  it('flags get without externalId identity', () => {
    const draft = makeDraft({
      operation: 'get',
      identity: { kind: 'fieldMatch', mergeKeys: [] },
    });
    expect(validateDynamicsBody(draft).find((i) => i.code === 'invalid_identity'))
      .toBeTruthy();
  });

  it('passes update with externalId', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', otProperty: 'dynId', serviceField: 'accountid' },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'invalid_identity'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: read-only / formula rejection
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 3: read-only / formula', () => {
  it('flags computed (isLogical=true) attribute in outbound', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'fullname', isLogical: true, writable: false })],
      },
      outbound: [makeBinding({ serviceField: 'fullname' })],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('computed'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('flags non-writable non-logical attribute', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'createdon',
                                isValidForCreate: false, isValidForUpdate: false, writable: false })],
      },
      outbound: [makeBinding({ serviceField: 'createdon' })],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.code === 'invalid_binding_source' && i.message.includes('read-only'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('passes writable attribute', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name', writable: true })],
      },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'invalid_binding_source'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 4: drift detection', () => {
  it('warns when outbound binds attribute not in snapshot', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name' })],
      },
      outbound: [makeBinding({ serviceField: 'phantom_field' })],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.code === 'unknown_service_field',
    );
    expect(issue?.severity).toBe('warning');
    expect(issue?.message).toContain('phantom_field');
  });

  it('does not warn for system fields', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name', requiredLevel: 'None' })],
      },
      outbound: [
        makeBinding({ serviceField: 'entitySetName', serviceNativeType: 'dynamics:entitySetName' }),
        makeBinding({ serviceField: 'limit', serviceNativeType: 'dynamics:limit' }),
        makeBinding({ serviceField: 'name' }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });

  it('does NOT warn for @odata.bind suffixed keys (handshake-emitted)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name' })],
      },
      outbound: [
        makeBinding({ serviceField: 'primarycontactid@odata.bind' }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });

  it('does not run when attributes are empty (no snapshot to compare)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { attributes: [] },
      outbound: [makeBinding({ serviceField: 'anything' })],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: option set value membership
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 5: option set values', () => {
  it('flags static value not in option set (numeric)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({
            logicalName: 'accountcategorycode',
            attributeType: 'Picklist',
            nativeType: 'dynamics:enumeration',
            options: [
              { value: 1, label: 'Preferred Customer' },
              { value: 2, label: 'Standard' },
            ],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'accountcategorycode',
          serviceNativeType: 'dynamics:enumeration',
          source: { kind: 'static', value: 99, literalType: 'Integer' },
        }),
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) => i.code === 'type_mismatch');
    expect(issue?.severity).toBe('error');
    expect(issue?.message).toContain('99');
  });

  it('passes valid option set value', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({
            logicalName: 'accountcategorycode',
            attributeType: 'Picklist',
            options: [{ value: 1, label: 'Preferred Customer' }],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'accountcategorycode',
          source: { kind: 'static', value: 1, literalType: 'Integer' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'type_mismatch'))
      .toHaveLength(0);
  });

  it('multipicklist: rejects array with invalid picks', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({
            logicalName: 'tags',
            attributeType: 'Virtual',
            attributeTypeName: 'MultiSelectPicklistType',
            nativeType: 'dynamics:multipleEnums',
            options: [
              { value: 1, label: 'A' },
              { value: 2, label: 'B' },
            ],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'tags',
          source: { kind: 'static', value: [1, 99], literalType: 'Array' },
        }),
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) => i.code === 'type_mismatch');
    expect(issue?.message).toContain('99');
  });

  it('coerces string number → numeric for membership check', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({
            logicalName: 'foo',
            attributeType: 'Picklist',
            options: [{ value: 1, label: 'A' }],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'foo',
          source: { kind: 'static', value: '1', literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'type_mismatch'))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: polymorphic lookup hint
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 6: polymorphic lookups', () => {
  it('warns about polymorphic ref with static value', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({
            logicalName: 'ownerid',
            attributeType: 'Owner',
            nativeType: 'dynamics:lookup',
            targets: ['systemuser', 'team'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'ownerid',
          serviceNativeType: 'dynamics:lookup',
          source: { kind: 'static', value: 'aaaaaaaa-1111-2222-3333-444444444444', literalType: 'String' },
        }),
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.message.includes('polymorphic'),
    );
    expect(issue?.severity).toBe('warning');
    expect(issue?.message).toContain('systemuser');
    expect(issue?.message).toContain('team');
  });

  it('does NOT warn on single-target reference', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({
            logicalName: 'primarycontactid',
            attributeType: 'Lookup',
            targets: ['contact'],
          }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'primarycontactid',
          source: { kind: 'static', value: 'cccccccc-1111-2222-3333-444444444444', literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) =>
      i.message.includes('polymorphic'),
    )).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: GUID format validation
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 7: GUID format', () => {
  it('flags non-GUID static value to lookup', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'primarycontactid', attributeType: 'Lookup', targets: ['contact'] }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'primarycontactid',
          source: { kind: 'static', value: 'not-a-guid', literalType: 'String' },
        }),
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.code === 'type_mismatch' && i.message.includes('GUID'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('accepts valid 8-4-4-4-12 hex GUID', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'primarycontactid', attributeType: 'Lookup', targets: ['contact'] }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'primarycontactid',
          source: { kind: 'static', value: 'aaaaaaaa-1111-2222-3333-cccccccccccc', literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.message.includes('GUID')))
      .toHaveLength(0);
  });

  it('case-insensitive GUID accepted (uppercase)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'primarycontactid', attributeType: 'Lookup', targets: ['contact'] }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'primarycontactid',
          source: { kind: 'static', value: 'AAAAAAAA-1111-2222-3333-CCCCCCCCCCCC', literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.message.includes('GUID')))
      .toHaveLength(0);
  });

  it('skips empty string (handled by required-field rule)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'primarycontactid', attributeType: 'Lookup', targets: ['contact'] }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'primarycontactid',
          source: { kind: 'static', value: '', literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.message.includes('GUID')))
      .toHaveLength(0);
  });

  it('non-static source skipped (only static can be validated client-side)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'primarycontactid', attributeType: 'Lookup', targets: ['contact'] }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'primarycontactid',
          source: { kind: 'property', otProperty: 'contactGuid' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.message.includes('GUID')))
      .toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 8: OData filter injection check
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 8: OData filter injection', () => {
  it.each([
    ["name eq 'A'; DROP", 'getAll', 'filter'],
    ['createdon desc /* comment */', 'getAll', 'orderBy'],
    ["x eq 'y' -- comment", 'getAll', 'filter'],
  ])('flags %s in %s.%s', (val, op, field) => {
    const draft = makeDraft({
      operation: op as 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeBinding({
          serviceField: field,
          serviceNativeType: `dynamics:${field}`,
          source: { kind: 'static', value: val, literalType: 'String' },
        }),
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.message.includes('forbidden pattern'),
    );
    expect(issue?.severity).toBe('error');
  });

  it('passes safe filter', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeBinding({
          serviceField: 'filter',
          serviceNativeType: 'dynamics:filter',
          source: { kind: 'static', value: "name eq 'Contoso' and createdon gt 2024-01-01", literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) =>
      i.message.includes('forbidden pattern'),
    )).toHaveLength(0);
  });

  it('passes safe orderBy', () => {
    const draft = makeDraft({
      operation: 'getAll',
      identity: { kind: 'insertOnly' },
      outbound: [
        makeBinding({
          serviceField: 'orderBy',
          serviceNativeType: 'dynamics:orderBy',
          source: { kind: 'static', value: 'createdon desc', literalType: 'String' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) =>
      i.message.includes('forbidden pattern'),
    )).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 9: Money type currency hint
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Rule 9: money currency hint', () => {
  it('warns about Money static binding', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'revenue', attributeType: 'Money', nativeType: 'dynamics:money' }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'revenue',
          serviceNativeType: 'dynamics:money',
          source: { kind: 'static', value: 1000, literalType: 'Decimal' },
        }),
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.message.includes('Money') && i.message.includes('currency'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('no warning for non-static Money source', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'revenue', attributeType: 'Money' }),
        ],
      },
      outbound: [
        makeBinding({
          serviceField: 'revenue',
          source: { kind: 'property', otProperty: 'annualRevenue' },
        }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) =>
      i.message.includes('Money') && i.message.includes('currency'),
    )).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — opt-out / sanity
// ──────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────
// Fase 13.6 — B20: Legacy body wrappers trigger drift in handshake path
// ──────────────────────────────────────────────────────────────────

describe('validateDynamicsBody — Fase 13.6 (B20): legacy wrappers caught by Rule 4', () => {
  it('warns when user binds `addresses` shape in handshake path', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [
          makeAttr({ logicalName: 'name', requiredLevel: 'None' }),
          makeAttr({ logicalName: 'address1_line1', requiredLevel: 'None' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'addresses' }),  // legacy nested shape
      ],
    });
    const issue = validateDynamicsBody(draft).find((i) =>
      i.code === 'unknown_service_field' && i.message.includes('addresses'),
    );
    expect(issue?.severity).toBe('warning');
  });

  it('warns about additionalFields/updateFields legacy wrappers', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name' })],
      },
      outbound: [
        makeBinding({ serviceField: 'additionalFields' }),
        makeBinding({ serviceField: 'updateFields' }),
        makeBinding({ serviceField: 'options' }),
        makeBinding({ serviceField: 'filters' }),
      ],
    });
    const drifts = validateDynamicsBody(draft).filter((i) => i.code === 'unknown_service_field');
    expect(drifts.length).toBe(4);
  });

  it('still exempts handshake request params (entitySetName, limit, etc.)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: { attributes: [makeAttr({ logicalName: 'name', requiredLevel: 'None' })] },
      outbound: [
        makeBinding({ serviceField: 'entitySetName' }),
        makeBinding({ serviceField: 'recordId' }),
        makeBinding({ serviceField: 'useExactFieldNames' }),
        makeBinding({ serviceField: 'returnRepresentation' }),
        makeBinding({ serviceField: 'limit' }),
        makeBinding({ serviceField: 'returnAll' }),
        makeBinding({ serviceField: 'select' }),
        makeBinding({ serviceField: 'filter' }),
        makeBinding({ serviceField: 'orderBy' }),
        makeBinding({ serviceField: 'singlePage' }),
        makeBinding({ serviceField: 'nextLink' }),
        makeBinding({ serviceField: 'accountId' }),
        makeBinding({ serviceField: 'id' }),
      ],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });

  it('`name` passes drift naturally via attribute lookup (no longer in REQUEST_PARAMS)', () => {
    const draft = makeDraft({
      operation: 'create',
      schemaData: {
        attributes: [makeAttr({ logicalName: 'name', requiredLevel: 'None' })],
      },
      outbound: [makeBinding({ serviceField: 'name' })],
    });
    expect(validateDynamicsBody(draft).filter((i) => i.code === 'unknown_service_field'))
      .toHaveLength(0);
  });
});

describe('validateDynamicsBody — opt-out / sanity', () => {
  it('returns [] for unsupported ops (delete, upsert, etc.)', () => {
    const draft = makeDraft({ operation: 'delete' });
    expect(validateDynamicsBody(draft)).toEqual([]);
  });

  it('handles missing serviceSchemaSnapshot gracefully', () => {
    const draft = {
      service: 'microsoftdynamicscrm',
      resource: 'account',
      operation: 'create',
      contract: 'reciprocal',
      identity: { kind: 'none' },
      outbound: [],
      inbound: [],
    } as unknown as HandshakeDraft;
    expect(Array.isArray(validateDynamicsBody(draft))).toBe(true);
  });
});
