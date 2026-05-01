// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/supabase.tsx — Fase 22.3
//
// Decimosexto HandshakeUIAdapter — Supabase. 5 ops handshake-driven
// sobre 1 resource (row × 5). Primero PostgREST/REST con backing
// PostgreSQL (vs los 4 SQL connection-based: Mssql/MySQL/Oracle/Postgres).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `SUPABASE_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/supabase.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 22.0-22.2 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2 niveles: `schema` (root) + `table` (parent:
//      schema). Diferenciador vs Postgres 3-level — el project URL ya
//      define la database.
//   2. FieldDescriptor con chips: `identity` (Path A capture hint vía
//      Prefer: return=representation), `PK`, `FK` (with target hint),
//      `JSONB`/`ARRAY`/`UUID` semantic types, `required` (NOT NULL),
//      `nullable`, `enum` (con count).
//   3. NativeTypeConfig: 13 editor types (boolean YES/NO, numeric,
//      ISO date/time/timestamptz, interval, JSONB/JSON textarea, UUID,
//      ARRAY brace syntax, ENUM dropdown, bytea hex, inet/cidr/macaddr,
//      vector pgvector).
//   4. validateBody con 6 rules: identity for update/get, IDENTITY
//      rejection (create outbound), drift detection (case-preserved),
//      ENUM value validation, empty bindings warning, composite/missing
//      PK detection. NO injection guard rule (vs Postgres) — PostgREST
//      atomic per-table endpoints.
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
  SupabaseColumnDescriptor,
  SupabaseSchemaData,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (5 ops × 1 resource)
// ──────────────────────────────────────────────────────────────────

type SupabaseProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Create response: externalId (Path A via return=representation) + row fields
const SUPABASE_CREATE_RESPONSE_FIELDS = ['_externalId'];

// Update / upsert response: returned row fields
const SUPABASE_WRITE_RESPONSE_FIELDS: string[] = [];

// Get / getAll response: dynamic shape (table-driven)
const SUPABASE_READ_RESPONSE_FIELDS: string[] = [];

function makeRowProfilesUI(): Record<string, SupabaseProfileTemplate> {
  return {
    create: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: SUPABASE_CREATE_RESPONSE_FIELDS,
    },
    update: {
      contract: 'outbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: SUPABASE_WRITE_RESPONSE_FIELDS,
    },
    upsert: {
      contract: 'outbound',
      needsIdentity: false, identityKind: 'fieldMatch',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: SUPABASE_WRITE_RESPONSE_FIELDS,
    },
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: SUPABASE_READ_RESPONSE_FIELDS,
    },
    getAll: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: SUPABASE_READ_RESPONSE_FIELDS,
    },
  };
}

const SUPABASE_PROFILES_MATRIX: Record<string, Record<string, SupabaseProfileTemplate>> = {
  row: makeRowProfilesUI(),
};

export const SUPABASE_RESOURCES: ReadonlyArray<string> = ['row'];

