// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/googleBigQuery.tsx — Fase 9.5
//
// Tercer HandshakeUIAdapter del paradigma. Sigue el patrón de
// `airtable.tsx` (locator chain de 2) y `awsDynamoDb.tsx` (slot
// validateBody arity check) — extendido a 3 locators encadenados:
// project → dataset → table.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `BQ_RECORD_PROFILES` debe permanecer en sync con
// `lib/handshake/adapters/googleBigQuery.ts:ACTION_PROFILES`.
// `validateHandshakeRuntime` detecta drift al ejecutar.
//
// Decisión: location NO se expone como locator. Cada dataset ya
// vive en una location y la inferimos del schema. Si el user necesita
// override (cross-region routing), bindea `location` como outbound
// system field — el wizard lo permite vía Outbound editor.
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
  GoogleBigQuerySchemaData,
  HandshakeDraft,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='record')
// ──────────────────────────────────────────────────────────────────
//
// 1 op handshake-driven: getAll. `create` queda governed (audit-only,
// fuera del paradigma handshake).
//
// `staticResponseFields=[]` porque BigQuery no añade metadata implícita
// a la response como Airtable's `id`/`createdTime`. El user mappea
// columns explícitas vía inbound bindings desde el snapshot descubierto.

type RecordProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

const BQ_RECORD_PROFILES: Record<string, RecordProfileTemplate> = {
  getAll: {
    contract:      'inbound',
    needsIdentity: false,
    identityKind:  'insertOnly',
    hasOutbound:   true,   // sqlQuery + endpoint params son outbound system fields
    hasInbound:    true,
    batchInbound:  true,
    staticResponseFields: [],
  },
};

export const GOOGLE_BIGQUERY_OPERATIONS: ReadonlyArray<string> = ['getAll'];

// ──────────────────────────────────────────────────────────────────
// Locators — project → dataset → table
// ──────────────────────────────────────────────────────────────────

interface BqProjectRow { id: string; friendlyName?: string }
interface BqDatasetRow { id: string; friendlyName?: string; location?: string }
interface BqTableRow   { id: string; friendlyName?: string; type?: string }

