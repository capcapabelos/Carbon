// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/mysql.test.ts — Fase 17.5
// ═══════════════════════════════════════════════════════════════════

import { describe, expect, it } from 'vitest';

// IMPORTANT: importing the adapter module registers it as a side effect.
import {
  MYSQL_OPERATIONS_PER_RESOURCE,
  MYSQL_RESOURCES,
  mysqlLocators,
  mysqlUIAdapter,
  validateMysqlBody,
} from './mysql';
import type {
  HandshakeDraft,
  MysqlColumnDescriptor,
  MysqlSchemaData,
  OutboundBinding,
} from '@/lib/handshake/types';
import { mysqlHandshakeAdapter } from '@/lib/handshake/adapters/mysql';
import { getUIAdapter, tryGetUIAdapter } from './registry';

// ──────────────────────────────────────────────────────────────────
// Auto-registration
// ──────────────────────────────────────────────────────────────────

describe('mysqlUIAdapter: auto-registration', () => {
  it('registers under service key "mysql" on import', () => {
    expect(tryGetUIAdapter('mysql')).toBe(mysqlUIAdapter);
  });

  it('getUIAdapter returns same instance', () => {
    expect(getUIAdapter('mysql')).toBe(mysqlUIAdapter);
  });

  it('displayName is "MySQL"', () => {
    expect(mysqlUIAdapter.displayName).toBe('MySQL');
  });
});

// ──────────────────────────────────────────────────────────────────
// supportedResources / supportedOperations
// ──────────────────────────────────────────────────────────────────

describe('mysqlUIAdapter: supported* introspection', () => {
  it('supportedResources returns [table, query]', () => {
    expect(mysqlUIAdapter.supportedResources()).toEqual(['table', 'query']);
  });

  it('supportedOperations(table) → 3 ops', () => {
    expect(mysqlUIAdapter.supportedOperations('table')).toEqual(['insert', 'update', 'select']);
  });

  it('supportedOperations(query) → 1 op', () => {
    expect(mysqlUIAdapter.supportedOperations('query')).toEqual(['execute']);
  });

  it('supportedOperations for unknown resource returns []', () => {
    expect(mysqlUIAdapter.supportedOperations('database')).toEqual([]);
  });

  it('total ops = 4 (matches backend)', () => {
    let total = 0;
    for (const r of MYSQL_RESOURCES) {
      total += (MYSQL_OPERATIONS_PER_RESOURCE[r] ?? []).length;
    }
    expect(total).toBe(4);
  });
});

// ──────────────────────────────────────────────────────────────────
// actionProfile matrix
// ──────────────────────────────────────────────────────────────────

