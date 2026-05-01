// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/microsoftSql.tsx — Fase 16.5
//
// Décimo HandshakeUIAdapter — Microsoft SQL Server. 3 ops handshake-
// driven sobre 2 resources (table × 2 + query × 1). Primer SQL
// connection-based UI adapter (paralelo a 9 HTTP REST previos).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `MSSQL_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/microsoftSql.ts:ACTION_PROFILES`. Tests
// validan parity automáticamente.
//
// Decisiones Fase 16.0-16.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 3 niveles: `database` (root) + `schema` (parent:
//      database) + `table` (parent: database+schema). Columns implícitas
//      via schema discovery del backend adapter.
//   2. FieldDescriptor con chips: `identity` (auto-increment), `PK`
//      (primary key), `required` (NOT NULL), `nullable`, dataType.
//   3. NativeTypeConfig: bit dropdown YES/NO, numeric input,
//      date/datetime ISO text, uniqueidentifier UUID input.
//   4. validateBody con 6 rules: identity for update, IDENTITY column
//      rejection (insert outbound), drift detection, SQL injection lint
//      mirror del backend para feedback UI temprano, empty bindings
//      warning, composite PK detection.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { registerUIAdapter } from './registry';
import type {
  FieldDescriptorProps,
  HandshakeUIAdapter,
  LocatorDescriptor,
  NativeTypeConfigProps,
  UIActionProfile,
} from './types';
import type {
  HandshakeDraft,
  HandshakeValidationIssue,
  MssqlColumnDescriptor,
  MssqlSchemaData,
} from '@/lib/handshake/types';
import {
  SQL_COMMENT_PATTERNS,
  SQL_DANGEROUS_PATTERNS,
  stripStringLiterals,
} from '@/lib/handshake/shared/mssqlInjectionGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (3 ops × 2 resources)
// ──────────────────────────────────────────────────────────────────

type MssqlProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Insert response includes the OUTPUT clause column (typically the IDENTITY
// or PK) + rowsAffected metadata. The adapter Fase 16.3 surface these in
// fields via `parseInsertResponse`.
const MSSQL_INSERT_RESPONSE_FIELDS = ['_rowsAffected'];

// Update response: only rowsAffected (no recordset returned by default).
const MSSQL_UPDATE_RESPONSE_FIELDS = ['_rowsAffected'];

// Query response: dynamic shape (depends on user SELECT). Empty = caller
// derives fields via inbound bindings.
const MSSQL_QUERY_RESPONSE_FIELDS: string[] = [];

function makeTableProfilesUI(): Record<string, MssqlProfileTemplate> {
  return {
    insert: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: MSSQL_INSERT_RESPONSE_FIELDS,
    },
    update: {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: MSSQL_UPDATE_RESPONSE_FIELDS,
    },
  };
}

function makeQueryProfilesUI(): Record<string, MssqlProfileTemplate> {
  return {
    execute: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: MSSQL_QUERY_RESPONSE_FIELDS,
    },
  };
}

const MSSQL_PROFILES_MATRIX: Record<string, Record<string, MssqlProfileTemplate>> = {
  table: makeTableProfilesUI(),
  query: makeQueryProfilesUI(),
};

export const MSSQL_RESOURCES: ReadonlyArray<string> = ['table', 'query'];

