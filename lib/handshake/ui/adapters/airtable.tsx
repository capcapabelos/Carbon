// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/airtable.tsx — Fase 5.10
//
// Primera implementación concreta del HandshakeUIAdapter contract.
// Demuestra el plug-in pattern end-to-end: action profile matrix,
// locators declarativos, y dos slots React (FieldDescriptor +
// NativeTypeConfig). El core del wizard no contiene una sola línea
// con `if (service === 'airtable')` después de esta fase.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `AIRTABLE_RECORD_PROFILES` debe permanecer en sync con
// `lib/handshake/adapters/airtable.ts:ACTION_PROFILES`. Si divergen,
// `validateHandshakeRuntime` detectará drift y bloqueará la ejecución.
// La diferencia: el UI matrix añade `staticResponseFields` (necesario
// para que el InboundEditor sepa qué fields siempre vienen del response,
// independiente del schema de la tabla del usuario).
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

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='record')
// ──────────────────────────────────────────────────────────────────
//
// 7 operations, alineadas con backend. Static response fields son los
// que Airtable siempre incluye: 'id' (recordId) + 'createdTime'.
// Delete no expone inbound, por eso staticResponseFields=[].

const STATIC_RESPONSE_FIELDS_RECORD = ['id', 'createdTime'];

type RecordProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

const AIRTABLE_RECORD_PROFILES: Record<string, RecordProfileTemplate> = {
  create: {
    contract: 'reciprocal',
    needsIdentity: false, identityKind: 'none',
    hasOutbound: true, hasInbound: true, batchInbound: false,
    staticResponseFields: STATIC_RESPONSE_FIELDS_RECORD,
  },
  update: {
    contract: 'reciprocal',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: true, hasInbound: true, batchInbound: false,
    staticResponseFields: STATIC_RESPONSE_FIELDS_RECORD,
  },
  upsert: {
    contract: 'reciprocal',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: true, hasInbound: true, batchInbound: false,
    staticResponseFields: STATIC_RESPONSE_FIELDS_RECORD,
  },
  delete: {
    contract: 'outbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: false, hasInbound: false, batchInbound: false,
    staticResponseFields: [],
  },
  get: {
    contract: 'inbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: false, hasInbound: true, batchInbound: false,
    staticResponseFields: STATIC_RESPONSE_FIELDS_RECORD,
  },
  getMany: {
    contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
    staticResponseFields: STATIC_RESPONSE_FIELDS_RECORD,
  },
  search: {
    contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
    staticResponseFields: STATIC_RESPONSE_FIELDS_RECORD,
  },
};

export const AIRTABLE_RECORD_OPERATIONS: ReadonlyArray<string> = [
  'create', 'update', 'upsert', 'delete', 'get', 'getMany', 'search',
];

// ──────────────────────────────────────────────────────────────────
// Locators — base → table (Phase B del wizard)
// ──────────────────────────────────────────────────────────────────

interface AirtableBaseRow  { id: string; name: string }
interface AirtableTableRow { id: string; name: string }

/**
 * Lee la envelope `{ success, [key]: T[], error? }` que devuelven las
 * routes legacy `/api/services/airtable/{bases,tables}` y extrae el
 * array. Lanza Error human-readable si el shape no se cumple.
 */