describe('mysqlUIAdapter.actionProfile', () => {
  it('returns null for unknown resource', () => {
    expect(mysqlUIAdapter.actionProfile('database', 'drop')).toBeNull();
  });

  it('returns null for unsupported ops', () => {
    expect(mysqlUIAdapter.actionProfile('table', 'delete')).toBeNull();
    expect(mysqlUIAdapter.actionProfile('table', 'merge')).toBeNull();
    expect(mysqlUIAdapter.actionProfile('query', 'create')).toBeNull();
  });

  it('table:insert → reciprocal + externalId', () => {
    const p = mysqlUIAdapter.actionProfile('table', 'insert');
    expect(p).toMatchObject({
      service: 'mysql', resource: 'table', operation: 'insert',
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_insertId');
  });

  it('table:update → outbound + needsIdentity', () => {
    const p = mysqlUIAdapter.actionProfile('table', 'update');
    expect(p).toMatchObject({
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false,
    });
    expect(p?.staticResponseFields).toContain('_changedRows');
  });

  it('table:select → inbound batch insertOnly', () => {
    const p = mysqlUIAdapter.actionProfile('table', 'select');
    expect(p).toMatchObject({
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    });
  });

  it('query:execute → inbound batch insertOnly', () => {
    const p = mysqlUIAdapter.actionProfile('query', 'execute');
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
    for (const resource of MYSQL_RESOURCES) {
      for (const op of MYSQL_OPERATIONS_PER_RESOURCE[resource] ?? []) {
        const ui = mysqlUIAdapter.actionProfile(resource, op);
        const be = mysqlHandshakeAdapter.actionProfile(resource, op);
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
// Locators — 2-level chain database → table
// ──────────────────────────────────────────────────────────────────

describe('mysqlLocators', () => {
  it('exports 2 locators with correct parent chain', () => {
    expect(mysqlLocators).toHaveLength(2);
    expect(mysqlLocators[0]!.id).toBe('database');
    expect(mysqlLocators[1]!.id).toBe('table');
  });

  it('database is root locator', () => {
    expect(mysqlLocators[0]!.parentLocatorId).toBeUndefined();
  });

  it('table parent = database', () => {
    expect(mysqlLocators[1]!.parentLocatorId).toBe('database');
  });

  it('database.buildFetchUrl encodes credentialId', () => {
    const url = mysqlLocators[0]!.buildFetchUrl({
      credentialId: 'cred/special',
      parentValues: {},
    });
    expect(url).toBe('/api/services/mysql/databases?credentialId=cred%2Fspecial');
  });

  it('table.buildFetchUrl returns null without parent value', () => {
    const url = mysqlLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: {},
    });
    expect(url).toBeNull();
  });

  it('table.buildFetchUrl includes database when parent set', () => {
    const url = mysqlLocators[1]!.buildFetchUrl({
      credentialId: 'abc',
      parentValues: { database: 'app_db' },
    });
    expect(url).toBe('/api/services/mysql/tables?credentialId=abc&database=app_db');
  });

  it('database.parseResponse with charset hint when not utf8mb4', () => {
    const opts = mysqlLocators[0]!.parseResponse({
      success: true,
      databases: [
        { name: 'app_db',    defaultCharset: 'utf8mb4' },
        { name: 'legacy_db', defaultCharset: 'latin1' },
      ],
    });
    expect(opts).toHaveLength(2);
    expect(opts[0]!.label).toBe('app_db');                  // utf8mb4 silent (default)
    expect(opts[1]!.label).toBe('legacy_db · latin1');       // non-default surfaced
  });

  it('table.parseResponse appends "view" hint for VIEWs', () => {
    const opts = mysqlLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'orders',     database: 'app_db', tableType: 'BASE TABLE', engine: 'InnoDB' },
        { name: 'order_view', database: 'app_db', tableType: 'VIEW' },
      ],
    });
    expect(opts[0]!.label).toBe('orders');
    expect(opts[1]!.label).toBe('order_view · view');
  });

  it('table.parseResponse appends engine hint for non-InnoDB tables', () => {
    const opts = mysqlLocators[1]!.parseResponse({
      success: true,
      tables: [
        { name: 'logs',     database: 'app_db', tableType: 'BASE TABLE', engine: 'MyISAM' },
        { name: 'modern',   database: 'app_db', tableType: 'BASE TABLE', engine: 'InnoDB' },
      ],
    });
    expect(opts[0]!.label).toBe('logs · MyISAM');
    expect(opts[1]!.label).toBe('modern');                  // InnoDB silent (default)
  });

  it('parseResponse throws on success=false', () => {
    expect(() =>
      mysqlLocators[0]!.parseResponse({ success: false, error: 'auth failed' }),
    ).toThrow(/auth failed/);
  });

  it('parseResponse throws on missing list', () => {
    expect(() =>
      mysqlLocators[0]!.parseResponse({ success: true }),
    ).toThrow(/missing 'databases' array/);
  });
});

// ──────────────────────────────────────────────────────────────────
// validateBody — fixtures
// ──────────────────────────────────────────────────────────────────

function makeColumn(over: Partial<MysqlColumnDescriptor>): MysqlColumnDescriptor {
  const dataType = over.dataType ?? 'varchar';
  return {
    name:            over.name ?? 'X',
    ordinalPosition: over.ordinalPosition ?? 1,
    dataType,
    nativeType:      over.nativeType ?? `mysql:${dataType}`,
    nullable:        over.nullable ?? false,
    columnType:      over.columnType ?? `${dataType}(255)`,
    unsigned:        over.unsigned ?? false,
    isAutoIncrement: over.isAutoIncrement ?? false,
    isPrimaryKey:    over.isPrimaryKey ?? false,
    ...over,
  };
}

function makeBinding(over: Partial<OutboundBinding>): OutboundBinding {
  return {
    id:                over.id ?? 'b1',
    handshakeId:       over.handshakeId ?? 'h1',
    serviceField:      over.serviceField ?? 'email',
    serviceNativeType: over.serviceNativeType ?? 'mysql:varchar',
    required:          over.required ?? false,
    source:            over.source ?? { kind: 'property', otProperty: 'email' },
    sortOrder:         over.sortOrder ?? 0,
  };
}

function makeDraft(over: Partial<HandshakeDraft> & {
  schemaData?: Partial<MysqlSchemaData>;
}): HandshakeDraft {
  const schemaData: MysqlSchemaData = {
    resource: over.schemaData?.resource ?? over.resource ?? 'table',
    database: over.schemaData?.database ?? 'app_db',
    table:    over.schemaData?.table ?? {
      name: 'users', database: 'app_db', tableType: 'BASE TABLE',
    },
    columns: over.schemaData?.columns ?? [],
    primaryKey: over.schemaData?.primaryKey ?? ['id'],
    ...(over.schemaData?.autoIncrementColumn !== undefined
      ? { autoIncrementColumn: over.schemaData.autoIncrementColumn }
      : { autoIncrementColumn: 'id' }),
  };
  return {
    service:               'mysql',
    resource:              over.resource ?? 'table',
    operation:             over.operation ?? 'insert',
    contract:              over.contract ?? 'reciprocal',
    identity:              over.identity ?? { kind: 'externalId', value: 'placeholder', serviceField: 'id' },
    outbound:              over.outbound ?? [],
    inbound:               over.inbound ?? [],
    serviceSchemaSnapshot: {
      service: 'mysql',
      version: 'mysql8',
      discoveredAt: new Date().toISOString(),
      serviceData: schemaData,
    },
  } as unknown as HandshakeDraft;
}

// ──────────────────────────────────────────────────────────────────
// Rule 1: identity for update
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 1: identity for update', () => {
  it('flags table:update without externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity'
      && i.message.includes('table:update requires externalId'))).toBe(true);
  });

  it('does NOT flag table:insert (identity captured from response)', () => {
    const draft = makeDraft({
      operation: 'insert',
      identity: { kind: 'none' } as any,
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag table:select (insertOnly batch)', () => {
    const draft = makeDraft({
      resource: 'table', operation: 'select',
      identity: { kind: 'insertOnly' } as any,
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('does NOT flag query:execute', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });

  it('passes when table:update has externalId identity', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'id' } as any,
      schemaData: { columns: [makeColumn({ name: 'id', isPrimaryKey: true })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'invalid_identity')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 2: AUTO_INCREMENT column rejection
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 2: AUTO_INCREMENT rejection', () => {
  it('flags binding to AUTO_INCREMENT column in insert', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'id', dataType: 'int', isAutoIncrement: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'id', serviceNativeType: 'mysql:int' }),
        makeBinding({ serviceField: 'email' }),
      ],
    });
    const issues = validateMysqlBody(draft);
    const errs = issues.filter((i) => i.severity === 'error' && i.message.includes('AUTO_INCREMENT'));
    expect(errs).toHaveLength(1);
    expect(errs[0]!.message).toMatch(/result\.insertId/);
    expect(errs[0]!.message).toMatch(/Path A/);
  });

  it('does NOT flag AUTO_INCREMENT in update (writes valid via SET if needed)', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isAutoIncrement: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'id', serviceNativeType: 'mysql:int' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('AUTO_INCREMENT'))).toBe(false);
  });

  it('does NOT flag non-AUTO_INCREMENT columns', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'email', isAutoIncrement: false })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('AUTO_INCREMENT'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 3: drift detection
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 3: drift detection', () => {
  it('warns on outbound binding to unknown column', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'GhostColumn' })],
    });
    const issues = validateMysqlBody(draft);
    const drift = issues.filter((i) => i.code === 'unknown_service_field');
    expect(drift).toHaveLength(1);
    expect(drift[0]!.severity).toBe('warning');
    expect(drift[0]!.message).toMatch(/GhostColumn/);
  });

  it('does NOT warn for system request params', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [
        makeBinding({ serviceField: 'database', serviceNativeType: 'mysql:database' }),
        makeBinding({ serviceField: 'table',    serviceNativeType: 'mysql:table' }),
        makeBinding({ serviceField: 'limit',    serviceNativeType: 'mysql:limit' }),
        makeBinding({ serviceField: 'cursor',   serviceNativeType: 'mysql:cursor' }),
        makeBinding({ serviceField: 'offset',   serviceNativeType: 'mysql:offset' }),
      ],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });

  it('skips drift detection for query:execute (no columns)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({ serviceField: 'anyValue' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'unknown_service_field')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 4: SQL injection lint (query:execute) — mirror del shared guard
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 4: SQL injection lint', () => {
  function makeQueryDraft(querySql: string): HandshakeDraft {
    return makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'mysql:query',
        source: { kind: 'static', value: querySql } as any,
      })],
    });
  }

  it('passes plain SELECT', () => {
    expect(validateMysqlBody(makeQueryDraft('SELECT * FROM users'))).toEqual([]);
  });

  it('passes parametrized SELECT with `?`', () => {
    expect(validateMysqlBody(makeQueryDraft('SELECT id FROM users WHERE active = ?'))).toEqual([]);
  });

  it.each([
    ['DROP TABLE users',                         'DROP'],
    ['TRUNCATE orders',                          'TRUNCATE'],
    ['CREATE TEMPORARY TABLE t (id int)',        'CREATE'],
    ['ALTER TABLE x ADD col int',                'ALTER'],
    ['CALL sys_eval(\'whoami\')',                'CALL'],
    ['SELECT LOAD_FILE(\'/etc/passwd\')',         'LOAD_FILE'],
    ["SELECT * FROM users INTO OUTFILE '/x.csv'", 'INTO OUTFILE'],
    ["LOAD DATA INFILE '/x.csv' INTO TABLE t",   'LOAD DATA INFILE'],
    ['GRANT SELECT TO public',                   'GRANT'],
    ['SET GLOBAL max_connections = 1',           'SET GLOBAL'],
    ['SHUTDOWN',                                 'SHUTDOWN'],
    ['LOCK TABLES users WRITE',                  'LOCK TABLES'],
    ['START SLAVE',                              'replication'],
  ])('flags MySQL-specific: %s', (sql) => {
    const issues = validateMysqlBody(makeQueryDraft(sql));
    expect(issues.some((i) => i.severity === 'error' && i.message.includes('blocked'))).toBe(true);
  });

  it('flags `--` line comment', () => {
    const issues = validateMysqlBody(makeQueryDraft('SELECT * FROM x -- evil'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('flags MySQL-specific `#` line comment', () => {
    const issues = validateMysqlBody(makeQueryDraft('SELECT 1 # evil'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('flags `/* */` block comment', () => {
    const issues = validateMysqlBody(makeQueryDraft('SELECT /* x */ 1'));
    expect(issues.some((i) => i.message.includes('comment markers'))).toBe(true);
  });

  it('flags mid-query semicolon', () => {
    const issues = validateMysqlBody(makeQueryDraft('SELECT 1; SELECT 2'));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(true);
  });

  it('does NOT flag `;` inside single-quoted literal', () => {
    const issues = validateMysqlBody(makeQueryDraft("SELECT * FROM notes WHERE body = 'a;b'"));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(false);
  });

  it('does NOT flag `;` inside double-quoted literal (MySQL non-ANSI)', () => {
    const issues = validateMysqlBody(makeQueryDraft('SELECT * FROM notes WHERE body = "a;b"'));
    expect(issues.some((i) => i.message.includes('separator'))).toBe(false);
  });

  it('does NOT flag trailing semicolon', () => {
    expect(validateMysqlBody(makeQueryDraft('SELECT 1;'))).toEqual([]);
  });

  it('skips lint when query is dynamic (property binding)', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'mysql:query',
        source: { kind: 'property', otProperty: 'queryFromOt' } as any,
      })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.filter((i) => i.message.includes('blocked'))).toHaveLength(0);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 5: ENUM value validation
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 5: ENUM value validation', () => {
  it('warns when static value not in allowed enumValues', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [makeColumn({
          name: 'status', dataType: 'enum', nativeType: 'mysql:enum',
          enumValues: ['active', 'pending', 'closed'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'status', serviceNativeType: 'mysql:enum',
        source: { kind: 'static', value: 'unknown' } as any,
      })],
    });
    const issues = validateMysqlBody(draft);
    const enumIssues = issues.filter((i) => i.message.includes('not in allowed'));
    expect(enumIssues).toHaveLength(1);
    expect(enumIssues[0]!.severity).toBe('warning');
    expect(enumIssues[0]!.message).toMatch(/active, pending, closed/);
    expect(enumIssues[0]!.message).toMatch(/Data truncated/);
  });

  it('passes when static value matches allowed values', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [makeColumn({
          name: 'status', dataType: 'enum', nativeType: 'mysql:enum',
          enumValues: ['active', 'pending'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'status', serviceNativeType: 'mysql:enum',
        source: { kind: 'static', value: 'active' } as any,
      })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('skips validation when source is dynamic (property binding)', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [makeColumn({
          name: 'status', dataType: 'enum', nativeType: 'mysql:enum',
          enumValues: ['a', 'b'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'status', serviceNativeType: 'mysql:enum',
        source: { kind: 'property', otProperty: 'status' } as any,
      })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('skips validation when enumValues not populated', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [makeColumn({
          name: 'status', dataType: 'enum', nativeType: 'mysql:enum',
          // enumValues: undefined
        })],
      },
      outbound: [makeBinding({
        serviceField: 'status', serviceNativeType: 'mysql:enum',
        source: { kind: 'static', value: 'whatever' } as any,
      })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('not in allowed'))).toBe(false);
  });

  it('truncates preview when enumValues exceed 5', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [makeColumn({
          name: 'state', dataType: 'enum', nativeType: 'mysql:enum',
          enumValues: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
        })],
      },
      outbound: [makeBinding({
        serviceField: 'state', serviceNativeType: 'mysql:enum',
        source: { kind: 'static', value: 'Z' } as any,
      })],
    });
    const issues = validateMysqlBody(draft);
    const enumIssue = issues.find((i) => i.message.includes('not in allowed'))!;
    expect(enumIssue.message).toMatch(/A, B, C, D, E, …/);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 6: empty bindings warning (insert)
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 6: empty bindings warning', () => {
  it('warns on table:insert with no data bindings', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('does NOT warn when at least one non-AUTO_INCREMENT binding present', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });

  it('triggers warning when only AUTO_INCREMENT column bound', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isAutoIncrement: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'id', serviceNativeType: 'mysql:int' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(true);
  });

  it('skips empty-bindings warning for non-insert ops', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: { columns: [makeColumn({ name: 'email' })] },
      outbound: [],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.code === 'missing_required_outbound')).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Rule 7: composite/missing PK detection (update)
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — Rule 7: composite/missing PK', () => {
  it('flags composite PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'order_id' } as any,
      schemaData: {
        primaryKey: ['order_id', 'line_item'],
        columns: [
          makeColumn({ name: 'order_id',  isPrimaryKey: true }),
          makeColumn({ name: 'line_item', isPrimaryKey: true }),
          makeColumn({ name: 'qty' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'qty' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('composite primary key'))).toBe(true);
  });

  it('flags missing PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'x' } as any,
      schemaData: {
        primaryKey: [],
        columns: [makeColumn({ name: 'email' })],
      },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('no primary key'))).toBe(true);
  });

  it('passes when single-column PK', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '1', serviceField: 'id' } as any,
      schemaData: {
        primaryKey: ['id'],
        columns: [
          makeColumn({ name: 'id', isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) =>
      i.message.includes('composite primary key') ||
      i.message.includes('no primary key')
    )).toBe(false);
  });

  it('does NOT check PK for non-update ops', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        primaryKey: [],  // would fail if Rule 7 ran on insert
        columns: [makeColumn({ name: 'email' })],
      },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    const issues = validateMysqlBody(draft);
    expect(issues.some((i) => i.message.includes('primary key'))).toBe(false);
  });
});

