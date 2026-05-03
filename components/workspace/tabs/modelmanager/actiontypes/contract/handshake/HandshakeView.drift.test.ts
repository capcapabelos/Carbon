// ═══════════════════════════════════════════════════════════════════
// contract/handshake/HandshakeView.drift.test.ts — Fase 5.12
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';
import type {
  HandshakeDraftInboundBinding,
  HandshakeDraftOutboundBinding,
  Identity,
  ServiceSchemaSnapshot,
} from './types';
import {
  detectSchemaDrift,
  extractServiceFieldsFromSnapshot,
  unionServiceFields,
} from './HandshakeView.drift';

// ──────────────────────────────────────────────────────────────────
// Fixtures
// ──────────────────────────────────────────────────────────────────

function ob(serviceField: string, otProperty: string): HandshakeDraftOutboundBinding {
  return {
    id: `ob-${serviceField}`,
    serviceField,
    serviceNativeType: 'airtable:singleLineText',
    required: false,
    source: { kind: 'property', otProperty },
    sortOrder: 0,
  };
}

function ib(serviceField: string, otProperty: string): HandshakeDraftInboundBinding {
  return {
    id: `ib-${serviceField}`,
    serviceField,
    serviceNativeType: 'airtable:singleLineText',
    otProperty,
    otDataType: 'String',
    sortOrder: 0,
  };
}

const NONE: Identity = { kind: 'none' };

// ──────────────────────────────────────────────────────────────────
// detectSchemaDrift — outbound
// ──────────────────────────────────────────────────────────────────

