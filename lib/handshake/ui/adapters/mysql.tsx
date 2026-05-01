// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/mysql.tsx — Fase 17.5
//
// Decimoprimer HandshakeUIAdapter — MySQL. 4 ops handshake-driven sobre
// 2 resources (table × 3 + query × 1). Segundo SQL connection-based
// (paralelo a Mssql Fase 16).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `MYSQL_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/mysql.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 17.0-17.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2 niveles: `database` (root) + `table` (parent:
//      database). NO `schema` route — MySQL es synonym de database.
//   2. FieldDescriptor con chips: `auto-increment` (Path A capture
//      hint), `PK` (primary key), `unsigned` (integer variant),
//      `required` (NOT NULL), `nullable`, ENUM/SET allowed values count.
//   3. NativeTypeConfig: bit/boolean YES/NO dropdown, numeric input,
//      date/datetime ISO text, time HH:MM:SS, enum dropdown, set
//      multi-select, json textarea.
//   4. validateBody con 7 rules: identity for update, AUTO_INCREMENT
//      rejection (insert outbound), drift detection, SQL injection lint
//      mirror via shared module, ENUM value validation, empty bindings
//      warning, composite/missing PK detection.
//
// Lecciones 16.6 incorporadas desde día 1
// ────────────────────────────────────────
//   M.1: Consumes shared `lib/handshake/shared/mysqlInjectionGuard.ts`
//        para SQL injection lint Rule 4 — single source of truth con
//        backend adapter Fase 17.3 (no más drift gap).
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
  MysqlColumnDescriptor,
  MysqlSchemaData,
} from '@/lib/handshake/types';
import {
  SQL_COMMENT_PATTERNS,
  SQL_DANGEROUS_PATTERNS,
  stripStringLiterals,
} from '@/lib/handshake/shared/mysqlInjectionGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (4 ops × 2 resources)
// ──────────────────────────────────────────────────────────────────

type MysqlProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Insert response: insertId (Path A) + affectedRows.
const MYSQL_INSERT_RESPONSE_FIELDS = ['_insertId', '_rowsAffected'];

// Update response: only affectedRows + changedRows.
const MYSQL_UPDATE_RESPONSE_FIELDS = ['_rowsAffected', '_changedRows'];

// Select / Query response: dynamic shape — empty array, caller derives
// fields via inbound bindings.
const MYSQL_QUERY_RESPONSE_FIELDS: string[] = [];

function makeTableProfilesUI(): Record<string, MysqlProfileTemplate> {
  return {
    insert: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: MYSQL_INSERT_RESPONSE_FIELDS,
    },
    update: {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: MYSQL_UPDATE_RESPONSE_FIELDS,
    },
    select: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: MYSQL_QUERY_RESPONSE_FIELDS,
    },
  };
}

function makeQueryProfilesUI(): Record<string, MysqlProfileTemplate> {
  return {
    execute: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: MYSQL_QUERY_RESPONSE_FIELDS,
    },
  };
}

const MYSQL_PROFILES_MATRIX: Record<string, Record<string, MysqlProfileTemplate>> = {
  table: makeTableProfilesUI(),
  query: makeQueryProfilesUI(),
};

export const MYSQL_RESOURCES: ReadonlyArray<string> = ['table', 'query'];