// ──────────────────────────────────────────────────────────────────
// Sanity / opt-out
// ──────────────────────────────────────────────────────────────────

describe('validateMysqlBody — sanity', () => {
  it('returns [] for unknown operation', () => {
    const draft = makeDraft({ operation: 'futureFeature' });
    expect(validateMysqlBody(draft)).toEqual([]);
  });

  it('returns [] for ops on unknown resource', () => {
    const draft = makeDraft({ resource: 'database', operation: 'create' });
    expect(validateMysqlBody(draft)).toEqual([]);
  });

  it('valid insert with bindings produces no issues', () => {
    const draft = makeDraft({
      operation: 'insert',
      schemaData: {
        columns: [
          makeColumn({ name: 'id', isAutoIncrement: true, isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
          makeColumn({
            name: 'status', dataType: 'enum', nativeType: 'mysql:enum',
            enumValues: ['active', 'pending'],
          }),
        ],
      },
      outbound: [
        makeBinding({ serviceField: 'email' }),
        makeBinding({
          serviceField: 'status', serviceNativeType: 'mysql:enum',
          source: { kind: 'static', value: 'active' } as any,
        }),
      ],
    });
    expect(validateMysqlBody(draft)).toEqual([]);
  });

  it('valid update with externalId + single PK produces no issues', () => {
    const draft = makeDraft({
      operation: 'update',
      identity: { kind: 'externalId', value: '42', serviceField: 'id' } as any,
      schemaData: {
        primaryKey: ['id'],
        columns: [
          makeColumn({ name: 'id', isPrimaryKey: true }),
          makeColumn({ name: 'email' }),
        ],
      },
      outbound: [makeBinding({ serviceField: 'email' })],
    });
    expect(validateMysqlBody(draft)).toEqual([]);
  });

  it('valid query:execute with safe SELECT produces no issues', () => {
    const draft = makeDraft({
      resource: 'query', operation: 'execute',
      identity: { kind: 'insertOnly' } as any,
      schemaData: { resource: 'query', table: undefined, columns: [], primaryKey: undefined } as any,
      outbound: [makeBinding({
        serviceField: 'query', serviceNativeType: 'mysql:query',
        source: { kind: 'static', value: 'SELECT id, email FROM users WHERE active = ?' } as any,
      })],
    });
    expect(validateMysqlBody(draft)).toEqual([]);
  });

  it('valid table:select produces no issues', () => {
    const draft = makeDraft({
      resource: 'table', operation: 'select',
      identity: { kind: 'insertOnly' } as any,
    });
    expect(validateMysqlBody(draft)).toEqual([]);
  });
});
