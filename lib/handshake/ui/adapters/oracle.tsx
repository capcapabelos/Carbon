// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/oracle.tsx — Fase 18.3
//
// Decimosegundo HandshakeUIAdapter — Oracle. 4 ops handshake-driven
// sobre 2 resources (table × 3 + query × 1). Tercer SQL connection-based
// (después de Mssql Fase 16 y MySQL Fase 17).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `ORACLE_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/oracle.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 18.0-18.2 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2 niveles: `schema` (root, no parent) + `table`
//      (parent: schema). Diferenciador clave Oracle — Schema = Owner
//      concept (no `database` route como MySQL/Mssql 3-level).
//   2. FieldDescriptor con chips: `identity` (Path A capture hint vía
//      RETURNING), `PK` (primary key), `LOB` (clob/nclob/blob — large
//      content hint), `required` (NOT NULL), `nullable`, `read-only`
//      (rowid/urowid/bfile).
//   3. NativeTypeConfig: boolean YES/NO, numeric input, date/timestamp
//      ISO text, interval hint text, json textarea, xmltype textarea,
//      vector array hint, raw/blob hex hint.
//   4. validateBody con 6 rules: identity for update, IDENTITY rejection
//      (insert outbound), drift detection, SQL injection lint mirror via
//      shared module, empty bindings warning, composite/missing PK
//      detection. NOTE: NO ENUM rule (Oracle no tiene ENUM nativo —
//      diferenciador vs MySQL Rule 5).
//
// Lecciones materializadas desde día 1
// ────────────────────────────────────
//   M.1 (16.6): Consumes shared `lib/handshake/shared/oracleInjection
//        Guard.ts` — single source of truth con backend adapter Fase
//        18.2 (no más drift gap). Mirrors backend patterns exactly.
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
  OracleColumnDescriptor,
  OracleSchemaData,
} from '@/lib/handshake/types';
import {
  SQL_COMMENT_PATTERNS,
  SQL_DANGEROUS_PATTERNS,
  stripStringLiterals,
} from '@/lib/handshake/shared/oracleInjectionGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (4 ops × 2 resources)
// ──────────────────────────────────────────────────────────────────

type OracleProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Insert response: externalId (Path A via RETURNING) + rowsAffected.
const ORACLE_INSERT_RESPONSE_FIELDS = ['_externalId', '_rowsAffected'];

// Update response: only rowsAffected (no changedRows en Oracle driver).
const ORACLE_UPDATE_RESPONSE_FIELDS = ['_rowsAffected'];

// Select / Query response: dynamic shape.
const ORACLE_QUERY_RESPONSE_FIELDS: string[] = [];

function makeTableProfilesUI(): Record<string, OracleProfileTemplate> {
  return {
    insert: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: ORACLE_INSERT_RESPONSE_FIELDS,
    },
    update: {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: ORACLE_UPDATE_RESPONSE_FIELDS,
    },
    select: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: ORACLE_QUERY_RESPONSE_FIELDS,
    },
  };
}

function makeQueryProfilesUI(): Record<string, OracleProfileTemplate> {
  return {
    execute: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: ORACLE_QUERY_RESPONSE_FIELDS,
    },
  };
}

const ORACLE_PROFILES_MATRIX: Record<string, Record<string, OracleProfileTemplate>> = {
  table: makeTableProfilesUI(),
  query: makeQueryProfilesUI(),
};

export const ORACLE_RESOURCES: ReadonlyArray<string> = ['table', 'query'];

