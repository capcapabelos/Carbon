// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/oracle.test.ts — Fase 18.3
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  ORACLE_OPERATIONS_PER_RESOURCE,
  ORACLE_RESOURCES,
  oracleLocators,
  oracleUIAdapter,
  validateOracleBody,
} from './oracle';
import type {
  HandshakeDraft,
  OracleColumnDescriptor,
  OracleSchemaData,
  OutboundBinding,
} from '@/lib/handshake/types';
import { oracleHandshakeAdapter } from '@/lib/handshake/adapters/oracle';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('oracleUIAdapter: auto-registration', () => {
  it('registers under service key "oracle" on import', () => {
    expect(tryGetUIAdapter('oracle')).toBe(oracleUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('oracle')).toBe(oracleUIAdapter);
  });

  it('displayName is "Oracle"', () => {
    expect(oracleUIAdapter.displayName).toBe('Oracle');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('oracleUIAdapter: supported* introspection', () => {
  it('supportedResources returns [table, query]', () => {
    expect(oracleUIAdapter.supportedResources()).toEqual(['table', 'query']);
  });

  it('supportedOperations(table) → 3 ops', () => {
    expect(oracleUIAdapter.supportedOperations('table')).toEqual(['insert', 'update', 'select']);
  });

  it('supportedOperations(query) → 1 op', () => {
    expect(oracleUIAdapter.supportedOperations('query')).toEqual(['execute']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(oracleUIAdapter.supportedOperations('package')).toEqual([]);
  });

  it('total ops = 4 (matches backend)', () => {
    let total = 0;
    for (const r of ORACLE_RESOURCES) {
      total += (ORACLE_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(4);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('oracleUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(oracleUIAdapter.actionProfile('package', 'execute')).toBeNull();
  });

  it('returns null for unsupported ops (handshake-out: delete/upsert/callProcedure)', () => {
    expect(oracleUIAdapter.actionProfile('table', 'delete')).toBeNull();
    expect(oracleUIAdapter.actionProfile('table', 'upsert')).toBeNull();
    expect(oracleUIAdapter.actionProfile('table', 'merge')).toBeNull();
    expect(oracleUIAdapter.actionProfile('procedure', 'call')).toBeNull();
    expect(oracleUIAdapter.actionProfile('query', 'create')).toBeNull();
  });

  it('table:insert → reciprocal + externalId', () => {
    const p = oracleUIAdapter.actionProfile('table', 'insert');
    expect(p).toMatchObject({
      service: 'oracle', resource: 'table', operation: 'insert',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_externalId');
    expect(p?.staticResponseFields).toContain('_rowsAffected');
  });

  it('table:update → outbound + needsIdentity', () => {
    const p = oracleUIAdapter.actionProfile('table', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_rowsAffected');
  });

  it('table:select → inbound batch insertOnly', () => {
    const p = oracleUIAdapter.actionProfile('table', 'select');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
  });

  it('query:execute → inbound batch insertOnly', () => {
    const p = oracleUIAdapter.actionProfile('query', 'execute');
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
    for (const resource of ORACLE_RESOURCES) {
      for (const op of ORACLE_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = oracleUIAdapter.actionProfile(resource, op);
        const be = oracleHandshakeAdapter.actionProfile(resource, op);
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
// Locators — 2-level chain schema → table (NO database — Schema=Owner)
// ──────────────────────────────────────────────────────────────────

describe('oracleLocators', () => {
  it('exports 2 locators with correct parent chain', () => {
    expect(oracleLocators).toHaveLength(2);
    expect(oracleLocators[0]!.id).toBe('schema');
    expect(oracleLocators[1]!.id).toBe('table');
  });

  it('schema is root locator (NO database parent — Oracle Schema=Owner)', () => {
    expect(oracleLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('table parent = schema', () => {
    expect(oracleLocators[1]!.parentLocatorId).toBe('schema');
  });

  it('schema.buildFetchUrl encodes credentialId', () => {
    const url = oracleLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/oracle/schemas?credentialId=cred%2Fspecial');
  });

  it('table.buildFetchUrl returns null without parent value', () => {
    const url = oracleLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('table.buildFetchUrl includes schema when parent set', () => {
    const url = oracleLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { schema: 'HR' },
    });
    expect(url).toBe('/api/services/oracle/tables?credentialId=abc&schema=HR');
  });

  it('schema.parseResponse with tablespace hint when not USERS', () => {
    const opts = oracleLocators[0]!.parseResponse({
      success: true,
      schemas: [
        { name: 'HR',     defaultTablespace: 'USERS' },
        { name: 'LEGACY', defaultTablespace: 'TBS_DATA01' },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.label).toBe('HR');                          // USERS silent (default)
    expect(opts[1]!.label).toBe('LEGACY · TBS_DATA01');          // non-default surfaced
  });

  it('table.parseResponse appends "view" hint for VIEWs', () => {
    const opts = oracleLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'EMPLOYEES', schema: 'HR', tableType: 'TABLE',  estimatedRows: 1500 },
        { name: 'V_REPORT',  schema: 'HR', tableType: 'VIEW' },
      ],
    });
    expect(opts[0]!.label).toBe('EMPLOYEES · ~1.5K rows');
    expect(opts[1]!.label).toBe('V_REPORT · view');
  });

  it('table.parseResponse formats large row counts with M suffix', () => {
    const opts = oracleLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'LARGE_FACT', schema: 'HR', tableType: 'TABLE', estimatedRows: 12_500_000 },
        { name: 'TINY',       schema: 'HR', tableType: 'TABLE', estimatedRows: 5 },
      ],
    });
    expect(opts[0]!.label).toBe('LARGE_FACT · ~12.5M rows');
    expect(opts[1]!.label).toBe('TINY · ~5 rows');
  });

  it('table.parseResponse omits row count when 0 or missing', () => {
    const opts = oracleLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'EMPTY', schema: 'HR', tableType: 'TABLE', estimatedRows: 0 },
        { name: 'NEW',   schema: 'HR', tableType: 'TABLE' },
      ],
    });
    expect(opts[0]!.label).toBe('EMPTY');
    expect(opts[1]!.label).toBe('NEW');
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      oracleLocators[0]!.parseResponse({ success: false, error: 'ORA-01017: invalid creds' }),
    ).toThrow(/ORA-01017/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      oracleLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'schemas' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeColumn(over: Partial<OracleColumnDescriptor>): OracleColumnDescriptor {
  const dataType = over.dataType ?? 'varchar2';
  return {
    name:            over.name ?? 'X',
    ordinalPosition: over.ordinalPosition ?? 1,
    dataType,
    nativeType:      over.nativeType ?? `oracle:${dataType}`,
    rawDataType:     over.rawDataType ?? dataType.toUpperCase(),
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
    serviceField:      over.serviceField ?? 'EMAIL',
    serviceNativeType: over.serviceNativeType ?? 'oracle:varchar2',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'email' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<OracleSchemaData>;
}): HandshakeDraft {
  const schemaData: OracleSchemaData = {
    resource: over.schemaData?.resource ?? over.resource ?? 'table',
    schema:   over.schemaData?.schema ?? 'HR',
    table:    over.schemaData?.table ?? {
      name: 'EMPLOYEES', schema: 'HR', tableType: 'TABLE',
    },
    columns: over.schemaData?.columns ?? [],
    primaryKey: over.schemaData?.primaryKey ?? ['ID'],
    ...(over.schemaData?.identityColumn !== undefined
      ? { identityColumn: over.schemaData.identityColumn }
      : { identityColumn: 'ID' }),
  };
  return {
    service:               'oracle',
    resource:              over.resource ?? 'table',
    operation:             over.operation ?? 'insert',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'ID' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'oracle',
      version: 'oracle19c+',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for update
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — Rule 1: identity for update', () => {
  it('flags table:update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('table:update requires externalId'))).toBe(true);
  });

  it('does NOT flag table:insert (identity captured from RETURNING)', () => {
    const draft = makeDraft({
      operation: 'insert',
      identity: { kind: 'none' } as any,
      schemaData: { columns: [makeColumn({ name: 'EMAIL' })] },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag table:select (insertOnly batch)', () => {
    const draft = makeDraft({
      resource: 'table', operation: 'select',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag query:execute', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when table:update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'ID' } as any,
      schemaData: { columns: [makeColumn({ name: 'ID', isPrimaryKey: true })] },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: IDENTITY column rejection (Oracle 12c+ GENERATED AS IDENTITY)
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — Rule 2: IDENTITY rejection', () => {
  it('flags binding to IDENTITY column in insert', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'ID', dataType: 'number', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'EMAIL' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'ID', serviceNativeType: 'oracle:number' }),
        makeBinding({ serviceField: 'EMAIL' }),
      ],
    });
    const issues = validateOracleBody(draft);
    const errs = issues.filter((i) => i.severity === 'error' && i.message.includes('IDENTITY'));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toMatch(/RETURNING/);
    expect(errs[0]!.message).toMatch(/Path A/);
  });

  it('does NOT flag IDENTITY in update (writes valid via SET)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'ID' } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'ID', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'EMAIL' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'ID', serviceNativeType: 'oracle:number' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY column'))).toBe(false);
  });

  it('does NOT flag non-IDENTITY columns', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'EMAIL', isIdentity: false })] },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.message.includes('IDENTITY column'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — Rule 3: drift detection', () => {
  it('warns on outbound binding to unknown column', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'EMAIL' })] },
      outbound: [makeBinding({ serviceField: 'GHOST_COLUMN' })],
    });
    const issues = validateOracleBody(draft);
    const drift = issues.filter((i) => i.code === 'unknown_service_field');
    expect(drift).toHaveLength(1);
    expect(drift[0]!.severity).toBe('warning');
    expect(drift[0]!.message).toMatch(/GHOST_COLUMN/);
    expect(drift[0]!.message).toMatch(/UPPERCASE/);   // Oracle case-sensitivity hint
  });

  it('does NOT warn for system request params (schema/table/limit/cursor/offset/identityColumn/returningColumn)', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'EMAIL' })] },
      outbound: [
        makeBinding({ serviceField: 'schema',          serviceNativeType: 'oracle:schema' }),
        makeBinding({ serviceField: 'table',           serviceNativeType: 'oracle:table' }),
        makeBinding({ serviceField: 'limit',           serviceNativeType: 'oracle:limit' }),
        makeBinding({ serviceField: 'cursor',          serviceNativeType: 'oracle:cursor' }),
        makeBinding({ serviceField: 'offset',          serviceNativeType: 'oracle:offset' }),
        makeBinding({ serviceField: 'identityColumn',  serviceNativeType: 'oracle:varchar2' }),
        makeBinding({ serviceField: 'returningColumn', serviceNativeType: 'oracle:varchar2' }),
      ],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('skips drift detection for query:execute (no columns)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({ serviceField: 'anyValue' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: SQL injection lint (query:execute) — mirror del shared guard
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — Rule 4: SQL injection lint', () => {
  function makeQueryDraft(querySql: string): HandshakeDraft {
    return makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'oracle:query',
        source: { kind: 'static', value: querySql } as any,
      })],
    });
  }

  it('passes plain SELECT FROM DUAL', () => {
    expect(validateOracleBody(makeQueryDraft('SELECT 1 FROM DUAL'))).toEqual([]);
  });

  it('passes parametrized SELECT with `:p0`', () => {
    expect(validateOracleBody(
      makeQueryDraft('SELECT * FROM HR.EMPLOYEES WHERE ID = :p0')
    )).toEqual([]);
  });

  it.each([
    ['DROP TABLE HR.EMPLOYEES',                     'DROP'],
    ['TRUNCATE TABLE ORDERS',                       'TRUNCATE'],
    ['CREATE TABLE T (ID NUMBER)',                  'CREATE'],
    ['ALTER TABLE T ADD (X NUMBER)',                'ALTER'],
    ['ALTER SYSTEM FLUSH SHARED_POOL',              'ALTER SYSTEM'],
    ['ALTER SESSION SET CURRENT_SCHEMA = SYS',      'ALTER SESSION'],
    ['BEGIN NULL END',                              'BEGIN'],
    ['DECLARE X NUMBER BEGIN END',                  'DECLARE'],
    ["EXECUTE IMMEDIATE 'DROP TABLE T'",             'EXECUTE IMMEDIATE'],
    ['CALL HR.MY_PROC()',                           'CALL'],
    ['SELECT DBMS_SCHEDULER.STIME() FROM DUAL',     'DBMS_SCHEDULER'],
    ["SELECT UTL_HTTP.REQUEST('http://evil') FROM DUAL", 'UTL_HTTP'],
    ["SELECT UTL_FILE.FOPEN('DIR','f','R') FROM DUAL",   'UTL_FILE'],
    ["SELECT BFILENAME('DIR','f') FROM DUAL",            'BFILENAME'],
    ['GRANT SELECT ON T TO PUBLIC',                 'GRANT'],
    ['REVOKE SELECT ON T FROM PUBLIC',              'REVOKE'],
    ['ALTER USER X IDENTIFIED BY newpass',          'IDENTIFIED BY'],
    ['LOCK TABLE T IN EXCLUSIVE MODE',              'LOCK TABLE'],
    ['SHUTDOWN IMMEDIATE',                          'SHUTDOWN'],
    ['PURGE RECYCLEBIN',                            'PURGE'],
    ['SELECT * FROM EMP CONNECT BY PRIOR ID = MGR_ID', 'CONNECT BY'],
  ])('flags Oracle-specific: %s', (sql) => {
    const issues = validateOracleBody(makeQueryDraft(sql));
    expect(issues.some((i) => i.severity === 'error' && i.message.includes('blocked'))).toBe(true);
  });

  it('flags `--` line comment', () => {
    const issues = validateOracleBody(makeQueryDraft('SELECT * FROM DUAL -- evil'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('flags `/* */` block comment', () => {
    const issues = validateOracleBody(makeQueryDraft('SELECT /* x */ 1 FROM DUAL'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('does NOT flag `#` (Oracle no tiene `#` line comment — solo MySQL)', () => {
    // # is allowed inside string literal — should not trigger comment check
    const issues = validateOracleBody(makeQueryDraft("SELECT * FROM DUAL WHERE A = 'x#y'"));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(false);
  });

  it('flags mid-query semicolon', () => {
    const issues = validateOracleBody(makeQueryDraft('SELECT 1 FROM DUAL; SELECT 2 FROM DUAL'));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(true);
  });

  it('does NOT flag `;` inside single-quoted literal', () => {
    const issues = validateOracleBody(
      makeQueryDraft("SELECT * FROM NOTES WHERE BODY = 'a;b'")
    );
    expect(issues.some((i) => i.message.includes('separator'))).toBe(false);
  });

  it('does NOT flag `;` inside Q-quote literal q\'[...]\'', () => {
    const issues = validateOracleBody(
      makeQueryDraft("SELECT * FROM NOTES WHERE BODY = q'[a;b]'")
    );
    expect(issues.some((i) => i.message.includes('separator'))).toBe(false);
  });

  it('does NOT flag trailing semicolon', () => {
    expect(validateOracleBody(makeQueryDraft('SELECT 1 FROM DUAL;'))).toEqual([]);
  });

  it('skips lint when query is dynamic (property binding)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'oracle:query',
        source: { kind: 'property', otProperty: 'queryFromOt' } as any,
      })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.filter((i) => i.message.includes('blocked'))).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: empty bindings warning (insert)
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — Rule 5: empty bindings warning', () => {
  it('warns on table:insert with no data bindings', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'EMAIL' })] },
      outbound: [],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('does NOT warn when at least one non-IDENTITY binding present', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'EMAIL' })] },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('triggers warning when only IDENTITY column bound (will be rejected by Rule 2)', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'ID', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'EMAIL' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'ID', serviceNativeType: 'oracle:number' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('skips empty-bindings warning for non-insert ops', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'ID' } as any,
      schemaData: { columns: [makeColumn({ name: 'EMAIL' })] },
      outbound: [],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: composite/missing PK detection (update)
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — Rule 6: composite/missing PK', () => {
  it('flags composite PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'ORDER_ID' } as any,
      schemaData: {
        primaryKey: ['ORDER_ID', 'LINE_NO'],
        columns: [
          makeColumn({ name: 'ORDER_ID', isPrimaryKey: true }),
          makeColumn({ name: 'LINE_NO',  isPrimaryKey: true }),
          makeColumn({ name: 'QTY' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'QTY' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.message.includes('composite primary key'))).toBe(true);
  });

  it('flags missing PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'X' } as any,
      schemaData: {
        primaryKey: [],
        columns: [makeColumn({ name: 'EMAIL' })],
      },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.message.includes('no primary key'))).toBe(true);
  });

  it('passes when single-column PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'ID' } as any,
      schemaData: {
        primaryKey: ['ID'],
        columns: [
          makeColumn({ name: 'ID', isPrimaryKey: true }),
          makeColumn({ name: 'EMAIL' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) =>
      i.message.includes('composite primary key') ||
      i.message.includes('no primary key')
    )).toBe(false);
  });

  it('does NOT check PK for non-update ops', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        primaryKey: [],
        columns: [makeColumn({ name: 'EMAIL' })],
      },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues.some((i) => i.message.includes('primary key'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Sanity / opt-out
// ──────────────────────────────────────────────────────────────────

describe('validateOracleBody — sanity', () => {
  it('returns [] for unknown operation', () => {
    const draft = makeDraft({ operation: 'futureFeature' });
    expect(validateOracleBody(draft)).toEqual([]);
  });

  it('returns [] for ops on unknown resource', () => {
    const draft = makeDraft({ resource: 'package', operation: 'execute' });
    expect(validateOracleBody(draft)).toEqual([]);
  });

  it('valid insert with bindings produces no issues', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'ID', isIdentity: true, isPrimaryKey: true }),
          makeColumn({ name: 'EMAIL' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    const issues = validateOracleBody(draft);
    expect(issues).toEqual([]);
  });

  it('valid update with single-PK and externalId produces no issues', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'ID' } as any,
      schemaData: {
        primaryKey: ['ID'],
        columns: [
          makeColumn({ name: 'ID', isPrimaryKey: true }),
          makeColumn({ name: 'EMAIL' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'EMAIL' })],
    });
    expect(validateOracleBody(draft)).toEqual([]);
  });

  it('valid query:execute with safe SQL produces no issues', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'oracle:query',
        source: { kind: 'static', value: 'SELECT * FROM HR.EMPLOYEES WHERE ID = :p0' } as any,
      })],
    });
    expect(validateOracleBody(draft)).toEqual([]);
  });
});
