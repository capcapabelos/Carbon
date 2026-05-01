// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/microsoftSql.test.ts — Fase 16.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  MSSQL_OPERATIONS_PER_RESOURCE,
  MSSQL_RESOURCES,
  mssqlLocators,
  mssqlUIAdapter,
  validateMssqlBody,
} from './microsoftSql';
import type {
  HandshakeDraft,
  MssqlColumnDescriptor,
  MssqlSchemaData,
  OutboundBinding,
} from '@/lib/handshake/types';
import { mssqlHandshakeAdapter } from '@/lib/handshake/adapters/microsoftSql';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('mssqlUIAdapter: auto-registration', () => {
  it('registers under service key "mssql" on import', () => {
    expect(tryGetUIAdapter('mssql')).toBe(mssqlUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('mssql')).toBe(mssqlUIAdapter);
  });

  it('displayName is "Microsoft SQL Server"', () => {
    expect(mssqlUIAdapter.displayName).toBe('Microsoft SQL Server');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('mssqlUIAdapter: supported* introspection', () => {
  it('supportedResources returns [table, query]', () => {
    expect(mssqlUIAdapter.supportedResources()).toEqual(['table', 'query']);
  });

  it('supportedOperations(table) → 2 ops', () => {
    expect(mssqlUIAdapter.supportedOperations('table')).toEqual(['insert', 'update']);
  });

  it('supportedOperations(query) → 1 op', () => {
    expect(mssqlUIAdapter.supportedOperations('query')).toEqual(['execute']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(mssqlUIAdapter.supportedOperations('procedure')).toEqual([]);
    expect(mssqlUIAdapter.supportedOperations('view')).toEqual([]);
  });

  it('total ops = 3 (matches backend)', () => {
    let total = 0;
    for (const r of MSSQL_RESOURCES) {
      total += (MSSQL_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(3);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('mssqlUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(mssqlUIAdapter.actionProfile('database', 'drop')).toBeNull();
  });

  it('returns null for unsupported ops on table', () => {
    expect(mssqlUIAdapter.actionProfile('table', 'delete')).toBeNull();
    expect(mssqlUIAdapter.actionProfile('table', 'merge')).toBeNull();
  });

  it('returns null for unsupported ops on query', () => {
    expect(mssqlUIAdapter.actionProfile('query', 'create')).toBeNull();
  });

  it('table:insert → reciprocal + externalId', () => {
    const p = mssqlUIAdapter.actionProfile('table', 'insert');
    expect(p).toMatchObject({
      service: 'mssql', resource: 'table', operation: 'insert',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_rowsAffected');
  });

  it('table:update → outbound + needsIdentity', () => {
    const p = mssqlUIAdapter.actionProfile('table', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false,
    });
  });

  it('query:execute → inbound batch insertOnly', () => {
    const p = mssqlUIAdapter.actionProfile('query', 'execute');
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

describe('UI ↔ backend parity', () => {
  it('every UI profile matches backend actionProfile', () => {
    for (const resource of MSSQL_RESOURCES) {
      for (const op of MSSQL_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = mssqlUIAdapter.actionProfile(resource, op);
        const be = mssqlHandshakeAdapter.actionProfile(resource, op);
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
// Locators — 3-level chain database → schema → table
// ──────────────────────────────────────────────────────────────────

describe('mssqlLocators', () => {
  it('exports 3 locators with correct parent chain', () => {
    expect(mssqlLocators).toHaveLength(3);
    expect(mssqlLocators[0]!.id).toBe('database');
    expect(mssqlLocators[1]!.id).toBe('schema');
    expect(mssqlLocators[2]!.id).toBe('table');
  });

  it('database is root locator', () => {
    expect(mssqlLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('schema parent = database', () => {
    expect(mssqlLocators[1]!.parentLocatorId).toBe('database');
  });

  it('table parent = schema', () => {
    expect(mssqlLocators[2]!.parentLocatorId).toBe('schema');
  });

  it('database.buildFetchUrl encodes credentialId', () => {
    const url = mssqlLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/microsoftSql/databases?credentialId=cred%2Fspecial');
  });

  it('schema.buildFetchUrl returns null without parent value', () => {
    const url = mssqlLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('schema.buildFetchUrl includes database when parent set', () => {
    const url = mssqlLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { database: 'CustomerDB' },
    });
    expect(url).toBe('/api/services/microsoftSql/schemas?credentialId=abc&database=CustomerDB');
  });

  it('table.buildFetchUrl returns null without database OR schema', () => {
    expect(mssqlLocators[2]!.buildFetchUrl({
      credentialId: 'abc', parentValues: { database: 'X' },  // missing schema
    })).toBeNull();
    expect(mssqlLocators[2]!.buildFetchUrl({
      credentialId: 'abc', parentValues: { schema: 'dbo' },  // missing database
    })).toBeNull();
  });

  it('table.buildFetchUrl includes both parents when set', () => {
    const url = mssqlLocators[2]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { database: 'CustomerDB', schema: 'dbo' },
    });
    expect(url).toBe(
      '/api/services/microsoftSql/tables?credentialId=abc&database=CustomerDB&schema=dbo',
    );
  });

  it('database.parseResponse with state hint when not ONLINE', () => {
    const opts = mssqlLocators[0]!.parseResponse({
      success: true,
      databases: [
        { name: 'CustomerDB', state: 'ONLINE' },
        { name: 'OldDb',      state: 'OFFLINE' },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.label).toBe('CustomerDB');
    expect(opts[1]!.label).toBe('OldDb · OFFLINE');
  });

  it('schema.parseResponse with owner hint when different from name', () => {
    const opts = mssqlLocators[1]!.parseResponse({
      success: true,
      schemas: [
        { name: 'dbo',   owner: 'dbo' },
        { name: 'Sales', owner: 'admin' },
      ],
    });
    expect(opts[0]!.label).toBe('dbo');
    expect(opts[1]!.label).toBe('Sales · owner: admin');
  });

  it('table.parseResponse appends "view" hint for VIEWs', () => {
    const opts = mssqlLocators[2]!.parseResponse({
      success: true,
      tables: [
        { name: 'Customers',  schema: 'dbo', tableType: 'BASE TABLE' },
        { name: 'OrdersView', schema: 'dbo', tableType: 'VIEW' },
      ],
    });
    expect(opts[0]!.label).toBe('Customers');
    expect(opts[1]!.label).toBe('OrdersView · view');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      mssqlLocators[0]!.parseResponse({ success: false, error: 'auth failed' }),
    ).toThrow(/auth failed/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      mssqlLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'databases' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeColumn(over: Partial<MssqlColumnDescriptor>): MssqlColumnDescriptor {
  return {
    name:            over.name ?? 'X',
    ordinalPosition: over.ordinalPosition ?? 1,
    dataType:        over.dataType ?? 'nvarchar',
    nativeType:      over.nativeType ?? `mssql:${over.dataType ?? 'nvarchar'}`,
    nullable:        over.nullable ?? false,
    isIdentity:      over.isIdentity ?? false,
    isPrimaryKey:    over.isPrimaryKey ?? false,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'Name',
    serviceNativeType: over.serviceNativeType ?? 'mssql:nvarchar',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'name' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<MssqlSchemaData>;
}): HandshakeDraft {
  const schemaData: MssqlSchemaData = {
    resource: over.schemaData?.resource ?? over.resource ?? 'table',
    database: over.schemaData?.database ?? 'CustomerDB',
    schema:   over.schemaData?.schema ?? 'dbo',
    table:    over.schemaData?.table ?? {
      name: 'Customers', schema: 'dbo', tableType: 'BASE TABLE',
    },
    columns: over.schemaData?.columns ?? [],
    primaryKey: over.schemaData?.primaryKey ?? ['Id'],
    ...(over.schemaData?.identityColumn ? { identityColumn: over.schemaData.identityColumn } : { identityColumn: 'Id' }),
  };
  return {
    service:               'mssql',
    resource:              over.resource ?? 'table',
    operation:             over.operation ?? 'insert',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'Id' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'mssql',
      version: 'tsql',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for update
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — Rule 1: identity for update', () => {
  it('flags table:update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('table:update requires externalId'))).toBe(true);
  });

  it('does NOT flag table:insert (identity captured from response)', () => {
    const draft = makeDraft({
      operation: 'insert',
      identity: { kind: 'none' } as any,
      schemaData: { columns: [makeColumn({ name: 'Name' })] },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag query:execute (insertOnly batch)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', schema: undefined, table: undefined, primaryKey: undefined } as any,
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when table:update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' } as any,
      schemaData: { columns: [makeColumn({ name: 'Id', isPrimaryKey: true })] },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: IDENTITY column rejection
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — Rule 2: IDENTITY column rejection', () => {
  it('flags binding to IDENTITY column in insert', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'Id', dataType: 'int', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'Name' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'Id' }),
        makeBinding({ serviceField: 'Name' }),
      ],
    });
    const issues = validateMssqlBody(draft);
    const errs = issues.filter((i) => i.severity === 'error' && i.message.includes('IDENTITY'));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toMatch(/auto-increment/);
    expect(errs[0]!.message).toMatch(/Path A/);
  });

  it('does NOT flag IDENTITY columns in update (writes are valid via SET)', () => {
    // Update operations don't go through Rule 2 — IDENTITY can be in SET clause
    // (with SET IDENTITY_INSERT ON if needed). Adapter's PK exclusion handles
    // the typical case.
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'Id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'Name' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Id' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY'))).toBe(false);
  });

  it('does NOT flag non-IDENTITY columns', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'Name', isIdentity: false })] },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — Rule 3: drift detection', () => {
  it('warns on outbound binding to unknown column', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'Name' })] },
      outbound: [makeBinding({ serviceField: 'GhostColumn' })],
    });
    const issues = validateMssqlBody(draft);
    const drift = issues.filter((i) => i.code === 'unknown_service_field');
    expect(drift).toHaveLength(1);
    expect(drift[0]!.severity).toBe('warning');
    expect(drift[0]!.message).toMatch(/GhostColumn/);
  });

  it('does NOT warn for system request params', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'Name' })] },
      outbound: [
        makeBinding({ serviceField: 'database', serviceNativeType: 'mssql:database' }),
        makeBinding({ serviceField: 'schema',   serviceNativeType: 'mssql:schema' }),
        makeBinding({ serviceField: 'table',    serviceNativeType: 'mssql:table' }),
        makeBinding({ serviceField: 'limit',    serviceNativeType: 'mssql:limit' }),
        makeBinding({ serviceField: 'cursor',   serviceNativeType: 'mssql:cursor' }),
      ],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('skips drift detection for query:execute (no columns in snapshot)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: {
        resource: 'query', schema: undefined, table: undefined, columns: [], primaryKey: undefined,
      } as any,
      outbound: [makeBinding({ serviceField: 'anyValue' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: SQL injection lint (query:execute)
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — Rule 4: SQL injection lint', () => {
  function makeQueryDraft(querySql: string): HandshakeDraft {
    return makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: {
        resource: 'query', schema: undefined, table: undefined, columns: [], primaryKey: undefined,
      } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'mssql:query',
        source: { kind: 'static', value: querySql } as any,
      })],
    });
  }

  it('passes plain SELECT', () => {
    const issues = validateMssqlBody(makeQueryDraft('SELECT * FROM Customers'));
    expect(issues).toEqual([]);
  });

  it('passes SELECT with parametrized WHERE', () => {
    const issues = validateMssqlBody(makeQueryDraft(
      'SELECT Id FROM Customers WHERE Active = @active',
    ));
    expect(issues).toEqual([]);
  });

  it.each([
    ['DROP TABLE Customers',           'DROP'],
    ['drop database master',           'DROP'],
    ['TRUNCATE TABLE Orders',          'TRUNCATE'],
    ['CREATE TABLE Hack (x int)',      'CREATE'],
    ['ALTER TABLE Customers ADD x int', 'ALTER'],
    ['EXEC sp_executesql @sql',        'EXEC sp_/xp_'],
    ['GRANT SELECT ON Users TO public', 'GRANT'],
    ['BACKUP DATABASE master',         'BACKUP'],
    ['DBCC CHECKDB',                   'DBCC'],
    ['SHUTDOWN',                       'SHUTDOWN'],
  ])('flags DDL/control: %s', (sql, label) => {
    const issues = validateMssqlBody(makeQueryDraft(sql));
    const ddlIssues = issues.filter((i) => i.severity === 'error' && i.message.includes(label));
    expect(ddlIssues.length).toBeGreaterThan(0);
  });

  it('flags line comment `--`', () => {
    const issues = validateMssqlBody(makeQueryDraft('SELECT * FROM x -- evil'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('flags block comment `/* */`', () => {
    const issues = validateMssqlBody(makeQueryDraft('SELECT /* x */ 1'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('flags mid-query semicolon', () => {
    const issues = validateMssqlBody(makeQueryDraft('SELECT 1; SELECT 2'));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(true);
  });

  it('does NOT flag `;` inside string literal', () => {
    const issues = validateMssqlBody(makeQueryDraft("SELECT * FROM Notes WHERE body = 'a;b'"));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(false);
  });

  it('does NOT flag trailing semicolon', () => {
    const issues = validateMssqlBody(makeQueryDraft('SELECT 1;'));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(false);
  });

  it('skips lint when query is dynamic (property binding)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: {
        resource: 'query', schema: undefined, table: undefined, columns: [], primaryKey: undefined,
      } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'mssql:query',
        source: { kind: 'property', otProperty: 'queryFromOt' } as any,
      })],
    });
    // Even if the property happens to contain DDL at runtime, UI lint can't know.
    // Backend Fase 16.3 validateExecuteQuery will catch it at exec-time.
    const issues = validateMssqlBody(draft);
    expect(issues.filter((i) => i.message.includes('blocked'))).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: empty bindings warning (insert)
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — Rule 5: empty bindings warning', () => {
  it('warns on table:insert with no data bindings', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'Name' })] },
      outbound: [],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('does NOT warn when at least one non-IDENTITY data binding present', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'Name' })] },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('triggers warning when only IDENTITY column bound (no data fields)', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'Id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'Name' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Id' })],  // only IDENTITY → not counted as data
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('skips empty-bindings warning for non-insert ops', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' } as any,
      schemaData: { columns: [makeColumn({ name: 'Name' })] },
      outbound: [],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: composite/missing PK detection (update)
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — Rule 6: composite/missing PK', () => {
  it('flags composite PK (>1 column)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'OrderId' } as any,
      schemaData: {
        primaryKey: ['OrderId', 'LineItem'],
        columns: [
          makeColumn({ name: 'OrderId',  isPrimaryKey: true }),
          makeColumn({ name: 'LineItem', isPrimaryKey: true }),
          makeColumn({ name: 'Qty' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Qty' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.message.includes('composite primary key'))).toBe(true);
  });

  it('flags missing PK (empty array)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'X' } as any,
      schemaData: {
        primaryKey: [],
        columns: [makeColumn({ name: 'Name' })],
      },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.message.includes('no primary key'))).toBe(true);
  });

  it('passes when single-column PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'Id' } as any,
      schemaData: {
        primaryKey: ['Id'],
        columns: [
          makeColumn({ name: 'Id', isPrimaryKey: true }),
          makeColumn({ name: 'Name' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) =>
      i.message.includes('composite primary key') ||
      i.message.includes('no primary key')
    )).toBe(false);
  });

  it('does NOT check PK for non-update ops', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        primaryKey: [],  // would fail if Rule 6 ran on insert
        columns: [makeColumn({ name: 'Name' })],
      },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    const issues = validateMssqlBody(draft);
    expect(issues.some((i) => i.message.includes('primary key'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Sanity / opt-out
// ──────────────────────────────────────────────────────────────────

describe('validateMssqlBody — sanity', () => {
  it('returns [] for unknown operation', () => {
    const draft = makeDraft({ operation: 'futureFeature' });
    expect(validateMssqlBody(draft)).toEqual([]);
  });

  it('returns [] for ops on unknown resource', () => {
    const draft = makeDraft({ resource: 'database', operation: 'create' });
    expect(validateMssqlBody(draft)).toEqual([]);
  });

  it('valid insert with bindings produces no issues', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'Id', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'Name' }),
          makeColumn({ name: 'Email' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'Name' }),
        makeBinding({ serviceField: 'Email' }),
      ],
    });
    expect(validateMssqlBody(draft)).toEqual([]);
  });

  it('valid update with externalId + single PK produces no issues', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'Id' } as any,
      schemaData: {
        primaryKey: ['Id'],
        columns: [
          makeColumn({ name: 'Id', isPrimaryKey: true }),
          makeColumn({ name: 'Name' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'Name' })],
    });
    expect(validateMssqlBody(draft)).toEqual([]);
  });

  it('valid query:execute with safe SELECT produces no issues', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: {
        resource: 'query', schema: undefined, table: undefined, columns: [], primaryKey: undefined,
      } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'mssql:query',
        source: { kind: 'static', value: 'SELECT Id, Name FROM Customers WHERE Active = @active' } as any,
      })],
    });
    expect(validateMssqlBody(draft)).toEqual([]);
  });
});