export const MYSQL_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  table: ['insert', 'update', 'select'],
  query: ['execute'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — database (root) + table (parent: database)
// ──────────────────────────────────────────────────────────────────

interface MysqlDatabaseRow {
  name:              string;
  defaultCharset?:   string;
  defaultCollation?: string;
}

interface MysqlTableRow {
  name:      string;
  database:  string;
  tableType: 'BASE TABLE' | 'VIEW';
  engine?:   string;
}

function parseMysqlEnvelope<T>(
  json:    unknown,
  listKey: 'databases' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from MySQL ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `MySQL ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const mysqlLocators: LocatorDescriptor[] = [
  {
    id: 'database',
    label: 'Database',
    placeholder: '— select database —',
    hint: 'User databases on the server (system DBs filtered: mysql/information_schema/performance_schema/sys).',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/mysql/databases?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseMysqlEnvelope<MysqlDatabaseRow>(json, 'databases');
      return items.map((d) => ({
        value: d.name,
        label: d.defaultCharset && d.defaultCharset !== 'utf8mb4'
          ? `${d.name} · ${d.defaultCharset}`
          : d.name,
      }));
    },
  },
  {
    id: 'table',
    label: 'Table',
    parentLocatorId: 'database',
    placeholder: '— select table or view —',
    hint: 'BASE TABLEs and VIEWs in the database.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const database = parentValues.database;
      if (!database) return null;
      return (
        `/api/services/mysql/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&database=${encodeURIComponent(database)}`
      );
    },
    parseResponse: (json) => {
      const items = parseMysqlEnvelope<MysqlTableRow>(json, 'tables');
      return items.map((t) => {
        const suffix = t.tableType === 'VIEW'
          ? ' · view'
          : (t.engine && t.engine !== 'InnoDB' ? ` · ${t.engine}` : '');
        return { value: t.name, label: `${t.name}${suffix}` };
      });
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un column MySQL
// ──────────────────────────────────────────────────────────────────

interface MysqlFieldShape {
  name?:               unknown;
  ordinalPosition?:    unknown;
  dataType?:           unknown;
  nativeType?:         unknown;
  nullable?:           unknown;
  columnType?:         unknown;
  unsigned?:           unknown;
  characterMaxLength?: unknown;
  numericPrecision?:   unknown;
  numericScale?:       unknown;
  isAutoIncrement?:    unknown;
  isPrimaryKey?:       unknown;
  enumValues?:         unknown;
  setValues?:          unknown;
}

function isMysqlColumn(value: unknown): value is MysqlFieldShape {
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
 * Format a MySQL type with size annotation. Prefer COLUMN_TYPE field
 * (full declaration `int(11) unsigned`, `varchar(255)`, `enum(...)`)
 * cuando disponible, fallback a dataType + length/precision.
 */
function formatTypeWithSize(field: MysqlFieldShape): string {
  const columnType = typeof field.columnType === 'string' ? field.columnType : '';
  if (columnType) return columnType;

  const dataType = String(field.dataType ?? '');
  const charLen  = typeof field.characterMaxLength === 'number' ? field.characterMaxLength : null;
  const prec     = typeof field.numericPrecision   === 'number' ? field.numericPrecision   : null;
  const scale    = typeof field.numericScale       === 'number' ? field.numericScale       : null;

  if (charLen !== null) return `${dataType}(${charLen})`;
  if ((dataType === 'decimal' || dataType === 'numeric') && prec !== null) {
    return scale !== null ? `${dataType}(${prec},${scale})` : `${dataType}(${prec})`;
  }
  return dataType;
}

export function MysqlFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isMysqlColumn(field)) return null;

  const name            = String(field.name);
  const isAutoIncrement = field.isAutoIncrement === true;
  const isPrimaryKey    = field.isPrimaryKey === true;
  const unsigned        = field.unsigned === true;
  const nullable        = field.nullable === true;
  const ordinal         = typeof field.ordinalPosition === 'number' ? field.ordinalPosition : 0;
  const typeFmt         = formatTypeWithSize(field);
  const enumCount       = Array.isArray(field.enumValues) ? field.enumValues.length : 0;
  const setCount        = Array.isArray(field.setValues) ? field.setValues.length : 0;
  const dataType        = String(field.dataType ?? '');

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

        {isAutoIncrement && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            auto-increment
          </span>
        )}
        {isPrimaryKey && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 100, 200, 0.10)', color: '#1a5599' }}>
            PK
          </span>
        )}
        {unsigned && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            unsigned
          </span>
        )}
        {!nullable && !isAutoIncrement && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
          </span>
        )}
        {nullable && (
          <span style={{ ...CHIP_BASE, background: 'rgba(100, 100, 100, 0.08)', color: '#888' }}>
            nullable
          </span>
        )}
        {dataType === 'enum' && enumCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {enumCount} value{enumCount === 1 ? '' : 's'}
          </span>
        )}
        {dataType === 'set' && setCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            set ({setCount})
          </span>
        )}
      </div>

      {isAutoIncrement && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          auto-increment — value generated by MySQL (Path A capture via result.insertId)
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — bit / numeric / date / enum / set / json
// ──────────────────────────────────────────────────────────────────

const MYSQL_NUMERIC_TYPES = new Set<string>([
  'mysql:tinyint', 'mysql:smallint', 'mysql:mediumint', 'mysql:int', 'mysql:bigint',
  'mysql:decimal', 'mysql:numeric',
  'mysql:float',   'mysql:double',
]);

const MYSQL_DATE_TYPES = new Set<string>([
  'mysql:date', 'mysql:datetime', 'mysql:timestamp',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function MysqlNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Bit / boolean — YES/NO dropdown
  if (nativeType === 'mysql:bit' || nativeType === 'mysql:boolean') {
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
  if (MYSQL_NUMERIC_TYPES.has(nativeType)) {
    const isBigint = nativeType === 'mysql:bigint';
    const placeholder = isBigint ? '0 (max ~9.2e18 — precision capped at 9e15 in JS)' : '0';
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

  // Date / datetime / timestamp — text input ISO 8601
  if (MYSQL_DATE_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'mysql:date'
      ? '2026-04-15'
      : '2026-04-15 10:30:00';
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

  // Time — HH:MM:SS
  if (nativeType === 'mysql:time') {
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

  // Year — 4-digit number
  if (nativeType === 'mysql:year') {
    return (
      <input
        type="number"
        min="1901"
        max="2155"
        step="1"
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder="2026"
        style={INPUT_STYLE}
      />
    );
  }

  // Enum — dropdown si enumValues populated en snapshot
  if (nativeType === 'mysql:enum') {
    const choices = isMysqlColumn(serviceField) && Array.isArray(serviceField.enumValues)
      ? serviceField.enumValues.filter((c): c is string => typeof c === 'string')
      : [];

    if (choices.length > 0) {
      return (
        <select
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          style={INPUT_STYLE}
        >
          <option value="">— pick value —</option>
          {choices.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      );
    }
    // Fallback to plain text when enumValues not in snapshot
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="enter enum value"
        style={INPUT_STYLE}
      />
    );
  }

  // Set — comma-separated text (multi-select would be richer; v1 ships text)
  if (nativeType === 'mysql:set') {
    const allowedValues = isMysqlColumn(serviceField) && Array.isArray(serviceField.setValues)
      ? serviceField.setValues.filter((v): v is string => typeof v === 'string')
      : [];
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={
          allowedValues.length > 0
            ? `comma-sep: ${allowedValues.slice(0, 3).join(',')}${allowedValues.length > 3 ? ',…' : ''}`
            : 'comma-separated values'
        }
        style={INPUT_STYLE}
      />
    );
  }

  // JSON — textarea hint (large content)
  if (nativeType === 'mysql:json') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : (value ? JSON.stringify(value) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder='{"key": "value"} or [1,2,3]'
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Default (varchar/text/binary/etc.) — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 17.5 (7 rules)
// ──────────────────────────────────────────────────────────────────

const MYSQL_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  table: new Set(['insert', 'update', 'select']),
  query: new Set(['execute']),
};

/**
 * Fase 17.5 — system fields request-side. EXEMPT del drift warning.
 *
 *   · Locator system fields (database/table)
 *   · Adapter-output (sql, parameters, primaryKey, autoIncrementColumn,
 *     useExactFieldNames)
 *   · Pagination (cursor, limit, offset, returnAll, singlePage, nextLink)
 *   · Query op (query)
 */
const MYSQL_REQUEST_PARAMS = new Set([
  'database', 'table',
  'sql', 'parameters',
  'query',
  'cursor', 'limit', 'offset', 'returnAll', 'singlePage', 'nextLink',
  'primaryKey', 'autoIncrementColumn',
  'useExactFieldNames',
]);

export function validateMysqlBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = MYSQL_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as MysqlSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, MysqlColumnDescriptor>(
    columns.map((c) => [c.name, c]),
  );
  const outbound = draft.outbound ?? [];
  const tableLabel = data?.table?.name ?? draft.resource;
  const fqn = data?.database && data?.table?.name
    ? `${data.database}.${data.table.name}`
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
  // Rule 2: AUTO_INCREMENT column rejection in insert outbound
  // MySQL drivers populate insertId via AUTO_INCREMENT — outbound bindings
  // to AUTO_INCREMENT columns are silently overridden.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert') {
    for (const b of outbound) {
      if (MYSQL_REQUEST_PARAMS.has(b.serviceField)) continue;
      const col = columnByName.get(b.serviceField);
      if (!col) continue;  // covered by Rule 3 (drift)

      if (col.isAutoIncrement) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Column '${b.serviceField}' is an AUTO_INCREMENT column — MySQL ` +
            `populates the value automatically. Remove the binding; the value ` +
            `will be captured via result.insertId (Path A) post-INSERT.`,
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
      if (MYSQL_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of table '${fqn}'. Schema may have drifted ` +
            `(column added/renamed in MySQL) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: SQL injection lint (query:execute)
  // Mirror del backend `validateExecuteQuery` via shared module —
  // single source of truth (lección 16.6 M.1 desde día 1).
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'query' && draft.operation === 'execute') {
    const queryBinding = outbound.find((b) => b.serviceField === 'query');
    if (queryBinding && queryBinding.source.kind === 'static'
        && typeof queryBinding.source.value === 'string') {
      const sql = queryBinding.source.value;

      // Comment markers (3 styles MySQL: --, #, /* */)
      for (const pattern of SQL_COMMENT_PATTERNS) {
        if (pattern.test(sql)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains comment markers ('--', '#', '/*', '*/'). These are ` +
              `blocked at execution-time as SQL injection vectors. Strip comments ` +
              `before binding.`,
          });
          break;
        }
      }

      // Mid-query semicolon (with both string-literal styles stripped)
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
            `are blocked (multipleStatements:false enforced at connection level).`,
        });
      }

      // DDL / control / file access keywords
      for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
        if (pattern.test(sql)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains blocked ${label} keyword. Allowed: SELECT, INSERT, ` +
              `UPDATE, DELETE, REPLACE, WITH (CTE). Blocked at execution-time.`,
          });
          break;
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: ENUM value validation (warning if static value not in
  // allowed enumValues). Solo aplica cuando enumValues está populated
  // Y binding source es static.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (MYSQL_REQUEST_PARAMS.has(b.serviceField)) continue;
    const col = columnByName.get(b.serviceField);
    if (!col || col.dataType !== 'enum') continue;
    if (!col.enumValues || col.enumValues.length === 0) continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;

    if (!col.enumValues.includes(b.source.value)) {
      const preview = col.enumValues.slice(0, 5).join(', ');
      const more = col.enumValues.length > 5 ? ', …' : '';
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `ENUM column '${b.serviceField}': value '${b.source.value}' is not in allowed ` +
          `values [${preview}${more}]. MySQL will reject the INSERT/UPDATE with ` +
          `'Data truncated' error.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: insert without column bindings → empty row warning
  // (excluding AUTO_INCREMENT and system params from data field count)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert' && draft.resource === 'table' && columns.length > 0) {
    const dataBindings = outbound.filter((b) =>
      !MYSQL_REQUEST_PARAMS.has(b.serviceField)
      && columnByName.has(b.serviceField)
      && !columnByName.get(b.serviceField)!.isAutoIncrement
    );
    if (dataBindings.length === 0) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `table:insert without any data column bindings will create a row with only ` +
          `AUTO_INCREMENT/default values. Bind at least one non-AUTO_INCREMENT column.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: composite/missing PK detection for update (Fase 17 limit)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.resource === 'table'
      && data?.primaryKey && data.primaryKey.length > 1) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has composite primary key (${data.primaryKey.join(', ')}) — ` +
        `not supported in Fase 17. Use raw query:execute instead, or wait for Fase 18+ ` +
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

export const mysqlUIAdapter: HandshakeUIAdapter = {
  service:     'mysql',
  displayName: 'MySQL',

  actionProfile(resource, operation) {
    const tpl = MYSQL_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'mysql', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(MYSQL_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...MYSQL_RESOURCES];
  },

  locators:         mysqlLocators,
  FieldDescriptor:  MysqlFieldDescriptor,
  NativeTypeConfig: MysqlNativeTypeConfig,
  validateBody:     validateMysqlBody,
};

registerUIAdapter(mysqlUIAdapter);
