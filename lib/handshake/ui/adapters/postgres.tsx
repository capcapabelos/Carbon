// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/postgres.tsx — Fase 19.3
//
// Decimotercero HandshakeUIAdapter — PostgreSQL. 4 ops handshake-driven
// sobre 2 resources (table × 3 + query × 1). Cuarto SQL connection-based
// (después de Mssql Fase 16, MySQL Fase 17, Oracle Fase 18).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `POSTGRES_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/postgres.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 19.0-19.2 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 3 niveles: `database` (root) + `schema` (parent:
//      database) + `table` (parent: schema). Paridad con Mssql, vs
//      Oracle 2-level (Schema=Owner) y MySQL 2-level (DB=schema).
//   2. FieldDescriptor con chips: `identity` (Path A capture hint vía
//      RETURNING), `SERIAL` (legacy variant), `PK`, `JSONB`/`ARRAY`/
//      `UUID` semantic types, `required` (NOT NULL), `nullable`.
//   3. NativeTypeConfig: 13 editor types (boolean YES/NO, numeric,
//      ISO date/time/timestamptz, interval, JSONB/JSON textarea, UUID,
//      ARRAY brace syntax, ENUM dropdown, bytea hex, inet/cidr/macaddr,
//      tsvector, vector pgvector).
//   4. validateBody con 7 rules: identity for update, IDENTITY/SERIAL
//      rejection (insert outbound), drift detection (case-preserved),
//      SQL injection lint mirror via shared module (**CRITICAL** multi-
//      statement defense), ENUM value validation, empty bindings,
//      composite/missing PK detection.
//
// Lecciones materializadas desde día 1
// ────────────────────────────────────
//   M.1 (16.6): Consumes shared `lib/handshake/shared/postgresInjection
//        Guard.ts` — single source of truth con backend adapter Fase
//        19.2. **CRITICAL**: pg driver allows multi-statement by default
//        — guard's `;` mid-query rejection es la primary defense (vs
//        Oracle/Mssql/MySQL where driver rejects automáticamente).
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
  PostgresColumnDescriptor,
  PostgresSchemaData,
} from '@/lib/handshake/types';
import {
  SQL_COMMENT_PATTERNS,
  SQL_DANGEROUS_PATTERNS,
  stripStringLiterals,
} from '@/lib/handshake/shared/postgresInjectionGuard';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (4 ops × 2 resources)
// ──────────────────────────────────────────────────────────────────

type PostgresProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Insert response: externalId (Path A via RETURNING) + rowCount.
const POSTGRES_INSERT_RESPONSE_FIELDS = ['_externalId', '_rowsAffected'];

// Update response: only rowCount (pg native).
const POSTGRES_UPDATE_RESPONSE_FIELDS = ['_rowsAffected'];

// Select / Query response: dynamic shape.
const POSTGRES_QUERY_RESPONSE_FIELDS: string[] = [];

function makeTableProfilesUI(): Record<string, PostgresProfileTemplate> {
  return {
    insert: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: POSTGRES_INSERT_RESPONSE_FIELDS,
    },
    update: {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: POSTGRES_UPDATE_RESPONSE_FIELDS,
    },
    select: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: POSTGRES_QUERY_RESPONSE_FIELDS,
    },
  };
}

function makeQueryProfilesUI(): Record<string, PostgresProfileTemplate> {
  return {
    execute: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: POSTGRES_QUERY_RESPONSE_FIELDS,
    },
  };
}

const POSTGRES_PROFILES_MATRIX: Record<string, Record<string, PostgresProfileTemplate>> = {
  table: makeTableProfilesUI(),
  query: makeQueryProfilesUI(),
};

export const POSTGRES_RESOURCES: ReadonlyArray<string> = ['table', 'query'];

