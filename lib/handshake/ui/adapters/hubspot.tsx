// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/hubspot.tsx — Fase 11.5
//
// Quinto HandshakeUIAdapter — el más rico hasta ahora dado que HubSpot
// expone 23 ops sobre 6 resources con identity/required-field/pipeline
// constraints distintas por resource.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `HUBSPOT_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/hubspot.ts:ACTION_PROFILES`. Tests validan
// la parity automáticamente.
//
// Decisiones Fase 11.0-11.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2: `objectType` (root, 6 hardcoded options) +
//      `formId` (parent: objectType, only fetches when objectType=form).
//   2. FieldDescriptor render rico: groupName + enum chips + calculated/
//      hubspotDefined badges + description.
//   3. NativeTypeConfig: enum dropdown para `:enumeration`/`:multipleEnums`
//      desde snapshot.properties[].options. JSON textarea para :json/:objectCoordinates.
//   4. validateBody: 9 rules cubriendo required-field per resource +
//      identity + engagement v3 nudge + pipeline-stage matrix + drift +
//      calculated outbound rejection + form formId presence + enum value
//      validation + engagementType for v3 paths.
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
  HubSpotPipelineDescriptor,
  HubSpotPropertyDescriptor,
  HubSpotPropertyOptionDescriptor,
  HubSpotSchemaData,
  HandshakeDraft,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (23 ops)
// ──────────────────────────────────────────────────────────────────
//
// Generador para CRM core (5 ops × resource), explícito para
// engagement + form. Total: 5+5+5+4+3+1 = 23 entries.

type SheetProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

function makeCrmProfilesUI(includeSearch: boolean): Record<string, SheetProfileTemplate> {
  const profiles: Record<string, SheetProfileTemplate> = {
    create: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: ['id', 'createdAt', 'updatedAt', 'archived'],
    },
    update: {
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: ['id', 'createdAt', 'updatedAt', 'archived'],
    },
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: ['id', 'createdAt', 'updatedAt', 'archived'],
    },
    getAll: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: ['id', 'createdAt', 'updatedAt', 'archived'],
    },
  };
  if (includeSearch) {
    profiles.search = {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: ['id', 'createdAt', 'updatedAt', 'archived'],
    };
  }
  return profiles;
}

const HUBSPOT_PROFILES_MATRIX: Record<string, Record<string, SheetProfileTemplate>> = {
  contact: makeCrmProfilesUI(true),
  company: makeCrmProfilesUI(true),
  deal:    makeCrmProfilesUI(true),
  ticket:  makeCrmProfilesUI(false),  // no search
  engagement: {
    create: {
      contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: [],
    },
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,  // hasOutbound:true para engagementType
      staticResponseFields: [],
    },
    getAll: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: [],
    },
  },
  form: {
    getSubmissions: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: [],
    },
  },
};

export const HUBSPOT_RESOURCES: ReadonlyArray<string> = [
  'contact', 'company', 'deal', 'ticket', 'engagement', 'form',
];