export const ORACLE_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  table: ['insert', 'update', 'select'],
  query: ['execute'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — schema (root) + table (parent: schema)
// ──────────────────────────────────────────────────────────────────

interface OracleSchemaRow {
  name:               string;
  defaultTablespace?: string;
  created?:           string;
}

interface OracleTableRow {
  name:           string;
  schema:         string;
  tableType:      'TABLE' | 'VIEW';
  estimatedRows?: number;
}

function parseOracleEnvelope<T>(
  json:    unknown,
  listKey: 'schemas' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Oracle ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Oracle ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const oracleLocators: LocatorDescriptor[] = [
  {
    id: 'schema',
    label: 'Schema (Owner)',
    placeholder: '— select schema —',
    hint: 'User schemas (= owners) on the instance. System users filtered (SYS, SYSTEM, OUTLN, APEX_*, C##*, ATP/ADW system schemas).',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/oracle/schemas?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseOracleEnvelope<OracleSchemaRow>(json, 'schemas');
      return items.map((s) => ({
        value: s.name,
        label: s.defaultTablespace && s.defaultTablespace !== 'USERS'
          ? `${s.name} · ${s.defaultTablespace}`
          : s.name,
      }));
    },
  },
  {
    id: 'table',
    label: 'Table',
    parentLocatorId: 'schema',
    placeholder: '— select table or view —',
    hint: 'TABLEs and VIEWs in the schema. System table prefixes filtered (SYS_, BIN$, MLOG$, etc.).',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const schema = parentValues.schema;
      if (!schema) return null;
      return (
        `/api/services/oracle/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&schema=${encodeURIComponent(schema)}`
      );
    },
    parseResponse: (json) => {
      const items = parseOracleEnvelope<OracleTableRow>(json, 'tables');
      return items.map((t) => {
        const suffix = t.tableType === 'VIEW'
          ? ' · view'
          : (typeof t.estimatedRows === 'number' && t.estimatedRows > 0
              ? ` · ~${formatRowCount(t.estimatedRows)} rows`
              : '');
        return { value: t.name, label: `${t.name}${suffix}` };
      });
    },
  },
];

function formatRowCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un column Oracle
// ──────────────────────────────────────────────────────────────────

interface OracleFieldShape {
  name?:               unknown;
  ordinalPosition?:    unknown;
  dataType?:           unknown;
  nativeType?:         unknown;
  rawDataType?:        unknown;
  nullable?:           unknown;
  characterMaxLength?: unknown;
  numericPrecision?:   unknown;
  numericScale?:       unknown;
  isIdentity?:         unknown;
  isPrimaryKey?:       unknown;
}