function parseBqEnvelope<T>(
  json: unknown, listKey: 'projects' | 'datasets' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Google BigQuery ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Google BigQuery ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const googleBigQueryLocators: LocatorDescriptor[] = [
  {
    id: 'projectId',
    label: 'Project',
    placeholder: '— select GCP project —',
    hint: 'Project that contains the dataset to query.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/googleBigQuery/projects?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const projects = parseBqEnvelope<BqProjectRow>(json, 'projects');
      return projects.map((p) => ({
        value: p.id,
        label: p.friendlyName ? `${p.friendlyName} (${p.id})` : p.id,
      }));
    },
  },
  {
    id: 'datasetId',
    label: 'Dataset',
    parentLocatorId: 'projectId',
    placeholder: '— select dataset —',
    hint: 'Dataset within the selected project.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const projectId = parentValues.projectId;
      if (!projectId) return null;
      return (
        `/api/services/googleBigQuery/datasets` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&projectId=${encodeURIComponent(projectId)}`
      );
    },
    parseResponse: (json) => {
      const datasets = parseBqEnvelope<BqDatasetRow>(json, 'datasets');
      return datasets.map((d) => ({
        value: d.id,
        // Surface location en el label para que el user vea cross-region.
        label: d.location ? `${d.id} · ${d.location}` : d.id,
      }));
    },
  },
  {
    id: 'tableId',
    label: 'Table',
    parentLocatorId: 'datasetId',
    placeholder: '— select table or view —',
    hint: 'Tables, views, materialized views and external tables are all queryable.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const projectId = parentValues.projectId;
      const datasetId = parentValues.datasetId;
      if (!projectId || !datasetId) return null;
      return (
        `/api/services/googleBigQuery/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&projectId=${encodeURIComponent(projectId)}` +
        `&datasetId=${encodeURIComponent(datasetId)}`
      );
    },
    parseResponse: (json) => {
      const tables = parseBqEnvelope<BqTableRow>(json, 'tables');
      return tables.map((t) => ({
        value: t.id,
        // Type sufijo (VIEW/MV/EXTERNAL) ayuda al user a distinguir.
        label: t.type && t.type !== 'TABLE'
          ? `${t.id} · ${t.type.toLowerCase().replace(/_/g, ' ')}`
          : t.id,
      }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un BQ field
// ──────────────────────────────────────────────────────────────────
//
// Recibe row de `serviceData.fields[]` (shape `GoogleBigQueryFieldDescriptor`).
// Ventaja vs DynamoDB: BQ tiene `description` por field — la mostramos
// inline. Mode REPEATED y REQUIRED se badge separado.

interface BqFieldShape {
  name?:        unknown;
  type?:        unknown;
  mode?:        unknown;
  nativeType?:  unknown;
  description?: unknown;
  fields?:      unknown;
}

function isBqField(value: unknown): value is BqFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

export function GoogleBigQueryFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isBqField(field)) return null;
  const mode = String(field.mode ?? 'NULLABLE');
  const isRepeated = mode === 'REPEATED';
  const isRequired = mode === 'REQUIRED';
  const isStruct   = String(field.type).toUpperCase() === 'RECORD'
                  || String(field.type).toUpperCase() === 'STRUCT';
  const description = typeof field.description === 'string' ? field.description : '';
  const nestedCount = Array.isArray(field.fields) ? field.fields.length : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{String(field.name)}</span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{String(field.type)}</span>

        {isRepeated && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(74, 144, 226, 0.18)',
            color: '#1f5390',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            array
          </span>
        )}
        {isRequired && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(220, 50, 50, 0.12)',
            color: '#a02020',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            required
          </span>
        )}
        {isStruct && nestedCount > 0 && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0, 0, 0, 0.05)',
            color: 'rgba(0, 0, 0, 0.55)',
          }}>
            {nestedCount} nested
          </span>
        )}
      </div>
      {description && (
        <div style={{
          fontSize: 10,
          opacity: 0.7,
          fontStyle: 'italic',
        }}>
          {description}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig slot — JSON input para struct / json / array
// ──────────────────────────────────────────────────────────────────
//
// Cuando un outbound binding tiene `nativeType=googlebigquery:struct`,
// `:json` o `:array` con BindingSource kind='static', el OutboundEditor
// delega el input a este componente. Mismo patrón DynamoDB map/list.
//
// NOTE: en la operación getAll real BQ no tiene outbound data-cell
// bindings (es inbound puro), pero el slot sigue disponible por si
// el user lo bindea como source de un computed (poco común pero válido).

const STRUCTURED_NATIVE_TYPES = new Set<string>([
  'googlebigquery:struct',
  'googlebigquery:json',
  'googlebigquery:array',
]);

export function GoogleBigQueryNativeTypeConfig({
  nativeType, value, onChange,
}: NativeTypeConfigProps) {
  if (!STRUCTURED_NATIVE_TYPES.has(nativeType)) return null;

  const initial = (() => {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string')             return value;
    try { return JSON.stringify(value, null, 2); }
    catch { return ''; }
  })();

  const placeholder =
    nativeType === 'googlebigquery:struct' ? '{ "city": "SF" }' :
    nativeType === 'googlebigquery:json'   ? '{ "key": "value" }' :
    nativeType === 'googlebigquery:array'  ? '["a", "b", "c"]' :
                                              '...';

  return (
    <textarea
      value={initial}
      onChange={(e) => {
        const text = e.target.value;
        if (text.trim() === '') {
          onChange(null);
          return;
        }
        try {
          onChange(JSON.parse(text));
        } catch {
          // Conservar text raw — sign-time validate rechaza si no parsea.
          onChange(text);
        }
      }}
      placeholder={placeholder}
      rows={3}
      style={{
        fontSize:    11,
        padding:     '4px 6px',
        borderRadius: 3,
        border:       '1px solid rgba(0,0,0,0.12)',
        width:        '100%',
        fontFamily:   'ui-monospace, SFMono-Regular, Menlo, monospace',
      }}
    />
  );
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 9.5
// ──────────────────────────────────────────────────────────────────
//
// Reglas BigQuery-specific que el core no puede expresar:
//
//   1. ERROR: outbound binding con `serviceField=sqlQuery` debe existir.
//      Sin sqlQuery no hay query — el handshake no puede ejecutar nada.
//
//   2. WARNING: outbound binding con `serviceField=maximumBytesBilled`
//      ausente. BigQuery cobra por bytes scanned; sin cap, una query mal
//      escrita en una tabla TB-scale puede facturar miles de USD por error.
//      No bloqueamos (paternalismo) pero advertimos visiblemente.
//
// Idempotente, cheap, sync — sin async/fetch/side-effects.

export function validateGoogleBigQueryBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  // Solo aplica al record:getAll (única op handshake-driven en BQ).
  if (draft.operation !== 'getAll') return [];

  const issues: HandshakeValidationIssue[] = [];
  const outbound = draft.outbound ?? [];
  const fieldNames = new Set(outbound.map((b) => b.serviceField));

  // 1. sqlQuery required
  if (!fieldNames.has('sqlQuery')) {
    issues.push({
      severity: 'error',
      path:     '$.outbound',
      code:     'missing_required_outbound',
      message:
        `BigQuery getAll requires an outbound binding for 'sqlQuery'. ` +
        `Add a binding with serviceField='sqlQuery' (typically a static SQL string).`,
    });
  } else {
    // sqlQuery present pero static value vacío → también error.
    const sqlBinding = outbound.find((b) => b.serviceField === 'sqlQuery');
    const src = sqlBinding?.source;
    if (src?.kind === 'static') {
      const v = src.value;
      if (typeof v === 'string' && v.trim() === '') {
        issues.push({
          severity: 'error',
          path:     '$.outbound.sqlQuery',
          code:     'invalid_binding_source',
          message:
            `sqlQuery binding is a static empty string. Provide a SQL ` +
            `statement (e.g. SELECT * FROM \`project.dataset.table\` LIMIT 100).`,
        });
      } else if (v == null) {
        issues.push({
          severity: 'error',
          path:     '$.outbound.sqlQuery',
          code:     'invalid_binding_source',
          message:
            `sqlQuery binding has a null/undefined static value. Provide a SQL statement.`,
        });
      }
    }
  }

  // 2. maximumBytesBilled missing — warning (cost guard).
  if (!fieldNames.has('maximumBytesBilled')) {
    const data = draft.serviceSchemaSnapshot?.serviceData as unknown as GoogleBigQuerySchemaData | undefined;
    const tableName = data?.table?.id ?? '<table>';
    issues.push({
      severity: 'warning',
      path:     '$.outbound',
      code:     'missing_required_outbound',
      message:
        `No 'maximumBytesBilled' cap set for queries on '${tableName}'. ` +
        `BigQuery bills per byte scanned — consider adding a static cap ` +
        `(e.g. 1_000_000_000 = 1GB) to prevent runaway costs.`,
    });
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const googleBigQueryUIAdapter: HandshakeUIAdapter = {
  service:     'googlebigquery',
  displayName: 'Google BigQuery',

  actionProfile(resource, operation) {
    if (resource !== 'record') return null;
    const tpl = BQ_RECORD_PROFILES[operation];
    if (!tpl) return null;
    return { service: 'googlebigquery', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    if (resource !== 'record') return [];
    return [...GOOGLE_BIGQUERY_OPERATIONS];
  },

  supportedResources() {
    return ['record'];
  },

  locators:         googleBigQueryLocators,
  FieldDescriptor:  GoogleBigQueryFieldDescriptor,
  NativeTypeConfig: GoogleBigQueryNativeTypeConfig,
  validateBody:     validateGoogleBigQueryBody,
};

registerUIAdapter(googleBigQueryUIAdapter);