export const HUBSPOT_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  contact:    ['create', 'update', 'get', 'getAll', 'search'],
  company:    ['create', 'update', 'get', 'getAll', 'search'],
  deal:       ['create', 'update', 'get', 'getAll', 'search'],
  ticket:     ['create', 'update', 'get', 'getAll'],
  engagement: ['create', 'get', 'getAll'],
  form:       ['getSubmissions'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — objectType (root) + formId (conditional)
// ──────────────────────────────────────────────────────────────────

interface HubspotObjectTypeRow {
  id:     string;
  plural: string;
  label:  string;
}
interface HubspotFormRow {
  id:        string;
  name:      string;
  formType?: string;
}

function parseHubspotEnvelope<T>(
  json: unknown, listKey: 'objectTypes' | 'forms' | 'pipelines',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from HubSpot ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `HubSpot ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const hubspotLocators: LocatorDescriptor[] = [
  {
    id: 'objectType',
    label: 'Object type',
    placeholder: '— select HubSpot resource —',
    hint: 'CRM record type to discover schema for.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/hubspot/objectTypes?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseHubspotEnvelope<HubspotObjectTypeRow>(json, 'objectTypes');
      return items.map((o) => ({
        value: o.id,
        label: o.label,
      }));
    },
  },
  {
    id: 'formId',
    label: 'Form',
    parentLocatorId: 'objectType',
    placeholder: '— select form —',
    hint: 'Only required when objectType=form (form:getSubmissions).',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      // Solo fetcheamos cuando objectType=form. Para otros resources,
      // este locator queda inactivo (URL=null).
      if (parentValues.objectType !== 'form') return null;
      return (
        `/api/services/hubspot/forms` +
        `?credentialId=${encodeURIComponent(credentialId)}`
      );
    },
    parseResponse: (json) => {
      const items = parseHubspotEnvelope<HubspotFormRow>(json, 'forms');
      return items.map((f) => ({
        value: f.id,
        label: f.formType
          ? `${f.name} · ${f.formType.toLowerCase().replace(/_/g, ' ')}`
          : f.name,
      }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un property
// ──────────────────────────────────────────────────────────────────

interface HubspotFieldShape {
  name?:           unknown;
  label?:          unknown;
  type?:           unknown;
  fieldType?:      unknown;
  nativeType?:     unknown;
  groupName?:      unknown;
  description?:    unknown;
  options?:        unknown;
  calculated?:     unknown;
  hubspotDefined?: unknown;
}

function isHubspotProperty(value: unknown): value is HubspotFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}

export function HubspotFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isHubspotProperty(field)) return null;

  const name           = String(field.name);
  const label          = String(field.label ?? name);
  const nativeRaw      = String(field.nativeType ?? '');
  const groupName      = typeof field.groupName === 'string' ? field.groupName : '';
  const description    = typeof field.description === 'string' ? field.description : '';
  const isCalculated   = Boolean(field.calculated);
  const isHubspotSys   = Boolean(field.hubspotDefined);
  const optionsRaw     = Array.isArray(field.options) ? field.options : [];
  const nativeChip     = nativeRaw.startsWith('hubspot:')
    ? nativeRaw.slice('hubspot:'.length)
    : nativeRaw;

  const showOptions = optionsRaw.length > 0;
  const visibleOptions = optionsRaw.slice(0, 5);
  const restCount = optionsRaw.length - visibleOptions.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{label}</span>
        <span style={{ fontSize: 10, opacity: 0.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          {name}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{nativeChip}</span>

        {groupName && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0, 0, 0, 0.05)',
            color: 'rgba(0, 0, 0, 0.55)',
          }}>
            {groupName}
          </span>
        )}
        {isCalculated && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(220, 150, 0, 0.12)',
            color: '#a07020',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            computed
          </span>
        )}
        {isHubspotSys && !isCalculated && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(74, 144, 226, 0.18)',
            color: '#1f5390',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            system
          </span>
        )}
      </div>
      {description && (
        <div style={{ fontSize: 10, opacity: 0.7, fontStyle: 'italic' }}>
          {description}
        </div>
      )}
      {showOptions && (
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', fontSize: 10 }}>
          {visibleOptions.map((o: any) => (
            <span key={String(o?.value ?? Math.random())} style={{
              padding: '1px 5px',
              borderRadius: 3,
              background: 'rgba(0,0,0,0.04)',
              border: '1px solid rgba(0,0,0,0.08)',
            }}>
              {String(o?.label ?? o?.value ?? '')}
            </span>
          ))}
          {restCount > 0 && (
            <span style={{
              padding: '1px 5px',
              borderRadius: 3,
              opacity: 0.6,
            }}>
              +{restCount} more
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — enum dropdown + json textarea
// ──────────────────────────────────────────────────────────────────

const ENUM_NATIVE_TYPES = new Set(['hubspot:enumeration', 'hubspot:multipleEnums']);
const STRUCTURED_NATIVE_TYPES = new Set(['hubspot:json', 'hubspot:objectCoordinates']);

interface HubspotServiceFieldShape {
  options?: HubSpotPropertyOptionDescriptor[];
}

export function HubspotNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Enum dropdown desde snapshot.properties[].options del field
  if (ENUM_NATIVE_TYPES.has(nativeType)) {
    const opts = (serviceField as HubspotServiceFieldShape | undefined)?.options ?? [];
    const isMulti = nativeType === 'hubspot:multipleEnums';

    if (opts.length === 0) {
      // Fallback: text input cuando snapshot no incluye options (edge case)
      return (
        <input
          type="text"
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder="enum value"
          style={{ fontSize: 11, padding: '4px 6px', borderRadius: 3,
                   border: '1px solid rgba(0,0,0,0.12)', width: '100%' }}
        />
      );
    }

    if (isMulti) {
      const selected = Array.isArray(value) ? value.map(String) : [];
      return (
        <select
          multiple
          value={selected}
          onChange={(e) => {
            const picks = Array.from(e.target.selectedOptions).map((o) => o.value);
            onChange(picks);
          }}
          style={{ fontSize: 11, padding: '4px 6px', borderRadius: 3,
                   border: '1px solid rgba(0,0,0,0.12)', width: '100%', minHeight: 60 }}
        >
          {opts.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
    }

    return (
      <select
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        style={{ fontSize: 11, padding: '4px 6px', borderRadius: 3,
                 border: '1px solid rgba(0,0,0,0.12)', width: '100%' }}
      >
        <option value="">— pick value —</option>
        {opts.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    );
  }

  // JSON textarea para structured types
  if (STRUCTURED_NATIVE_TYPES.has(nativeType)) {
    const initial = (() => {
      if (value === null || value === undefined) return '';
      if (typeof value === 'string') return value;
      try { return JSON.stringify(value, null, 2); }
      catch { return ''; }
    })();
    const placeholder = nativeType === 'hubspot:objectCoordinates'
      ? '{ "lat": 37.7, "lng": -122.4 }'
      : '{ "key": "value" }';
    return (
      <textarea
        value={initial}
        onChange={(e) => {
          const text = e.target.value;
          if (text.trim() === '') { onChange(null); return; }
          try { onChange(JSON.parse(text)); }
          catch { onChange(text); }
        }}
        placeholder={placeholder}
        rows={3}
        style={{ fontSize: 11, padding: '4px 6px', borderRadius: 3,
                 border: '1px solid rgba(0,0,0,0.12)', width: '100%',
                 fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
      />
    );
  }

  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 11.5 (9 rules)
// ──────────────────────────────────────────────────────────────────

const HUBSPOT_HANDSHAKE_OPS = new Set([
  'create', 'update', 'get', 'getAll', 'search', 'getSubmissions',
]);

const HUBSPOT_SYSTEM_FIELDS = new Set([
  'objectType', 'limit', 'query', 'filterGroups', 'formId', 'engagementType',
  'associations', 'archived', 'returnAll',
  // Required-field aliases (Fase 11.3 native catalog)
  'email', 'name', 'dealName', 'stage', 'ticketName', 'pipelineId', 'stageId',
  // Update field convention
  'updateFields', 'additionalFields',
]);

const RESOURCE_REQUIRED_CREATE_FIELDS: Record<string, string[]> = {
  contact: ['email'],
  company: ['name'],
  deal:    ['dealName', 'stage'],
  ticket:  ['ticketName', 'pipelineId', 'stageId'],
};

export function validateHubspotBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!HUBSPOT_HANDSHAKE_OPS.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as HubSpotSchemaData | undefined;
  const properties = data?.properties ?? [];
  const propertyByName = new Map<string, HubSpotPropertyDescriptor>(
    properties.map((p) => [p.name, p]),
  );
  const pipelines = data?.pipelines ?? [];
  const outbound = draft.outbound ?? [];
  const outboundFieldNames = new Set(outbound.map((b) => b.serviceField));
  const objectType = data?.objectType ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: Required field presence per resource (create ops)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create' && draft.resource !== 'engagement' && draft.resource !== 'form') {
    const required = RESOURCE_REQUIRED_CREATE_FIELDS[draft.resource] ?? [];
    for (const reqField of required) {
      if (!outboundFieldNames.has(reqField)) {
        issues.push({
          severity: 'error',
          path:     '$.outbound',
          code:     'missing_required_outbound',
          message:
            `${draft.resource}:create requires outbound binding for '${reqField}'. ` +
            `HubSpot rejects ${draft.resource} creation without this field.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: engagement:create requires engagementType
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'engagement' && draft.operation === 'create') {
    if (!outboundFieldNames.has('engagementType')) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `engagement:create requires outbound binding for 'engagementType' ` +
          `(NOTE/CALL/EMAIL/MEETING/TASK). The executor uses it to route to ` +
          `the correct CRM v3 endpoint.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: form:getSubmissions requires formId (binding or snapshot)
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'form' && draft.operation === 'getSubmissions') {
    const hasFormIdBinding = outboundFieldNames.has('formId');
    const hasFormIdInSnapshot = !!data?.form?.id;
    if (!hasFormIdBinding && !hasFormIdInSnapshot) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `form:getSubmissions requires either an outbound binding for 'formId' ` +
          `or a form selected via the locator chain. Pick a form to fetch ` +
          `submissions from.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: engagement:get / engagement:getAll without engagementType → warning
  //  (works via v1 fallback, but v1 is deprecated since 2022)
  // ──────────────────────────────────────────────────────────────
  if (draft.resource === 'engagement'
      && (draft.operation === 'get' || draft.operation === 'getAll')
      && !outboundFieldNames.has('engagementType')) {
    issues.push({
      severity: 'warning',
      path:     '$.outbound',
      code:     'missing_required_outbound',
      message:
        `engagement:${draft.operation} without 'engagementType' binding falls back to ` +
        `the legacy /engagements/v1/ API (deprecated since 2022). Bind ` +
        `'engagementType' (NOTE/CALL/EMAIL/MEETING/TASK) to use the v3 API.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: Drift detection (warning) — outbound binding references
  // property not in snapshot.properties (excluding system fields).
  // ──────────────────────────────────────────────────────────────
  if (properties.length > 0) {
    for (const b of outbound) {
      if (HUBSPOT_SYSTEM_FIELDS.has(b.serviceField)) continue;
      if (!propertyByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references property '${b.serviceField}' but it ` +
            `doesn't exist in snapshot of '${objectType}'. Schema may have ` +
            `drifted (custom property added/renamed) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Calculated/read-only property in outbound binding (error)
  // HubSpot rejects writes to calculated properties (hs_lifecyclestage_*_date,
  // hs_analytics_*, etc.) at API level.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (HUBSPOT_SYSTEM_FIELDS.has(b.serviceField)) continue;
    const prop = propertyByName.get(b.serviceField);
    if (prop?.calculated) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'invalid_binding_source',
        message:
          `Property '${b.serviceField}' is computed by HubSpot (calculated=true) ` +
          `and cannot be written. HubSpot will reject this binding at runtime. ` +
          `Remove the binding or replace with a writable property.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 7: Static enum value validation
  //  (outbound binding to enum property with static value not in options[])
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (HUBSPOT_SYSTEM_FIELDS.has(b.serviceField)) continue;
    const prop = propertyByName.get(b.serviceField);
    if (!prop || !prop.options || prop.options.length === 0) continue;
    if (b.source.kind !== 'static') continue;

    const allowedValues = new Set(prop.options.map((o) => o.value));
    const v = b.source.value;
    // Multi-select enums accept arrays
    if (Array.isArray(v)) {
      const invalidPicks = v.filter((x) => !allowedValues.has(String(x)));
      if (invalidPicks.length > 0) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${b.serviceField}`,
          code:     'type_mismatch',
          message:
            `Property '${b.serviceField}' is an enum with options ` +
            `[${[...allowedValues].slice(0, 5).join(', ')}${allowedValues.size > 5 ? ', …' : ''}]. ` +
            `Static value contains invalid pick(s): [${invalidPicks.map(String).join(', ')}].`,
        });
      }
      continue;
    }
    if (typeof v === 'string' && v.length > 0 && !allowedValues.has(v)) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Property '${b.serviceField}' is an enum with options ` +
          `[${[...allowedValues].slice(0, 5).join(', ')}${allowedValues.size > 5 ? ', …' : ''}]. ` +
          `Static value '${v}' is not in the allowed set.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 8: Pipeline-stage matrix validation (deal/ticket create)
  //  Si user bindea stageId/stage AND pipelineId con valores static,
  //  validar que el stage existe dentro del pipeline declarado.
  // ──────────────────────────────────────────────────────────────
  if ((draft.resource === 'deal' || draft.resource === 'ticket')
      && draft.operation === 'create'
      && pipelines.length > 0) {
    const stageFieldName = draft.resource === 'deal' ? 'stage' : 'stageId';
    const pipelineFieldName = draft.resource === 'deal' ? null : 'pipelineId';

    const stageBinding = outbound.find((b) => b.serviceField === stageFieldName);
    const pipelineBinding = pipelineFieldName
      ? outbound.find((b) => b.serviceField === pipelineFieldName)
      : null;

    const stageStatic = stageBinding?.source.kind === 'static'
      ? String(stageBinding.source.value ?? '')
      : null;
    const pipelineStatic = pipelineBinding?.source.kind === 'static'
      ? String(pipelineBinding.source.value ?? '')
      : null;

    // Caso a: ambos static — validar matriz
    if (stageStatic && pipelineStatic) {
      const pipeline = pipelines.find((p) => p.id === pipelineStatic);
      if (!pipeline) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${pipelineFieldName ?? 'pipelineId'}`,
          code:     'invalid_binding_source',
          message:
            `Pipeline '${pipelineStatic}' doesn't exist in '${objectType}'. ` +
            `Available: [${pipelines.map((p) => p.id).join(', ')}].`,
        });
      } else if (!pipeline.stages.some((s) => s.id === stageStatic)) {
        issues.push({
          severity: 'error',
          path:     `$.outbound.${stageFieldName}`,
          code:     'invalid_binding_source',
          message:
            `Stage '${stageStatic}' doesn't belong to pipeline '${pipelineStatic}'. ` +
            `Valid stages: [${pipeline.stages.map((s) => s.id).join(', ')}].`,
        });
      }
    }

    // Caso b: solo stage static (sin pipeline declarado) — validar contra TODOS los pipelines
    if (stageStatic && !pipelineStatic && draft.resource === 'deal') {
      // Para deal, la default pipeline aplica si no se declara; validamos
      // que el stage exista en al menos un pipeline.
      const stageExists = pipelines.some((p) => p.stages.some((s) => s.id === stageStatic));
      if (!stageExists) {
        const allStageIds = pipelines.flatMap((p) => p.stages.map((s) => s.id));
        issues.push({
          severity: 'error',
          path:     `$.outbound.${stageFieldName}`,
          code:     'invalid_binding_source',
          message:
            `Stage '${stageStatic}' doesn't exist in any deal pipeline. ` +
            `Valid stages: [${allStageIds.slice(0, 8).join(', ')}` +
            `${allStageIds.length > 8 ? ', …' : ''}].`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 9: Identity validation for update/get
  //  externalId.otProperty + serviceField presence check (the actual
  //  value resolution happens at runtime, but we can verify the binding
  //  is structurally complete).
  // ──────────────────────────────────────────────────────────────
  if ((draft.operation === 'update' || draft.operation === 'get')
      && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `${draft.resource}:${draft.operation} requires externalId identity ` +
        `(HubSpot record id). Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const hubspotUIAdapter: HandshakeUIAdapter = {
  service:     'hubspot',
  displayName: 'HubSpot',

  actionProfile(resource, operation) {
    const tpl = HUBSPOT_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'hubspot', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(HUBSPOT_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...HUBSPOT_RESOURCES];
  },

  locators:         hubspotLocators,
  FieldDescriptor:  HubspotFieldDescriptor,
  NativeTypeConfig: HubspotNativeTypeConfig,
  validateBody:     validateHubspotBody,
};

registerUIAdapter(hubspotUIAdapter);