export const MSSQL_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  table: ['insert', 'update'],
  query: ['execute'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — database (root) + schema (parent: database) + table (parent: schema)
// ──────────────────────────────────────────────────────────────────

interface MssqlDatabaseRow {
  name:           string;
  state?:         string;
  compatibility?: number;
}

interface MssqlSchemaRow {
  name:   string;
  owner?: string;
}

interface MssqlTableRow {
  name:      string;
  schema:    string;
  tableType: 'BASE TABLE' | 'VIEW';
}

function parseMssqlEnvelope<T>(
  json:    unknown,
  listKey: 'databases' | 'schemas' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Microsoft SQL ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Microsoft SQL ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const mssqlLocators: LocatorDescriptor[] = [
  {
    id: 'database',
    label: 'Database',
    placeholder: '— select database —',
    hint: 'User databases on the server (system DBs filtered: master/tempdb/model/msdb).',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/microsoftSql/databases?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseMssqlEnvelope<MssqlDatabaseRow>(json, 'databases');
      return items.map((d) => ({
        value: d.name,
        label: d.state && d.state !== 'ONLINE' ? `${d.name} · ${d.state}` : d.name,
      }));
    },
  },
  {
    id: 'schema',
    label: 'Schema',
    parentLocatorId: 'database',
    placeholder: '— select schema —',
    hint: 'Schemas in the database (system schemas filtered: sys/INFORMATION_SCHEMA/db_*/guest).',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const database = parentValues.database;
      if (!database) return null;
      return (
        `/api/services/microsoftSql/schemas` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&database=${encodeURIComponent(database)}`
      );
    },
    parseResponse: (json) => {
      const items = parseMssqlEnvelope<MssqlSchemaRow>(json, 'schemas');
      return items.map((s) => ({
        value: s.name,
        label: s.owner && s.owner !== s.name ? `${s.name} · owner: ${s.owner}` : s.name,
      }));
    },
  },
  {
    id: 'table',
    label: 'Table',
    parentLocatorId: 'schema',
    placeholder: '— select table or view —',
    hint: 'BASE TABLEs and VIEWs in the schema.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const database = parentValues.database;
      const schema   = parentValues.schema;
      if (!database || !schema) return null;
      return (
        `/api/services/microsoftSql/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&database=${encodeURIComponent(database)}` +
        `&schema=${encodeURIComponent(schema)}`
      );
    },
    parseResponse: (json) => {
      const items = parseMssqlEnvelope<MssqlTableRow>(json, 'tables');
      return items.map((t) => ({
        value: t.name,
        label: t.tableType === 'VIEW' ? `${t.name} · view` : t.name,
      }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un column SQL Server
// ──────────────────────────────────────────────────────────────────

interface MssqlFieldShape {
  name?:               unknown;
  ordinalPosition?:    unknown;
  dataType?:           unknown;
  nativeType?:         unknown;
  nullable?:           unknown;
  characterMaxLength?: unknown;
  numericPrecision?:   unknown;
  numericScale?:       unknown;
  isIdentity?:         unknown;
  isPrimaryKey?:       unknown;
}

function isMssqlColumn(value: unknown): value is MssqlFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { dataType?: unknown }).dataType === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

/**
 * Format a T-SQL type with length/precision hint:
 *   nvarchar + length=100 → 'nvarchar(100)'
 *   nvarchar + length=-1  → 'nvarchar(MAX)'
 *   decimal + precision=10, scale=2 → 'decimal(10,2)'
 *   int                   → 'int'
 */
function formatTypeWithSize(field: MssqlFieldShape): string {
  const dataType = String(field.dataType ?? '');
  const charLen  = typeof field.characterMaxLength === 'number' ? field.characterMaxLength : null;
  const prec     = typeof field.numericPrecision   === 'number' ? field.numericPrecision   : null;
  const scale    = typeof field.numericScale       === 'number' ? field.numericScale       : null;

  // String types — length annotation
  if (charLen !== null) {
    if (charLen === -1) return `${dataType}(MAX)`;
    return `${dataType}(${charLen})`;
  }
  // Decimal/numeric — precision,scale
  if ((dataType === 'decimal' || dataType === 'numeric') && prec !== null) {
    return scale !== null ? `${dataType}(${prec},${scale})` : `${dataType}(${prec})`;
  }
  return dataType;
}

export function MssqlFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isMssqlColumn(field)) return null;

  const name         = String(field.name);
  const isIdentity   = field.isIdentity === true;
  const isPrimaryKey = field.isPrimaryKey === true;
  const nullable     = field.nullable === true;
  const ordinal      = typeof field.ordinalPosition === 'number' ? field.ordinalPosition : 0;
  const typeFmt      = formatTypeWithSize(field);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        <span style={{ fontSize: 10, opacity: 0.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          col {ordinal}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {typeFmt}
        </span>

        {isIdentity && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            identity
          </span>
        )}
        {isPrimaryKey && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 100, 200, 0.10)', color: '#1a5599' }}>
            PK
          </span>
        )}
        {!nullable && !isIdentity && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
          </span>
        )}
        {nullable && (
          <span style={{ ...CHIP_BASE, background: 'rgba(100, 100, 100, 0.08)', color: '#888' }}>
            nullable
          </span>
        )}
      </div>

      {isIdentity && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          auto-increment — value generated by SQL Server (Path A capture via OUTPUT clause)
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — bit / numeric / date / uniqueidentifier
// ──────────────────────────────────────────────────────────────────

const MSSQL_NUMERIC_TYPES = new Set<string>([
  'mssql:tinyint', 'mssql:smallint', 'mssql:int', 'mssql:bigint',
  'mssql:decimal', 'mssql:numeric', 'mssql:money', 'mssql:smallmoney',
  'mssql:float',   'mssql:real',
]);

const MSSQL_DATE_TYPES = new Set<string>([
  'mssql:date', 'mssql:datetime', 'mssql:datetime2',
  'mssql:datetimeoffset', 'mssql:smalldatetime',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function MssqlNativeTypeConfig({
  nativeType, value, onChange,
}: NativeTypeConfigProps) {
  // Bit — YES/NO dropdown
  if (nativeType === 'mssql:bit') {
    const v = value === true ? 'true' : value === false ? 'false' : '';
    return (
      <select
        value={v}
        onChange={(e) => {
          const next = e.target.value;
          if (next === 'true')  onChange(true);
          else if (next === 'false') onChange(false);
          else onChange(null);
        }}
        style={INPUT_STYLE}
      >
        <option value="">— pick value —</option>
        <option value="true">YES (1)</option>
        <option value="false">NO (0)</option>
      </select>
    );
  }

  // Numeric — number input
  if (MSSQL_NUMERIC_TYPES.has(nativeType)) {
    const isMoney = nativeType === 'mssql:money' || nativeType === 'mssql:smallmoney';
    const placeholder = isMoney ? '0.00 (locale-formatted)'
                       : nativeType === 'mssql:bigint' ? '0 (max ~9.2e18)'
                       : '0';
    return (
      <input
        type="number"
        step="any"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder={placeholder}
        style={INPUT_STYLE}
      />
    );
  }

  // Date / datetime — text input ISO 8601
  if (MSSQL_DATE_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'mssql:date'
      ? '2026-04-15'
      : nativeType === 'mssql:datetimeoffset'
        ? '2026-04-15T10:30:00+00:00'
        : '2026-04-15T10:30:00';
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={INPUT_STYLE}
      />
    );
  }

  // Time — text input HH:MM:SS
  if (nativeType === 'mssql:time') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="10:30:00"
        style={INPUT_STYLE}
      />
    );
  }

  // Uniqueidentifier — UUID input
  if (nativeType === 'mssql:uniqueidentifier') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Default (varchar/nvarchar/text/etc.) — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// SQL injection lint — consume shared guard module (Fase 16.6 M.1 fix:
// single source of truth backend ↔ UI). Patterns y stripStringLiterals
// vienen del barrel `@/lib/handshake/shared/mssqlInjectionGuard`.
// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 16.5 (6 rules)
// ──────────────────────────────────────────────────────────────────

const MSSQL_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  table: new Set(['insert', 'update']),
  query: new Set(['execute']),
};

/**
 * Fase 16.5 — system fields request-side. Estos NO son columns de la
 * tabla; deben EXEMPT del drift warning Rule 3.
 *
 *   · Locator system fields (database/schema/table)
 *   · Adapter-output system fields (sql, parameters, identityColumn,
 *     primaryKey, useExactFieldNames)
 *   · Pagination/cursor (cursor, limit, offset, returnAll, singlePage,
 *     nextLink)
 *   · Query op system field (query)
 */
const MSSQL_REQUEST_PARAMS = new Set([
  'database', 'schema', 'table',
  'sql', 'parameters',
  'query',
  'cursor', 'limit', 'offset', 'returnAll', 'singlePage', 'nextLink',
  'identityColumn', 'primaryKey',
  'useExactFieldNames',
]);

export function validateMssqlBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = MSSQL_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as MssqlSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, MssqlColumnDescriptor>(
    columns.map((c) => [c.name, c]),
  );
  const outbound = draft.outbound ?? [];
  const tableLabel = data?.table?.name ?? draft.resource;
  const fqn = data?.schema && data?.table?.name
    ? `${data.schema}.${data.table.name}`
    : tableLabel;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: update requires externalId identity (PK locator)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `table:update requires externalId identity (the primary key value). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: IDENTITY column rejection in insert outbound
  // SQL Server rejects writes to IDENTITY columns by default (without
  // SET IDENTITY_INSERT ON). Outbound bindings to identity columns
  // will fail at execution time.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert') {
    for (const b of outbound) {
      if (MSSQL_REQUEST_PARAMS.has(b.serviceField)) continue;
      const col = columnByName.get(b.serviceField);
      if (!col) continue;  // covered by Rule 3 (drift)

      if (col.isIdentity) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Column '${b.serviceField}' is an IDENTITY (auto-increment) — SQL Server ` +
            `rejects writes by default. Remove the binding; the value will be captured via ` +
            `OUTPUT inserted.${b.serviceField} (Path A) automatically.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Drift detection — outbound binding to unknown column
  // (only when columns is populated; query:execute has no columns)
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'table' && columns.length > 0) {
    for (const b of outbound) {
      if (MSSQL_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of table '${fqn}'. Schema may have drifted ` +
            `(column added/renamed in SQL Server) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: SQL injection lint (query:execute)
  // Mirror del backend `validateExecuteQuery` para feedback UI temprano.
  // Solo aplica cuando el query field es source.kind='static' (raw user
  // SQL). Dynamic sources (property bindings) skipean validación —
  // el guard backend Fase 16.3 corre at execution-time.
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'query' && draft.operation === 'execute') {
    const queryBinding = outbound.find((b) => b.serviceField === 'query');
    if (queryBinding && queryBinding.source.kind === 'static'
        && typeof queryBinding.source.value === 'string') {
      const sql = queryBinding.source.value;

      // Comment markers
      for (const pattern of SQL_COMMENT_PATTERNS) {
        if (pattern.test(sql)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains comment markers ('--', '/*', '*/'). These are blocked at ` +
              `execution-time as SQL injection vectors. Strip comments before binding.`,
          });
          break;
        }
      }

      // Mid-query semicolon (with string-literal stripping)
      const stripped = stripStringLiterals(sql).trim();
      const lastChar = stripped.charAt(stripped.length - 1);
      const withoutTrailing = lastChar === ';' ? stripped.slice(0, -1) : stripped;
      if (withoutTrailing.includes(';')) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.query',
          code:     'invalid_binding_source',
          message:
            `Query contains statement separator ';' mid-query. Multi-statement queries ` +
            `are blocked. Use a single SELECT/INSERT/UPDATE/DELETE.`,
        });
      }

      // DDL / control keywords
      for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
        if (pattern.test(sql)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains blocked ${label} keyword. Allowed: SELECT, INSERT, UPDATE, ` +
              `DELETE, MERGE, WITH (CTE). Blocked at execution-time (DDL + server control).`,
          });
          break;
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: insert without column bindings → empty row warning
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert' && draft.resource === 'table' && columns.length > 0) {
    const dataBindings = outbound.filter((b) =>
      !MSSQL_REQUEST_PARAMS.has(b.serviceField)
      && columnByName.has(b.serviceField)
      && !columnByName.get(b.serviceField)!.isIdentity
    );
    if (dataBindings.length === 0) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `table:insert without any data column bindings will create a row with only ` +
          `IDENTITY/default values. Bind at least one non-IDENTITY column.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: composite PK detection for update (Fase 16 limitation)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.resource === 'table'
      && data?.primaryKey && data.primaryKey.length > 1) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has composite primary key (${data.primaryKey.join(', ')}) — ` +
        `not supported in Fase 16. Use raw query:execute instead, or wait for Fase 17+ ` +
        `composite-PK extension.`,
    });
  }
  if (draft.operation === 'update' && draft.resource === 'table'
      && data?.primaryKey && data.primaryKey.length === 0) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has no primary key — can't safely UPDATE row-by-row. ` +
        `Use raw query:execute with a custom WHERE clause.`,
    });
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const mssqlUIAdapter: HandshakeUIAdapter = {
  service:     'mssql',
  displayName: 'Microsoft SQL Server',

  actionProfile(resource, operation) {
    const tpl = MSSQL_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'mssql', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(MSSQL_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...MSSQL_RESOURCES];
  },

  locators:         mssqlLocators,
  FieldDescriptor:  MssqlFieldDescriptor,
  NativeTypeConfig: MssqlNativeTypeConfig,
  validateBody:     validateMssqlBody,
};

registerUIAdapter(mssqlUIAdapter);