describe('detectSchemaDrift: outbound', () => {
  it('no drift when all serviceFields exist', () => {
    const issues = detectSchemaDrift({
      outbound: [ob('Name', 'name'), ob('Email', 'email')],
      inbound:  [],
      identity: NONE,
      validServiceFields: ['Name', 'Email', 'Phone'],
    });
    expect(issues).toEqual([]);
  });

  it('warns on outbound serviceField missing from snapshot', () => {
    const issues = detectSchemaDrift({
      outbound: [ob('GhostField', 'name')],
      inbound:  [],
      identity: NONE,
      validServiceFields: ['Name'],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      severity: 'warning',
      code:     'schema_drift',
      path:     '$.outbound[GhostField]',
    });
    expect(issues[0].message).toContain('GhostField');
    expect(issues[0].message).toContain('no longer exists');
  });

  it('reports each missing field independently', () => {
    const issues = detectSchemaDrift({
      outbound: [ob('GhostA', 'a'), ob('Name', 'b'), ob('GhostB', 'c')],
      inbound:  [],
      identity: NONE,
      validServiceFields: ['Name'],
    });
    expect(issues).toHaveLength(2);
    expect(issues.map((i) => i.path)).toEqual([
      '$.outbound[GhostA]',
      '$.outbound[GhostB]',
    ]);
  });

  it('empty outbound → no issues', () => {
    expect(detectSchemaDrift({
      outbound: [], inbound: [], identity: NONE,
      validServiceFields: ['Name'],
    })).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// detectSchemaDrift — inbound
// ──────────────────────────────────────────────────────────────────

describe('detectSchemaDrift: inbound', () => {
  it('no drift when all serviceFields + otProperties exist', () => {
    const issues = detectSchemaDrift({
      outbound: [],
      inbound:  [ib('Name', 'name'), ib('Email', 'email')],
      identity: NONE,
      validServiceFields: ['Name', 'Email'],
      validOtProperties:  ['name', 'email'],
    });
    expect(issues).toEqual([]);
  });

  it('warns on inbound serviceField missing', () => {
    const issues = detectSchemaDrift({
      outbound: [],
      inbound:  [ib('Ghost', 'name')],
      identity: NONE,
      validServiceFields: ['Name'],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toBe('$.inbound[name].serviceField');
    expect(issues[0].message).toContain('Ghost');
  });

  it('warns on otProperty drift when validOtProperties provided', () => {
    const issues = detectSchemaDrift({
      outbound: [],
      inbound:  [ib('Name', 'orphan_col')],
      identity: NONE,
      validServiceFields: ['Name'],
      validOtProperties:  ['name', 'email'],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toBe('$.inbound[orphan_col].otProperty');
    expect(issues[0].message).toContain('orphan_col');
  });

  it('does NOT check otProperty when validOtProperties is omitted', () => {
    expect(detectSchemaDrift({
      outbound: [],
      inbound:  [ib('Name', 'whatever')],
      identity: NONE,
      validServiceFields: ['Name'],
    })).toEqual([]);
  });

  it('reports both serviceField and otProperty drift in same binding', () => {
    const issues = detectSchemaDrift({
      outbound: [],
      inbound:  [ib('Ghost', 'orphan')],
      identity: NONE,
      validServiceFields: ['Name'],
      validOtProperties:  ['name'],
    });
    expect(issues).toHaveLength(2);
  });
});

// ──────────────────────────────────────────────────────────────────
// detectSchemaDrift — identity
// ──────────────────────────────────────────────────────────────────

describe('detectSchemaDrift: identity', () => {
  it('warns on externalId.serviceField drift', () => {
    const issues = detectSchemaDrift({
      outbound: [],
      inbound:  [],
      identity: { kind: 'externalId', otProperty: 'id', serviceField: 'GhostId' },
      validServiceFields: ['id'],
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      severity: 'warning',
      code:     'schema_drift',
      path:     '$.identity.serviceField',
    });
    expect(issues[0].message).toContain('GhostId');
  });

  it('no drift on externalId when serviceField exists', () => {
    expect(detectSchemaDrift({
      outbound: [], inbound: [],
      identity: { kind: 'externalId', otProperty: 'id', serviceField: 'id' },
      validServiceFields: ['id'],
    })).toEqual([]);
  });

  it('does not check serviceField for none identity', () => {
    expect(detectSchemaDrift({
      outbound: [], inbound: [],
      identity: { kind: 'none' },
      validServiceFields: [],
    })).toEqual([]);
  });

  it('does not check serviceField for fieldMatch (mergeKeys → outbound FK)', () => {
    expect(detectSchemaDrift({
      outbound: [],
      inbound:  [],
      identity: { kind: 'fieldMatch', mergeKeys: [{ outboundBindingId: 'x', priority: 0 }] },
      validServiceFields: [],
    })).toEqual([]);
  });

  it('does not check serviceField for insertOnly', () => {
    expect(detectSchemaDrift({
      outbound: [], inbound: [],
      identity: { kind: 'insertOnly' },
      validServiceFields: [],
    })).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────────────
// detectSchemaDrift — combined scenarios
// ──────────────────────────────────────────────────────────────────

describe('detectSchemaDrift: combined', () => {
  it('combines all three sources of drift', () => {
    const issues = detectSchemaDrift({
      outbound: [ob('GhostOut', 'a')],
      inbound:  [ib('GhostIn',  'orphan')],
      identity: { kind: 'externalId', otProperty: 'id', serviceField: 'GhostId' },
      validServiceFields: [],
      validOtProperties:  [],
    });
    expect(issues).toHaveLength(4);
    expect(issues.every((i) => i.severity === 'warning')).toBe(true);
    expect(issues.every((i) => i.code === 'schema_drift')).toBe(true);
  });

  it('all severity = warning, all code = schema_drift', () => {
    const issues = detectSchemaDrift({
      outbound: [ob('Ghost', 'a')],
      inbound:  [ib('Ghost', 'orphan')],
      identity: { kind: 'externalId', otProperty: 'id', serviceField: 'Ghost' },
      validServiceFields: [],
      validOtProperties:  [],
    });
    for (const issue of issues) {
      expect(issue.severity).toBe('warning');
      expect(issue.code).toBe('schema_drift');
    }
  });
});

// ──────────────────────────────────────────────────────────────────
// extractServiceFieldsFromSnapshot
// ──────────────────────────────────────────────────────────────────

describe('extractServiceFieldsFromSnapshot', () => {
  function snapshot(serviceData: unknown): ServiceSchemaSnapshot {
    return {
      service: 'airtable',
      version: 'v0',
      discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: serviceData as Record<string, unknown>,
    };
  }

  it('extracts from Airtable-shaped snapshot', () => {
    const snap = snapshot({
      base:  { id: 'app1', name: 'CRM' },
      table: { id: 'tbl1', name: 'Customers' },
      fields: [
        { id: 'f1', name: 'Name',  type: 'singleLineText' },
        { id: 'f2', name: 'Email', type: 'email' },
      ],
    });
    expect(extractServiceFieldsFromSnapshot(snap)).toEqual(['Name', 'Email']);
  });

  it('returns [] for null snapshot', () => {
    expect(extractServiceFieldsFromSnapshot(null)).toEqual([]);
    expect(extractServiceFieldsFromSnapshot(undefined)).toEqual([]);
  });

  it('returns [] when serviceData is missing', () => {
    const snap: ServiceSchemaSnapshot = {
      service: 'x', version: 'v1', discoveredAt: 't',
      serviceData: undefined as unknown as Record<string, unknown>,
    };
    expect(extractServiceFieldsFromSnapshot(snap)).toEqual([]);
  });

  it('returns [] when fields is not an array', () => {
    expect(extractServiceFieldsFromSnapshot(snapshot({ fields: 'nope' }))).toEqual([]);
    expect(extractServiceFieldsFromSnapshot(snapshot({}))).toEqual([]);
  });

  it('skips entries without a string name', () => {
    expect(extractServiceFieldsFromSnapshot(snapshot({
      fields: [
        { id: 'f1', name: 'Valid' },
        { id: 'f2' },
        { id: 'f3', name: 42 },
        null,
        { id: 'f4', name: 'Other' },
      ],
    }))).toEqual(['Valid', 'Other']);
  });
});

// ──────────────────────────────────────────────────────────────────
// unionServiceFields
// ──────────────────────────────────────────────────────────────────

describe('unionServiceFields', () => {
  it('merges and dedupes', () => {
    expect(unionServiceFields(['Name', 'Email'], ['id', 'createdTime']))
      .toEqual(['Name', 'Email', 'id', 'createdTime']);
  });

  it('preserves order: snapshot fields first', () => {
    expect(unionServiceFields(['B', 'A'], ['C', 'A']))
      .toEqual(['B', 'A', 'C']);
  });

  it('handles empty inputs', () => {
    expect(unionServiceFields([], [])).toEqual([]);
    expect(unionServiceFields(['x'], [])).toEqual(['x']);
    expect(unionServiceFields([], ['x'])).toEqual(['x']);
  });
});

// ──────────────────────────────────────────────────────────────────
// Composability: extract → union → detect (full flow)
// ──────────────────────────────────────────────────────────────────

describe('Composability: drift detection end-to-end', () => {
  it('clean handshake against fresh snapshot → no drift', () => {
    const snap: ServiceSchemaSnapshot = {
      service: 'airtable', version: 'v0', discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: {
        fields: [{ id: 'f1', name: 'Name' }, { id: 'f2', name: 'Email' }],
      } as Record<string, unknown>,
    };
    const valid = unionServiceFields(
      extractServiceFieldsFromSnapshot(snap),
      ['id', 'createdTime'],
    );
    const issues = detectSchemaDrift({
      outbound: [ob('Name', 'name')],
      inbound:  [ib('id', 'external_id')],
      identity: NONE,
      validServiceFields: valid,
    });
    expect(issues).toEqual([]);
  });

  it('handshake survives a re-discover that drops a field', () => {
    // Snapshot at sign-time had {Name, Phone}; at re-discover only {Name}.
    const newSnap: ServiceSchemaSnapshot = {
      service: 'airtable', version: 'v0', discoveredAt: '2026-04-27T00:00:00Z',
      serviceData: {
        fields: [{ id: 'f1', name: 'Name' }],
      } as Record<string, unknown>,
    };
    const valid = unionServiceFields(
      extractServiceFieldsFromSnapshot(newSnap),
      ['id', 'createdTime'],
    );
    const issues = detectSchemaDrift({
      outbound: [ob('Name', 'name'), ob('Phone', 'phone')],
      inbound:  [],
      identity: NONE,
      validServiceFields: valid,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0].path).toBe('$.outbound[Phone]');
  });
});