export const POSTGRES_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  table: ['insert', 'update', 'select'],
  query: ['execute'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — database (root) + schema (parent: database) + table (parent: schema)
// 3-level chain — paridad Mssql, primera vez en non-Mssql SQL service
// ──────────────────────────────────────────────────────────────────

interface PostgresDatabaseRow {
  name:       string;
  owner?:     string;
  encoding?:  string;
  collation?: string;
}

interface PostgresSchemaRow {
  name:   string;
  owner?: string;
}

interface PostgresTableRow {
  name:           string;
  schema:         string;
  database:       string;
  tableType:      'BASE TABLE' | 'VIEW' | 'MATERIALIZED VIEW';
  estimatedRows?: number;
}

function parsePostgresEnvelope<T>(
  json:    unknown,
  listKey: 'databases' | 'schemas' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from PostgreSQL ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `PostgreSQL ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const postgresLocators: LocatorDescriptor[] = [
  {
    id: 'database',
    label: 'Database',
    placeholder: '— select database —',
    hint: 'User databases on the server (system templates filtered: template0/template1).',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/postgres/databases?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parsePostgresEnvelope<PostgresDatabaseRow>(json, 'databases');
      return items.map((d) => ({
        value: d.name,
        label: d.encoding && d.encoding !== 'UTF8'
          ? `${d.name} · ${d.encoding}`
          : d.name,
      }));
    },
  },
  {
    id: 'schema',
    label: 'Schema',
    parentLocatorId: 'database',
    placeholder: '— select schema —',
    hint: 'Namespaces in the database. System schemas filtered (pg_catalog, information_schema, pg_temp_*, pg_toast*).',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const database = parentValues.database;
      if (!database) return null;
      return (
        `/api/services/postgres/schemas` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&database=${encodeURIComponent(database)}`
      );
    },
    parseResponse: (json) => {
      const items = parsePostgresEnvelope<PostgresSchemaRow>(json, 'schemas');
      return items.map((s) => ({
        value: s.name,
        // Surface 'public' explicitly (the default schema)
        label: s.name === 'public' ? 'public (default)' : s.name,
      }));
    },
  },
  {
    id: 'table',
    label: 'Table',
    parentLocatorId: 'schema',
    placeholder: '— select table or view —',
    hint: 'BASE TABLEs, VIEWs, and MATERIALIZED VIEWs in the schema.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const database = parentValues.database;
      const schema   = parentValues.schema;
      if (!database || !schema) return null;
      return (
        `/api/services/postgres/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&database=${encodeURIComponent(database)}` +
        `&schema=${encodeURIComponent(schema)}`
      );
    },
    parseResponse: (json) => {
      const items = parsePostgresEnvelope<PostgresTableRow>(json, 'tables');
      return items.map((t) => {
        let suffix = '';
        if (t.tableType === 'VIEW') suffix = ' · view';
        else if (t.tableType === 'MATERIALIZED VIEW') suffix = ' · matview';
        else if (typeof t.estimatedRows === 'number' && t.estimatedRows > 0) {
          suffix = ` · ~${formatRowCount(t.estimatedRows)} rows`;
        }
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
// FieldDescriptor slot — render rico de un column Postgres
// ──────────────────────────────────────────────────────────────────

interface PostgresFieldShape {
  name?:               unknown;
  ordinalPosition?:    unknown;
  dataType?:           unknown;
  nativeType?:         unknown;
  rawDataType?:        unknown;
  udtName?:            unknown;
  nullable?:           unknown;
  characterMaxLength?: unknown;
  numericPrecision?:   unknown;
  numericScale?:       unknown;
  isIdentity?:         unknown;
  isSerial?:           unknown;
  isPrimaryKey?:       unknown;
  arrayElementType?:   unknown;
  enumValues?:         unknown;
}

function isPostgresColumn(value: unknown): value is PostgresFieldShape {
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

const SEMANTIC_TYPES: ReadonlySet<string> = new Set([
  'jsonb', 'json', 'uuid', 'array', 'enum',
]);

/**
 * Format a Postgres type with size annotation. Prefer `udtName` (Postgres-
 * specific name like `varchar`, `int4`, `_text`) cuando disponible, augmented
 * con length/precision when known.
 */
function formatTypeWithSize(field: PostgresFieldShape): string {
  const dataType  = String(field.dataType ?? '').toLowerCase();
  const udtName   = typeof field.udtName === 'string' ? field.udtName : '';
  const charLen   = typeof field.characterMaxLength === 'number' ? field.characterMaxLength : null;
  const prec      = typeof field.numericPrecision   === 'number' ? field.numericPrecision   : null;
  const scale     = typeof field.numericScale       === 'number' ? field.numericScale       : null;
  const arrayElem = typeof field.arrayElementType === 'string' ? field.arrayElementType : '';

  // ARRAY: show element type
  if (dataType === 'array' && arrayElem) return `${arrayElem}[]`;

  // varchar(N), char(N) — size annotation
  const base = udtName || dataType;
  if (charLen !== null && (dataType === 'varchar' || dataType === 'char')) {
    return `${base}(${charLen})`;
  }

  // numeric(p,s), decimal(p,s) — precision/scale annotation
  if ((dataType === 'numeric' || dataType === 'decimal') && prec !== null) {
    return scale !== null ? `${base}(${prec},${scale})` : `${base}(${prec})`;
  }

  return base;
}

export function PostgresFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isPostgresColumn(field)) return null;

  const name         = String(field.name);
  const isIdentity   = field.isIdentity === true;
  const isSerial     = field.isSerial === true;
  const isPrimaryKey = field.isPrimaryKey === true;
  const nullable     = field.nullable === true;
  const ordinal      = typeof field.ordinalPosition === 'number' ? field.ordinalPosition : 0;
  const typeFmt      = formatTypeWithSize(field);
  const dataType     = String(field.dataType ?? '').toLowerCase();
  const isSemantic   = SEMANTIC_TYPES.has(dataType);
  const enumCount    = Array.isArray(field.enumValues) ? field.enumValues.length : 0;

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

        {isIdentity && !isSerial && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            identity
          </span>
        )}
        {isSerial && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            serial
          </span>
        )}
        {isPrimaryKey && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 100, 200, 0.10)', color: '#1a5599' }}>
            PK
          </span>
        )}
        {isSemantic && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            {dataType === 'array' ? 'ARRAY' : dataType.toUpperCase()}
          </span>
        )}
        {!nullable && !isIdentity && !isSerial && (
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
      </div>

      {(isIdentity || isSerial) && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          {isSerial ? 'SERIAL' : 'IDENTITY'} — value generated by Postgres (Path A capture via RETURNING clause)
        </div>
      )}
      {dataType === 'jsonb' && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          JSONB — binary JSON storage with indexing support (preferred over text-based JSON)
        </div>
      )}
      {dataType === 'array' && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Native array — Postgres serializes via {'{val1,val2}'} syntax or pg driver array protocol
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — 13 editor types
// ──────────────────────────────────────────────────────────────────

const POSTGRES_NUMERIC_TYPES = new Set<string>([
  'postgres:smallint', 'postgres:integer', 'postgres:bigint',
  'postgres:decimal',  'postgres:numeric',
  'postgres:real',     'postgres:double_precision',
  'postgres:smallserial', 'postgres:serial', 'postgres:bigserial',
  'postgres:money',
]);

const POSTGRES_DATE_TYPES = new Set<string>([
  'postgres:date',
  'postgres:time', 'postgres:timetz',
  'postgres:timestamp', 'postgres:timestamptz',
]);

const POSTGRES_NETWORK_TYPES = new Set<string>([
  'postgres:inet', 'postgres:cidr', 'postgres:macaddr', 'postgres:macaddr8',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function PostgresNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — YES/NO dropdown
  if (nativeType === 'postgres:boolean') {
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
  if (POSTGRES_NUMERIC_TYPES.has(nativeType)) {
    const isLargePrecision = nativeType === 'postgres:bigint'
      || nativeType === 'postgres:bigserial'
      || nativeType === 'postgres:numeric'
      || nativeType === 'postgres:decimal';
    const placeholder = isLargePrecision
      ? '0 (BIGINT/NUMERIC may exceed JS safe integer — pg returns string for safety)'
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

  // Date / timestamp / timestamptz / timetz — text input ISO 8601
  if (POSTGRES_DATE_TYPES.has(nativeType)) {
    let placeholder = '2026-04-15 10:30:00';
    if (nativeType === 'postgres:date') {
      placeholder = '2026-04-15 (date)';
    } else if (nativeType === 'postgres:time') {
      placeholder = '10:30:00 (time, no TZ)';
    } else if (nativeType === 'postgres:timetz') {
      placeholder = '10:30:00-05:00 (time with TZ)';
    } else if (nativeType === 'postgres:timestamptz') {
      placeholder = '2026-04-15 10:30:00-05:00 (timestamp with TZ)';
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

  // Interval — Postgres ISO 8601 interval syntax
  if (nativeType === 'postgres:interval') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="1 year 2 months 5 days OR P1Y2M5D"
        style={INPUT_STYLE}
      />
    );
  }

  // JSONB / JSON — textarea (pg driver serializes JS objects natively)
  if (nativeType === 'postgres:jsonb' || nativeType === 'postgres:json') {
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

  // UUID — input with format hint
  if (nativeType === 'postgres:uuid') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="00000000-0000-0000-0000-000000000000"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // ARRAY — Postgres `{val1,val2}` syntax hint
  if (nativeType === 'postgres:array') {
    const arrayElem = isPostgresColumn(serviceField) && typeof serviceField.arrayElementType === 'string'
      ? serviceField.arrayElementType
      : '';
    const placeholder = arrayElem
      ? `${'{a,b,c}'} or [a,b,c] (${arrayElem}[])`
      : `${'{a,b,c}'} or [a,b,c]`;
    return (
      <textarea
        rows={2}
        value={typeof value === 'string' ? value : (Array.isArray(value) ? JSON.stringify(value) : '')}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // ENUM — dropdown si enumValues populated, fallback a text
  if (nativeType === 'postgres:enum') {
    const choices = isPostgresColumn(serviceField) && Array.isArray(serviceField.enumValues)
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

  // Bytea / bit / varbit — hex string hint
  if (nativeType === 'postgres:bytea'
      || nativeType === 'postgres:bit'
      || nativeType === 'postgres:varbit') {
    const placeholder = nativeType === 'postgres:bytea'
      ? "\\x48656C6C6F or base64"
      : "B'10110' or hex";
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Network types — inet/cidr/macaddr/macaddr8
  if (POSTGRES_NETWORK_TYPES.has(nativeType)) {
    let placeholder = '192.168.1.1';
    if (nativeType === 'postgres:cidr')     placeholder = '192.168.1.0/24';
    else if (nativeType === 'postgres:macaddr')  placeholder = '08:00:2b:01:02:03';
    else if (nativeType === 'postgres:macaddr8') placeholder = '08:00:2b:01:02:03:04:05';
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // XML — textarea
  if (nativeType === 'postgres:xml') {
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

  // tsvector / tsquery — text-search content
  if (nativeType === 'postgres:tsvector') {
    return (
      <textarea
        rows={2}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="'word1' 'word2' OR to_tsvector('english', 'text content')"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }
  if (nativeType === 'postgres:tsquery') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="'word1 & word2' OR 'phrase':*"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Vector — pgvector array of numbers
  if (nativeType === 'postgres:vector') {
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

  // Range / multirange — Postgres range literal syntax
  if (nativeType === 'postgres:range' || nativeType === 'postgres:multirange') {
    const placeholder = nativeType === 'postgres:range'
      ? "[1,10) or '[2026-01-01,2026-12-31)'"
      : "{[1,5),[10,20)} (multirange)";
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Geometric / geometry — placeholder hints (PostGIS typically uses WKT)
  if (nativeType === 'postgres:geometric' || nativeType === 'postgres:geometry') {
    const placeholder = nativeType === 'postgres:geometry'
      ? 'POINT(0 0) OR ST_GeomFromText(...)'
      : '(x,y) for point, [(x1,y1),(x2,y2)] for path, etc.';
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Default (varchar/text/etc.) — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 19.3 (7 rules)
// ──────────────────────────────────────────────────────────────────

const POSTGRES_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  table: new Set(['insert', 'update', 'select']),
  query: new Set(['execute']),
};

/**
 * System fields request-side. EXEMPT del drift warning.
 *
 *   · Locator system fields (database/schema/table)
 *   · Adapter-output (sql, parameters, primaryKey, identityColumn,
 *     returningColumn, useExactFieldNames)
 *   · Pagination (cursor, limit, offset, returnAll, singlePage, nextLink)
 *   · Query op (query)
 */
const POSTGRES_REQUEST_PARAMS = new Set([
  'database', 'schema', 'table',
  'sql', 'parameters',
  'query',
  'cursor', 'limit', 'offset', 'returnAll', 'singlePage', 'nextLink',
  'primaryKey', 'identityColumn', 'returningColumn',
  'useExactFieldNames',
]);

export function validatePostgresBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = POSTGRES_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as PostgresSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, PostgresColumnDescriptor>(
    columns.map((c) => [c.name, c]),
  );
  const outbound = draft.outbound ?? [];
  const tableLabel = data?.table?.name ?? draft.resource;
  const fqn = data?.database && data?.schema && data?.table?.name
    ? `${data.database}.${data.schema}.${data.table.name}`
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
  // Rule 2: IDENTITY/SERIAL column rejection in insert outbound
  // Postgres 10+ GENERATED AS IDENTITY + legacy SERIAL/BIGSERIAL
  // (sequence-fed via column_default = nextval(...)) son AMBOS auto-
  // populated via RETURNING — outbound bindings are silently overridden.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert') {
    for (const b of outbound) {
      if (POSTGRES_REQUEST_PARAMS.has(b.serviceField)) continue;
      const col = columnByName.get(b.serviceField);
      if (!col) continue;  // covered by Rule 3 (drift)

      if (col.isIdentity || col.isSerial) {
        const flag = col.isSerial ? 'SERIAL' : 'IDENTITY';
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Column '${b.serviceField}' is a ${flag} column — Postgres ` +
            `populates the value automatically. Remove the binding; ` +
            `the value will be captured via RETURNING "${b.serviceField}" ` +
            `(Path A) post-INSERT.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Drift detection — outbound binding to unknown column
  // Postgres preserves case for quoted identifiers (vs Oracle's
  // uppercase normalization) — case-sensitive matching.
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'table' && columns.length > 0) {
    for (const b of outbound) {
      if (POSTGRES_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of table '${fqn}'. Schema may have drifted ` +
            `(column added/renamed in Postgres) — consider re-discovering. ` +
            `Note: Postgres preserves case for quoted identifiers — exact match required.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: SQL injection lint (query:execute)
  // **CRITICAL** — Postgres driver allows multi-statement by default;
  // mid-query `;` is the primary defense against injection.
  // Single source de truth (lección 16.6 M.1 desde día 1).
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'query' && draft.operation === 'execute') {
    const queryBinding = outbound.find((b) => b.serviceField === 'query');
    if (queryBinding && queryBinding.source.kind === 'static'
        && typeof queryBinding.source.value === 'string') {
      const sql = queryBinding.source.value;

      // Comment markers (2 styles Postgres: --, /* */)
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

      // Mid-query semicolon (CRITICAL — pg allows multi-statement)
      // Strip 3 literal styles first ('...', $$tag$$, E'...')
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
            `queries are blocked (Postgres driver allows them by default; ` +
            `defense-in-depth required). Use a single SELECT/INSERT/UPDATE/DELETE.`,
        });
      }

      // DDL / control / package keywords (run on stripped sql)
      for (const { pattern, label } of SQL_DANGEROUS_PATTERNS) {
        if (pattern.test(stripped)) {
          issues.push({
            severity: 'error',
            path:     '$.outbound.query',
            code:     'invalid_binding_source',
            message:
              `Query contains blocked ${label} keyword. Allowed: SELECT, INSERT, ` +
              `UPDATE, DELETE, MERGE (PG15+), WITH (CTE), RETURNING. Blocked at ` +
              `execution-time.`,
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
    if (POSTGRES_REQUEST_PARAMS.has(b.serviceField)) continue;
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
          `values [${preview}${more}]. Postgres will reject the INSERT/UPDATE with ` +
          `'invalid input value for enum' error.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: insert without column bindings → empty row warning
  // (excluding IDENTITY/SERIAL and system params from data field count)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'insert' && draft.resource === 'table' && columns.length > 0) {
    const dataBindings = outbound.filter((b) =>
      !POSTGRES_REQUEST_PARAMS.has(b.serviceField)
      && columnByName.has(b.serviceField)
      && !columnByName.get(b.serviceField)!.isIdentity
      && !columnByName.get(b.serviceField)!.isSerial
    );
    if (dataBindings.length === 0) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `table:insert without any data column bindings will create a row with only ` +
          `IDENTITY/SERIAL/default values. Bind at least one non-IDENTITY column.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: composite/missing PK detection for update (Fase 19 limit)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && draft.resource === 'table'
      && data?.primaryKey && data.primaryKey.length > 1) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has composite primary key (${data.primaryKey.join(', ')}) — ` +
        `not supported in Fase 19. Use raw query:execute instead, or wait for Fase 20+ ` +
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

export const postgresUIAdapter: HandshakeUIAdapter = {
  service:     'postgres',
  displayName: 'PostgreSQL',

  actionProfile(resource, operation) {
    const tpl = POSTGRES_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'postgres', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(POSTGRES_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...POSTGRES_RESOURCES];
  },

  locators:         postgresLocators,
  FieldDescriptor:  PostgresFieldDescriptor,
  NativeTypeConfig: PostgresNativeTypeConfig,
  validateBody:     validatePostgresBody,
};

registerUIAdapter(postgresUIAdapter);