function isOracleColumn(value: unknown): value is OracleFieldShape {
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

const LOB_TYPES: ReadonlySet<string> = new Set([
  'clob', 'nclob', 'blob', 'long', 'long_raw',
]);

const READ_ONLY_TYPES: ReadonlySet<string> = new Set([
  'rowid', 'urowid', 'bfile',
]);

/**
 * Format an Oracle type with size annotation. Prefer `rawDataType`
 * (full server-side declaration ej. 'TIMESTAMP(6) WITH TIME ZONE',
 * 'NUMBER') cuando disponible, fallback a dataType + length/precision.
 */
function formatTypeWithSize(field: OracleFieldShape): string {
  const rawDataType = typeof field.rawDataType === 'string' ? field.rawDataType : '';
  if (rawDataType) {
    // Augment NUMBER with precision/scale when known and not in raw label
    const dataType = String(field.dataType ?? '').toLowerCase();
    if (dataType === 'number' && rawDataType.toUpperCase() === 'NUMBER') {
      const prec  = typeof field.numericPrecision === 'number' ? field.numericPrecision : null;
      const scale = typeof field.numericScale === 'number' ? field.numericScale : null;
      if (prec !== null) return scale !== null ? `NUMBER(${prec},${scale})` : `NUMBER(${prec})`;
    }
    // Augment VARCHAR2/CHAR/RAW with length when known
    if ((dataType === 'varchar2' || dataType === 'nvarchar2'
         || dataType === 'char' || dataType === 'nchar' || dataType === 'raw')
        && !/\(\d+\)/.test(rawDataType)) {
      const len = typeof field.characterMaxLength === 'number' ? field.characterMaxLength : null;
      if (len !== null) return `${rawDataType}(${len})`;
    }
    return rawDataType;
  }

  const dataType = String(field.dataType ?? '');
  const charLen  = typeof field.characterMaxLength === 'number' ? field.characterMaxLength : null;
  const prec     = typeof field.numericPrecision   === 'number' ? field.numericPrecision   : null;
  const scale    = typeof field.numericScale       === 'number' ? field.numericScale       : null;

  if (charLen !== null) return `${dataType}(${charLen})`;
  if (dataType === 'number' && prec !== null) {
    return scale !== null ? `${dataType}(${prec},${scale})` : `${dataType}(${prec})`;
  }
  return dataType;
}

export function OracleFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isOracleColumn(field)) return null;

  const name         = String(field.name);
  const isIdentity   = field.isIdentity === true;
  const isPrimaryKey = field.isPrimaryKey === true;
  const nullable     = field.nullable === true;
  const ordinal      = typeof field.ordinalPosition === 'number' ? field.ordinalPosition : 0;
  const typeFmt      = formatTypeWithSize(field);
  const dataType     = String(field.dataType ?? '').toLowerCase();
  const isLob        = LOB_TYPES.has(dataType);
  const isReadOnly   = READ_ONLY_TYPES.has(dataType);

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
        {isLob && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            LOB
          </span>
        )}
        {isReadOnly && (
          <span style={{ ...CHIP_BASE, background: 'rgba(100, 100, 100, 0.10)', color: '#666' }}>
            read-only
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
          identity — value generated by Oracle (Path A capture via RETURNING clause)
        </div>
      )}
      {isLob && !isIdentity && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          large object (CLOB/BLOB/LONG) — driver auto-materializes when fetchAsString/fetchAsBuffer set
        </div>
      )}
      {isReadOnly && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          {dataType} columns are read-only — outbound bindings will be rejected at sign-time
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — boolean / numeric / date / interval / json / xml
// ──────────────────────────────────────────────────────────────────

const ORACLE_NUMERIC_TYPES = new Set<string>([
  'oracle:number', 'oracle:integer',
  'oracle:float',  'oracle:binary_float', 'oracle:binary_double',
]);

const ORACLE_DATE_TYPES = new Set<string>([
  'oracle:date',
  'oracle:timestamp',
  'oracle:timestamp_with_tz',
  'oracle:timestamp_with_local_tz',
]);

const ORACLE_INTERVAL_TYPES = new Set<string>([
  'oracle:interval_year_to_month',
  'oracle:interval_day_to_second',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function OracleNativeTypeConfig({
  nativeType, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — YES/NO dropdown (Oracle 23c+ native; for 19c- use NUMBER(1))
  if (nativeType === 'oracle:boolean') {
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
        <option value="true">TRUE</option>
        <option value="false">FALSE</option>
      </select>
    );
  }

  // Numeric — number input
  if (ORACLE_NUMERIC_TYPES.has(nativeType)) {
    const isLargePrecision = nativeType === 'oracle:number' || nativeType === 'oracle:integer';
    const placeholder = isLargePrecision
      ? '0 (NUMBER up to 38 digits — strings preserved beyond 9e15)'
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

  // Date / timestamp / timestamp with TZ — text input ISO 8601
  if (ORACLE_DATE_TYPES.has(nativeType)) {
    let placeholder = '2026-04-15 10:30:00';
    if (nativeType === 'oracle:date') {
      placeholder = '2026-04-15 (date)';
    } else if (nativeType === 'oracle:timestamp_with_tz') {
      placeholder = '2026-04-15 10:30:00 -05:00';
    } else if (nativeType === 'oracle:timestamp_with_local_tz') {
      placeholder = '2026-04-15 10:30:00 (session TZ)';
    }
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

  // Interval — Oracle ISO 8601 interval syntax
  if (ORACLE_INTERVAL_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'oracle:interval_year_to_month'
      ? "INTERVAL '1-6' YEAR TO MONTH"
      : "INTERVAL '5 12:30:00' DAY TO SECOND";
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

  // JSON — textarea (Oracle 21c+ native JSON type)
  if (nativeType === 'oracle:json') {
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

  // XMLTYPE — textarea
  if (nativeType === 'oracle:xmltype') {
    return (
      <textarea
        rows={3}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="<root><item>value</item></root>"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Vector — array of numbers (23c+)
  if (nativeType === 'oracle:vector') {
    return (
      <textarea
        rows={2}
        value={typeof value === 'string' ? value : (Array.isArray(value) ? JSON.stringify(value) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder="[0.1, 0.2, 0.3, ...]"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Raw / blob — hex string hint
  if (nativeType === 'oracle:raw' || nativeType === 'oracle:blob') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="hex bytes (e.g. 0x48656C6C6F) or base64"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // ROWID/UROWID/BFILE — show as read-only (binding rejected at sign-time)
  if (nativeType === 'oracle:rowid'
      || nativeType === 'oracle:urowid'
      || nativeType === 'oracle:bfile') {
    return (
      <input
        type="text"
        value=""
        disabled
        placeholder={`${nativeType.split(':')[1]} — read-only, binding will be rejected`}
        style={{ ...INPUT_STYLE, opacity: 0.5 }}
      />
    );
  }

  // Default (varchar2/clob/etc.) — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 18.3 (6 rules)
// ──────────────────────────────────────────────────────────────────

const ORACLE_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  table: new Set(['insert', 'update', 'select']),
  query: new Set(['execute']),
};

/**
 * System fields request-side. EXEMPT del drift warning.
 *
 *   · Locator system fields (schema/table)
 *   · Adapter-output (sql, parameters, primaryKey, identityColumn,
 *     returningColumn, useExactFieldNames)
 *   · Pagination (cursor, limit, offset, returnAll, singlePage, nextLink)
 *   · Query op (query)
 */
const ORACLE_REQUEST_PARAMS = new Set([
  'schema', 'table',
  'sql', 'parameters',
  'query',
  'cursor', 'limit', 'offset', 'returnAll', 'singlePage', 'nextLink',
  'primaryKey', 'identityColumn', 'returningColumn',
  'useExactFieldNames',
]);

export function validateOracleBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = ORACLE_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as OracleSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, OracleColumnDescriptor>(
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
  // Oracle 12c+ GENERATED AS IDENTITY columns are auto-populated
  // via RETURNING clause — outbound bindings are silently overridden.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert') {
    for (const b of outbound) {
      if (ORACLE_REQUEST_PARAMS.has(b.serviceField)) continue;
      const col = columnByName.get(b.serviceField);
      if (!col) continue;  // covered by Rule 3 (drift)

      if (col.isIdentity) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Column '${b.serviceField}' is an IDENTITY column — Oracle ` +
            `populates the value automatically (GENERATED AS IDENTITY). Remove ` +
            `the binding; the value will be captured via RETURNING ... INTO ` +
            `:__externalId__ (Path A) post-INSERT.`,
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
      if (ORACLE_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of table '${fqn}'. Schema may have drifted ` +
            `(column added/renamed in Oracle) — consider re-discovering. ` +
            `Note: Oracle stores unquoted identifiers UPPERCASE — ensure binding name matches.`,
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

      // Comment markers (2 styles Oracle: --, /* */)
      for (const pattern of SQL_COMMENT_PATTERNS) {
        if (pattern.test(sql)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains comment markers ('--', '/*', '*/'). These are ` +
              `blocked at execution-time as SQL injection vectors. Strip comments ` +
              `before binding.`,
          });
          break;
        }
      }

      // Mid-query semicolon (with Q-quote + standard literal stripped)
      const stripped = stripStringLiterals(sql).trim();
      const lastChar = stripped.charAt(stripped.length - 1);
      const withoutTrailing = lastChar === ';' ? stripped.slice(0, -1) : stripped;
      if (withoutTrailing.includes(';')) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.query',
          code:     'invalid_binding_source',
          message:
            `Query contains statement separator ';' mid-query. Multi-statement ` +
            `queries are blocked (Oracle driver rechaza por default; defense-in-depth).`,
        });
      }

      // DDL / PL/SQL / control / package keywords (run on stripped sql)
      for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
        if (pattern.test(stripped)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains blocked ${label} keyword. Allowed: SELECT, INSERT, ` +
              `UPDATE, DELETE, MERGE, WITH (CTE). Blocked at execution-time.`,
          });
          break;
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: insert without column bindings → empty row warning
  // (excluding IDENTITY and system params from data field count)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert' && draft.resource === 'table' && columns.length > 0) {
    const dataBindings = outbound.filter((b) =>
      !ORACLE_REQUEST_PARAMS.has(b.serviceField)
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
  // Rule 6: composite/missing PK detection for update (Fase 18 limit)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.resource === 'table'
      && data?.primaryKey && data.primaryKey.length > 1) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has composite primary key (${data.primaryKey.join(', ')}) — ` +
        `not supported in Fase 18. Use raw query:execute instead, or wait for Fase 19+ ` +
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

export const oracleUIAdapter: HandshakeUIAdapter = {
  service:     'oracle',
  displayName: 'Oracle',

  actionProfile(resource, operation) {
    const tpl = ORACLE_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'oracle', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(ORACLE_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...ORACLE_RESOURCES];
  },

  locators:         oracleLocators,
  FieldDescriptor:  OracleFieldDescriptor,
  NativeTypeConfig: OracleNativeTypeConfig,
  validateBody:     validateOracleBody,
};

registerUIAdapter(oracleUIAdapter);