function parseAirtableEnvelope<T>(json: unknown, listKey: 'bases' | 'tables'): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Airtable ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Airtable ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const airtableLocators: LocatorDescriptor[] = [
  {
    id: 'baseId',
    label: 'Base',
    placeholder: '— select Airtable base —',
    hint: 'Workspace that contains the table.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/airtable/bases?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const bases = parseAirtableEnvelope<AirtableBaseRow>(json, 'bases');
      return bases.map((b) => ({ value: b.id, label: b.name || b.id }));
    },
  },
  {
    id: 'tableId',
    label: 'Table',
    parentLocatorId: 'baseId',
    placeholder: '— select table —',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const baseId = parentValues.baseId;
      if (!baseId) return null;
      return (
        `/api/services/airtable/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&baseId=${encodeURIComponent(baseId)}`
      );
    },
    parseResponse: (json) => {
      const tables = parseAirtableEnvelope<AirtableTableRow>(json, 'tables');
      return tables.map((t) => ({ value: t.id, label: t.name || t.id }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un Airtable field
// ──────────────────────────────────────────────────────────────────
//
// Recibe un row de `serviceSchemaSnapshot.serviceData.fields[]` (shape
// definido por el backend adapter al hacer discoverSchema). Render:
//   · Nombre + raw type
//   · Badge "read-only" para formula/rollup/lookup/etc.
//   · Para singleSelect: chips con las choices (max 8 visibles, +N more).

const READ_ONLY_AIRTABLE_TYPES = new Set<string>([
  'formula', 'rollup', 'count', 'multipleLookupValues',
  'autoNumber', 'createdTime', 'lastModifiedTime',
  'createdBy', 'lastModifiedBy', 'button',
]);

interface AirtableFieldShape {
  id?: string;
  name: string;
  type: string;
  nativeType?: string;
  options?: {
    choices?: { id: string; name: string; color?: string }[];
  };
}

function isAirtableField(value: unknown): value is AirtableFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    'name' in value && typeof (value as { name: unknown }).name === 'string' &&
    'type' in value && typeof (value as { type: unknown }).type === 'string'
  );
}

export function AirtableFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isAirtableField(field)) return null;
  const isReadOnly = READ_ONLY_AIRTABLE_TYPES.has(field.type);
  const choices = field.type === 'singleSelect' ? field.options?.choices : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{field.name}</span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{field.type}</span>
        {isReadOnly && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0,0,0,0.06)',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            read-only
          </span>
        )}
      </div>
      {choices && choices.length > 0 && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', fontSize: 10 }}>
          {choices.slice(0, 8).map((c) => (
            <span key={c.id} style={{
              padding: '1px 5px',
              borderRadius: 3,
              background: 'rgba(0,0,0,0.04)',
              border: '1px solid rgba(0,0,0,0.08)',
            }}>{c.name}</span>
          ))}
          {choices.length > 8 && (
            <span style={{ opacity: 0.6 }}>+{choices.length - 8} more</span>
          )}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig slot — editor de static value para singleSelect
// ──────────────────────────────────────────────────────────────────
//
// Cuando un outbound binding apunta a un Airtable field de tipo
// `singleSelect` con BindingSource kind='static', el OutboundEditor
// puede delegar el input a este componente — que muestra un dropdown
// con las choices reales del field, evitando que el usuario teclee
// un value inválido.

export function AirtableNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  if (nativeType !== 'airtable:singleSelect') return null;
  if (!isAirtableField(serviceField)) return null;
  const choices = serviceField.options?.choices ?? [];
  const current = typeof value === 'string' ? value : '';

  return (
    <select
      value={current}
      onChange={(e) => onChange(e.target.value || null)}
      style={{
        fontSize: 12,
        padding: '4px 6px',
        borderRadius: 3,
        border: '1px solid rgba(0,0,0,0.12)',
        width: '100%',
      }}
    >
      <option value="">— pick choice —</option>
      {choices.map((c) => (
        <option key={c.id} value={c.name}>{c.name}</option>
      ))}
    </select>
  );
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const airtableUIAdapter: HandshakeUIAdapter = {
  service:     'airtable',
  displayName: 'Airtable',

  actionProfile(resource, operation) {
    if (resource !== 'record') return null;
    const tpl = AIRTABLE_RECORD_PROFILES[operation];
    if (!tpl) return null;
    return { service: 'airtable', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    if (resource !== 'record') return [];
    return [...AIRTABLE_RECORD_OPERATIONS];
  },

  supportedResources() {
    return ['record'];
  },

  locators:         airtableLocators,
  FieldDescriptor:  AirtableFieldDescriptor,
  NativeTypeConfig: AirtableNativeTypeConfig,
};

registerUIAdapter(airtableUIAdapter);