export const SUPABASE_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  row: ['create', 'update', 'upsert', 'get', 'getAll'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — schema (root) + table (parent: schema)
// 2-level chain — diferenciador vs Postgres 3-level
// ──────────────────────────────────────────────────────────────────

interface SupabaseSchemaRow {
  name:    string;
  probed?: boolean;
}

interface SupabaseTableRow {
  name:        string;
  schema:      string;
  tableType:   'BASE TABLE' | 'VIEW';
  description?: string;
}

function parseSupabaseEnvelope<T>(
  json:    unknown,
  listKey: 'schemas' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Supabase ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Supabase ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const supabaseLocators: LocatorDescriptor[] = [
  {
    id: 'schema',
    label: 'Schema',
    placeholder: '— select schema —',
    hint: 'Schemas exposed by your PostgREST configuration. "public" is default; "storage" / "graphql_public" require db-schemas opt-in.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/supabase/schemas?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseSupabaseEnvelope<SupabaseSchemaRow>(json, 'schemas');
      return items.map((s) => ({
        value: s.name,
        label: s.name === 'public' ? 'public (default)' : s.name,
      }));
    },
  },
  {
    id: 'table',
    label: 'Table',
    parentLocatorId: 'schema',
    placeholder: '— select table or view —',
    hint: 'BASE TABLEs and VIEWs in the schema. Tables with POST/PATCH support are writable.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const schema = parentValues.schema;
      if (!schema) return null;
      return (
        `/api/services/supabase/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&schema=${encodeURIComponent(schema)}`
      );
    },
    parseResponse: (json) => {
      const items = parseSupabaseEnvelope<SupabaseTableRow>(json, 'tables');
      return items.map((t) => {
        const suffix = t.tableType === 'VIEW' ? ' · view' : '';
        return { value: t.name, label: `${t.name}${suffix}` };
      });
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un column Supabase
// ──────────────────────────────────────────────────────────────────

interface SupabaseFieldShape {
  name?:               unknown;
  ordinalPosition?:    unknown;
  dataType?:           unknown;
  nativeType?:         unknown;
  rawFormat?:          unknown;
  rawType?:            unknown;
  nullable?:           unknown;
  characterMaxLength?: unknown;
  isIdentity?:         unknown;
  isPrimaryKey?:       unknown;
  isForeignKey?:       unknown;
  foreignKeyRef?:      unknown;
  arrayElementType?:   unknown;
  enumValues?:         unknown;
}

function isSupabaseColumn(value: unknown): value is SupabaseFieldShape {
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
 * Format a Supabase type with size annotation. Prefer `rawFormat` (PG type
 * name canonical, ej. 'character varying') augmented con length when known.
 */
function formatTypeWithSize(field: SupabaseFieldShape): string {
  const dataType  = String(field.dataType ?? '').toLowerCase();
  const rawFormat = typeof field.rawFormat === 'string' ? field.rawFormat : '';
  const charLen   = typeof field.characterMaxLength === 'number' ? field.characterMaxLength : null;
  const arrayElem = typeof field.arrayElementType === 'string' ? field.arrayElementType : '';

  // ARRAY: show element type
  if (dataType === 'array' && arrayElem) return `${arrayElem}[]`;

  // varchar(N), char(N) — size annotation
  const base = rawFormat || dataType;
  if (charLen !== null && (dataType === 'varchar' || dataType === 'char')) {
    return `${base}(${charLen})`;
  }

  return base;
}

export function SupabaseFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isSupabaseColumn(field)) return null;

  const name         = String(field.name);
  const isIdentity   = field.isIdentity === true;
  const isPrimaryKey = field.isPrimaryKey === true;
  const isForeignKey = field.isForeignKey === true;
  const nullable     = field.nullable === true;
  const ordinal      = typeof field.ordinalPosition === 'number' ? field.ordinalPosition : 0;
  const typeFmt      = formatTypeWithSize(field);
  const dataType     = String(field.dataType ?? '').toLowerCase();
  const isSemantic   = SEMANTIC_TYPES.has(dataType);
  const enumCount    = Array.isArray(field.enumValues) ? field.enumValues.length : 0;

  const fkRef = field.foreignKeyRef as
    | { schema?: string; table?: string; column?: string }
    | undefined;
  const fkLabel = fkRef && fkRef.table && fkRef.column
    ? `${fkRef.schema ? fkRef.schema + '.' : ''}${fkRef.table}.${fkRef.column}`
    : null;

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
        {isForeignKey && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 140, 100, 0.12)', color: '#1a6e54' }}>
            FK
          </span>
        )}
        {isSemantic && (
          <span style={{ ...CHIP_BASE, background: 'rgba(120, 60, 180, 0.10)', color: '#5a3a85' }}>
            {dataType === 'array' ? 'ARRAY' : dataType.toUpperCase()}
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
        {dataType === 'enum' && enumCount > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {enumCount} value{enumCount === 1 ? '' : 's'}
          </span>
        )}
      </div>

      {isIdentity && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          IDENTITY — value generated by Postgres (Path A capture via Prefer: return=representation)
        </div>
      )}
      {isForeignKey && fkLabel && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          References <code style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{fkLabel}</code>
        </div>
      )}
      {dataType === 'jsonb' && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          JSONB — binary JSON storage with indexing support (preferred over text-based JSON)
        </div>
      )}
      {dataType === 'array' && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          Native PG array — PostgREST serializes via JSON or {'{val1,val2}'} syntax
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — 13 editor types
// ──────────────────────────────────────────────────────────────────

const SUPABASE_NUMERIC_TYPES = new Set<string>([
  'supabase:smallint', 'supabase:integer', 'supabase:bigint',
  'supabase:decimal',  'supabase:numeric',
  'supabase:real',     'supabase:double_precision',
  'supabase:money',
]);

const SUPABASE_DATE_TYPES = new Set<string>([
  'supabase:date',
  'supabase:time', 'supabase:timetz',
  'supabase:timestamp', 'supabase:timestamptz',
]);

const SUPABASE_NETWORK_TYPES = new Set<string>([
  'supabase:inet', 'supabase:cidr', 'supabase:macaddr',
]);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function SupabaseNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Boolean — YES/NO dropdown
  if (nativeType === 'supabase:boolean') {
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
  if (SUPABASE_NUMERIC_TYPES.has(nativeType)) {
    const isLargePrecision = nativeType === 'supabase:bigint'
      || nativeType === 'supabase:numeric'
      || nativeType === 'supabase:decimal';
    const placeholder = isLargePrecision
      ? '0 (BIGINT/NUMERIC may exceed JS safe integer)'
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
  if (SUPABASE_DATE_TYPES.has(nativeType)) {
    let placeholder = '2026-04-15 10:30:00';
    if (nativeType === 'supabase:date') {
      placeholder = '2026-04-15 (date)';
    } else if (nativeType === 'supabase:time') {
      placeholder = '10:30:00 (time, no TZ)';
    } else if (nativeType === 'supabase:timetz') {
      placeholder = '10:30:00-05:00 (time with TZ)';
    } else if (nativeType === 'supabase:timestamptz') {
      placeholder = '2026-04-15T10:30:00Z (ISO 8601 with TZ)';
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
  if (nativeType === 'supabase:interval') {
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

  // JSONB / JSON — textarea (PostgREST serializes JS objects natively)
  if (nativeType === 'supabase:jsonb' || nativeType === 'supabase:json') {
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
  if (nativeType === 'supabase:uuid') {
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

  // ARRAY — Postgres `{val1,val2}` syntax hint or JSON array
  if (nativeType === 'supabase:array') {
    const arrayElem = isSupabaseColumn(serviceField) && typeof serviceField.arrayElementType === 'string'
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
  if (nativeType === 'supabase:enum') {
    const choices = isSupabaseColumn(serviceField) && Array.isArray(serviceField.enumValues)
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

  // Bytea — hex string hint
  if (nativeType === 'supabase:bytea') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="\\x48656C6C6F or base64"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Network types — inet/cidr/macaddr
  if (SUPABASE_NETWORK_TYPES.has(nativeType)) {
    let placeholder = '192.168.1.1';
    if (nativeType === 'supabase:cidr')         placeholder = '192.168.1.0/24';
    else if (nativeType === 'supabase:macaddr') placeholder = '08:00:2b:01:02:03';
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

  // Vector — pgvector array of numbers
  if (nativeType === 'supabase:vector') {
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

  // System fields — onConflict, schema, table, filter, cursor, limit
  if (nativeType === 'supabase:onConflict') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="email OR id,org_id (comma-separated for composite)"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }
  if (nativeType === 'supabase:filter') {
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="status=eq.active OR id=in.(1,2,3)"
        style={{ ...INPUT_STYLE, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  // Default (varchar/text/etc.) — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 22.3 (6 rules)
// ──────────────────────────────────────────────────────────────────

const SUPABASE_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  row: new Set(['create', 'update', 'upsert', 'get', 'getAll']),
};

/**
 * System fields request-side. EXEMPT del drift warning.
 *
 *   · Locator system fields (schema/table)
 *   · Adapter-output (filterType, filterString, primaryKey, identityColumn,
 *     onConflict, useExactFieldNames, useCustomSchema, dataToSend, tableId)
 *   · Pagination (cursor, limit, offset, returnAll)
 */
const SUPABASE_REQUEST_PARAMS = new Set([
  'schema', 'table', 'tableId',
  'filterType', 'filterString', 'filters', 'matchType',
  'cursor', 'limit', 'offset', 'returnAll',
  'primaryKey', 'identityColumn',
  'onConflict', 'on_conflict',
  'dataToSend', 'inputsToIgnore', 'fieldsUi',
  'useCustomSchema', 'useExactFieldNames',
]);

const PK_REQUIRED_OPS: ReadonlySet<string> = new Set(['update', 'get']);

export function validateSupabaseBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = SUPABASE_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as SupabaseSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, SupabaseColumnDescriptor>(
    columns.map((c) => [c.name, c]),
  );
  const outbound = draft.outbound ?? [];
  const tableLabel = data?.table?.name ?? draft.resource;
  const fqn = data?.schema && data?.table?.name
    ? `${data.schema}.${data.table.name}`
    : tableLabel;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: update/get require externalId identity (PK locator)
  // ──────────────────────────────────────────────────────────────
  if (PK_REQUIRED_OPS.has(draft.operation) && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `row:${draft.operation} requires externalId identity (the primary key value). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: IDENTITY column rejection in create outbound
  // PostgREST/PG auto-populates identity columns — outbound bindings
  // are silently overridden post-INSERT.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create') {
    for (const b of outbound) {
      if (SUPABASE_REQUEST_PARAMS.has(b.serviceField)) continue;
      const col = columnByName.get(b.serviceField);
      if (!col) continue;  // covered by Rule 3 (drift)

      if (col.isIdentity) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'invalid_binding_source',
          message:
            `Column '${b.serviceField}' is an IDENTITY column — Supabase populates ` +
            `the value automatically. Remove the binding; the value will be captured ` +
            `via Prefer: return=representation (Path A) post-INSERT.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Drift detection — outbound binding to unknown column
  // PostgREST preserves case (vs Oracle uppercase normalization) —
  // case-sensitive matching.
  // ──────────────────────────────────────────────────────────────
  if (columns.length > 0) {
    for (const b of outbound) {
      if (SUPABASE_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of table '${fqn}'. Schema may have drifted ` +
            `(column added/renamed in Postgres) — consider re-discovering. ` +
            `Note: PostgREST preserves case — exact match required.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: ENUM value validation (warning if static value not in
  // allowed enumValues). Solo aplica cuando enumValues está populated
  // Y binding source es static.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (SUPABASE_REQUEST_PARAMS.has(b.serviceField)) continue;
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
          `values [${preview}${more}]. PostgREST will reject the INSERT/UPDATE with ` +
          `'invalid input value for enum' error.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: create/upsert without column bindings → empty row warning
  // (excluding IDENTITY and system params from data field count)
  // ──────────────────────────────────────────────────────────────
  if ((draft.operation === 'create' || draft.operation === 'upsert') && columns.length > 0) {
    const dataBindings = outbound.filter((b) =>
      !SUPABASE_REQUEST_PARAMS.has(b.serviceField)
      && columnByName.has(b.serviceField)
      && !columnByName.get(b.serviceField)!.isIdentity
    );
    if (dataBindings.length === 0) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `row:${draft.operation} without any data column bindings will create a row ` +
          `with only IDENTITY/default values. Bind at least one non-IDENTITY column.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: composite/missing PK detection for update/get (Fase 22 limit)
  // ──────────────────────────────────────────────────────────────
  if (PK_REQUIRED_OPS.has(draft.operation)
      && data?.primaryKey && data.primaryKey.length > 1) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has composite primary key (${data.primaryKey.join(', ')}) — ` +
        `not supported in Fase 22. Single-PK only en MVP.`,
    });
  }
  if (PK_REQUIRED_OPS.has(draft.operation)
      && data?.primaryKey && data.primaryKey.length === 0) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `Table '${fqn}' has no primary key — can't safely ${draft.operation.toUpperCase()} ` +
        `row-by-row. Add a primary key or use a different operation.`,
    });
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const supabaseUIAdapter: HandshakeUIAdapter = {
  service:     'supabase',
  displayName: 'Supabase',

  actionProfile(resource, operation) {
    const tpl = SUPABASE_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'supabase', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(SUPABASE_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...SUPABASE_RESOURCES];
  },

  locators:         supabaseLocators,
  FieldDescriptor:  SupabaseFieldDescriptor,
  NativeTypeConfig: SupabaseNativeTypeConfig,
  validateBody:     validateSupabaseBody,
};

registerUIAdapter(supabaseUIAdapter);
