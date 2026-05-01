// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/awsDynamoDb.tsx — Fase 7.3
//
// Segundo HandshakeUIAdapter del paradigma. Demuestra que el plug-in
// pattern es repetible: cero cambios en el core del wizard, solo este
// archivo + side-effect import en el barrel.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `DDB_ITEM_PROFILES` debe permanecer en sync con
// `lib/handshake/adapters/awsDynamoDb.ts:ACTION_PROFILES`. El
// `validateHandshakeRuntime` detecta drift entre los dos al ejecutar.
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
  AwsDynamoDbSchemaData,
  HandshakeDraft,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='item')
// ──────────────────────────────────────────────────────────────────
//
// 4 ops paralelas al backend. `staticResponseFields=[]` porque
// DynamoDB no añade metadata implícita a las responses (a diferencia
// de Airtable's id/createdTime). El user mappea attributes explícitos
// vía inbound bindings desde el snapshot descubierto.

type ItemProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

const DDB_ITEM_PROFILES: Record<string, ItemProfileTemplate> = {
  upsert: {
    contract: 'reciprocal',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: true, hasInbound: true, batchInbound: false,
    staticResponseFields: [],
  },
  get: {
    contract: 'inbound',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: false, hasInbound: true, batchInbound: false,
    staticResponseFields: [],
  },
  getAll: {
    contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: false, hasInbound: true, batchInbound: true,
    staticResponseFields: [],
  },
  delete: {
    contract: 'outbound',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: false, hasInbound: false, batchInbound: false,
    staticResponseFields: [],
  },
};

export const AWS_DYNAMODB_OPERATIONS: ReadonlyArray<string> = [
  'upsert', 'get', 'getAll', 'delete',
];

// ──────────────────────────────────────────────────────────────────
// Locators — region → tableName
// ──────────────────────────────────────────────────────────────────
//
// Region es root (no depende de nada), tableName depende del region.
// Las dos rutas: `/api/services/awsDynamoDb/{regions,tables}`.
//
// El user del UI ve dos dropdowns dependientes:
//   1. Region: lista hardcoded (21 standard AWS regions).
//   2. Table: lista de tablas reales del region elegido.

interface AwsRegionRow { id: string; label: string }
interface AwsDynamoDbTableRow { name: string; arn?: string }

function parseAwsEnvelope<T>(json: unknown, listKey: 'regions' | 'tables'): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from AWS DynamoDB ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `AWS DynamoDB ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const awsDynamoDbLocators: LocatorDescriptor[] = [
  {
    id: 'region',
    label: 'Region',
    placeholder: '— select AWS region —',
    hint: 'Where the DynamoDB table is hosted.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/awsDynamoDb/regions?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const regions = parseAwsEnvelope<AwsRegionRow>(json, 'regions');
      return regions.map((r) => ({ value: r.id, label: r.label || r.id }));
    },
  },
  {
    id: 'tableName',
    label: 'Table',
    parentLocatorId: 'region',
    placeholder: '— select table —',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const region = parentValues.region;
      if (!region) return null;
      return (
        `/api/services/awsDynamoDb/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&region=${encodeURIComponent(region)}`
      );
    },
    parseResponse: (json) => {
      const tables = parseAwsEnvelope<AwsDynamoDbTableRow>(json, 'tables');
      return tables.map((t) => ({ value: t.name, label: t.name }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render de un attribute del schema
// ──────────────────────────────────────────────────────────────────
//
// Recibe un row de `serviceData.fields[]` (shape `AwsDynamoDbFieldDescriptor`).
// Render: name + raw type chip + isKey badge + occurrences hint.
// Las keys (HASH/RANGE) llevan badge prominente — guía al ingeniero
// hacia las identity bindings.

interface AwsDynamoDbFieldShape {
  name?:        unknown;
  type?:        unknown;
  nativeType?:  unknown;
  isKey?:       unknown;
  occurrences?: unknown;
}

function isAwsDynamoDbField(value: unknown): value is Required<AwsDynamoDbFieldShape> {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

export function AwsDynamoDbFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isAwsDynamoDbField(field)) return null;
  const isKey = Boolean(field.isKey);
  const occ   = typeof field.occurrences === 'number' ? field.occurrences : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{String(field.name)}</span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{String(field.type)}</span>
        {isKey && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(74, 144, 226, 0.18)',
            color: '#1f5390',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            key
          </span>
        )}
        {!isKey && occ !== null && occ > 0 && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0, 0, 0, 0.05)',
            color: 'rgba(0, 0, 0, 0.55)',
          }}>
            {occ}× sampled
          </span>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig slot — JSON input para map / list
// ──────────────────────────────────────────────────────────────────
//
// Cuando un outbound binding tiene `nativeType=awsdynamodb:map` o
// `awsdynamodb:list` con BindingSource kind='static', el OutboundEditor
// puede delegar el input a este componente. JSON textarea con parse
// inline — fail-loud si el JSON es inválido al guardar.

const STRUCTURED_NATIVE_TYPES = new Set<string>([
  'awsdynamodb:map',
  'awsdynamodb:list',
  'awsdynamodb:stringSet',
  'awsdynamodb:numberSet',
  'awsdynamodb:binarySet',
]);

export function AwsDynamoDbNativeTypeConfig({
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
    nativeType === 'awsdynamodb:map'       ? '{ "tier": "gold" }' :
    nativeType === 'awsdynamodb:list'      ? '["a", "b", "c"]' :
    nativeType === 'awsdynamodb:stringSet' ? '["vip", "beta"]' :
    nativeType === 'awsdynamodb:numberSet' ? '[1, 2, 3]' :
                                              '[...]';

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
          // Conservar el text raw para que el user vea su input —
          // el sign-time validate rechazará si no parsea entonces.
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
// validateBody — Fase 8.5: arity check para fieldMatch identity
// ──────────────────────────────────────────────────────────────────
//
// DynamoDB exige que el number de mergeKeys del fieldMatch identity
// matchee el keySchema arity de la tabla:
//   · HASH-only table  → 1 mergeKey (la PK)
//   · HASH+RANGE table → 2 mergeKeys (PK + SK)
//
// Sin este validator, el wizard permitía pickear 1 mergeKey para una
// tabla composite (HASH+RANGE) y firmar exitosamente; el upsert
// fallaba en runtime con ValidationException de DynamoDB. Issue 5
// del audit Fase 7.5.

export function validateAwsDynamoDbBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  // Skip when identity ≠ fieldMatch — otros kinds (none, externalId,
  // insertOnly) no usan keySchema arity.
  if (draft.identity.kind !== 'fieldMatch') return [];

  const data = draft.serviceSchemaSnapshot.serviceData as unknown as AwsDynamoDbSchemaData | undefined;
  // Snapshot vacío / placeholder (pre-discovery o re-discover en flight)
  // → no podemos validar arity. Skip silently — el sign endpoint
  // re-validará server-side.
  if (!data?.keySchema?.hashKey) return [];

  const expectedArity = data.keySchema.rangeKey ? 2 : 1;
  const actualArity   = draft.identity.mergeKeys.length;

  if (actualArity === expectedArity) return [];

  const tableName = data.table?.name ?? '<table>';
  const expectedShape = data.keySchema.rangeKey
    ? `HASH+RANGE (${data.keySchema.hashKey} + ${data.keySchema.rangeKey})`
    : `HASH (${data.keySchema.hashKey})`;

  return [{
    severity: 'error',
    path:     '$.identity.mergeKeys',
    code:     'invalid_identity',
    message:
      `DynamoDB table '${tableName}' has key schema ${expectedShape} ` +
      `(${expectedArity} key${expectedArity === 1 ? '' : 's'}); ` +
      `identity declares ${actualArity} merge key${actualArity === 1 ? '' : 's'}. ` +
      `${actualArity < expectedArity ? 'Add' : 'Remove'} ${Math.abs(expectedArity - actualArity)} to match.`,
  }];
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const awsDynamoDbUIAdapter: HandshakeUIAdapter = {
  service:     'awsdynamodb',
  displayName: 'AWS DynamoDB',

  actionProfile(resource, operation) {
    if (resource !== 'item') return null;
    const tpl = DDB_ITEM_PROFILES[operation];
    if (!tpl) return null;
    return { service: 'awsdynamodb', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    if (resource !== 'item') return [];
    return [...AWS_DYNAMODB_OPERATIONS];
  },

  supportedResources() {
    return ['item'];
  },

  locators:         awsDynamoDbLocators,
  FieldDescriptor:  AwsDynamoDbFieldDescriptor,
  NativeTypeConfig: AwsDynamoDbNativeTypeConfig,
  validateBody:     validateAwsDynamoDbBody,
};

registerUIAdapter(awsDynamoDbUIAdapter);
