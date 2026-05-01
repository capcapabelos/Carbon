// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/sharepoint.tsx — Fase 15.5
//
// Noveno HandshakeUIAdapter — Microsoft SharePoint. 5 ops handshake-
// driven sobre 2 resources (item × 4, list × 1). Mismo paradigma que
// Excel/Salesforce/Dynamics adaptado a las quirks de SharePoint Lists:
// schema-on-write strict (tipos explícitos del API), 3-stage locator
// chain, choice columns con allowed values nativo.
//
// Sincronización con backend
// ──────────────────────────
// El matrix `SHAREPOINT_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/sharepoint.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 15.0-15.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2 niveles: `siteId` (root, search-able tenant
//      sites) + `listId` (parent: siteId). Columns implícitas via
//      schema discovery del backend adapter — no se modelan como
//      locator separado.
//   2. FieldDescriptor render con chips: `read-only` (calculated),
//      `lookup` (con target list hint), `choice` (con choices count),
//      `required`, `hidden`, type chip.
//   3. NativeTypeConfig: boolean dropdown, number input, date text ISO,
//      choice dropdown (cuando choices presente), read-only message
//      para calculated.
//   4. validateBody con 5 rules: identity para get/update, read-only
//      rejection (calculated), drift detection, choice value validation,
//      addItem non-empty bindings warning.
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
  SharePointColumnDescriptor,
  SharePointSchemaData,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (5 ops via generators × 2 resources)
// ──────────────────────────────────────────────────────────────────

type SharePointProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// SharePoint item responses include `id` (numeric, opaque to user) +
// `createdDateTime` + `lastModifiedDateTime` — siempre presentes en
// `/items/{id}?expand=fields`.
const SP_ITEM_RESPONSE_FIELDS = ['_itemId', 'createdDateTime', 'lastModifiedDateTime'];

// SharePoint list responses include id + name + displayName + template
// + hidden + timestamps + webUrl — system metadata fija.
const SP_LIST_RESPONSE_FIELDS = [
  'id', 'name', 'displayName', 'description', 'webUrl',
  'createdDateTime', 'lastModifiedDateTime', 'template', 'hidden',
];

function makeListItemProfilesUI(): Record<string, SharePointProfileTemplate> {
  return {
    create: {
      contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: SP_ITEM_RESPONSE_FIELDS,
    },
    update: {
      contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: SP_ITEM_RESPONSE_FIELDS,
    },
    get: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
      staticResponseFields: SP_ITEM_RESPONSE_FIELDS,
    },
    getMany: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: SP_ITEM_RESPONSE_FIELDS,
    },
  };
}

function makeListMetadataProfilesUI(): Record<string, SharePointProfileTemplate> {
  return {
    getMany: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
      staticResponseFields: SP_LIST_RESPONSE_FIELDS,
    },
  };
}

const SHAREPOINT_PROFILES_MATRIX: Record<string, Record<string, SharePointProfileTemplate>> = {
  item: makeListItemProfilesUI(),
  list: makeListMetadataProfilesUI(),
};

export const SHAREPOINT_RESOURCES: ReadonlyArray<string> = ['item', 'list'];

export const SHAREPOINT_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  item: ['create', 'update', 'get', 'getMany'],
  list: ['getMany'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — siteId (root) + listId (parent: siteId)
// ──────────────────────────────────────────────────────────────────

interface SharePointSiteRow {
  id:                   string;
  displayName?:         string;
  name?:                string;
  webUrl?:              string;
  description?:         string;
  lastModifiedDateTime?: string;
}

interface SharePointListRow {
  id:           string;
  displayName?: string;
  name?:        string;
  description?: string;
  template?:    string;
  hidden?:      boolean;
}

function parseSharePointEnvelope<T>(
  json:    unknown,
  listKey: 'sites' | 'lists',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from SharePoint ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `SharePoint ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const sharepointLocators: LocatorDescriptor[] = [
  {
    id: 'siteId',
    label: 'Site',
    placeholder: '— select SharePoint site —',
    hint: 'Tenant sites accessible to your account (sorted by recently modified). Composite ID format: hostname,collection-guid,site-guid.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/sharepoint/sites?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseSharePointEnvelope<SharePointSiteRow>(json, 'sites');
      return items.map((s) => {
        const display = s.displayName || s.name || s.id;
        return {
          value: s.id,
          label: s.lastModifiedDateTime
            ? `${display} · modified ${formatRelative(s.lastModifiedDateTime)}`
            : display,
        };
      });
    },
  },
  {
    id: 'listId',
    label: 'List',
    parentLocatorId: 'siteId',
    placeholder: '— select SharePoint list —',
    hint: 'User-visible lists in the selected site (system/hidden lists filtered by default).',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const siteId = parentValues.siteId;
      if (!siteId) return null;
      return (
        `/api/services/sharepoint/lists` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&siteId=${encodeURIComponent(siteId)}`
      );
    },
    parseResponse: (json) => {
      const items = parseSharePointEnvelope<SharePointListRow>(json, 'lists');
      return items.map((l) => {
        const display = l.displayName || l.name || l.id;
        const tplHint = l.template ? ` · ${l.template}` : '';
        return {
          value: l.id,
          label: `${display}${tplHint}`,
        };
      });
    },
  },
];

/**
 * Format relative time hint para site locator. Cap defensivo: timestamps
 * >365d cae a fecha absoluta. Paridad Excel pattern.
 */
function formatRelative(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) return d.toISOString().slice(0, 10);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 365) return `${days}d ago`;
  return d.toISOString().slice(0, 10);
}

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un SharePoint column
// ──────────────────────────────────────────────────────────────────

interface SharePointFieldShape {
  name?:           unknown;
  displayName?:    unknown;
  inferredType?:   unknown;
  nativeType?:     unknown;
  required?:       unknown;
  readOnly?:       unknown;
  hidden?:         unknown;
  choices?:        unknown;
  allowTextEntry?: unknown;
  lookupListId?:   unknown;
}

function isSharePointColumn(value: unknown): value is SharePointFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { inferredType?: unknown }).inferredType === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

export function SharePointFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isSharePointColumn(field)) return null;

  const name         = String(field.name);
  const displayName  = typeof field.displayName === 'string' && field.displayName ? field.displayName : name;
  const inferredType = String(field.inferredType ?? 'text');
  const nativeRaw    = String(field.nativeType ?? '');
  const required     = field.required === true;
  const readOnly     = field.readOnly === true;
  const hidden       = field.hidden === true;
  const choices      = Array.isArray(field.choices) ? field.choices.length : 0;
  const lookupTarget = typeof field.lookupListId === 'string' ? field.lookupListId : '';

  const isCalculated = inferredType === 'calculated';
  const isLookup     = inferredType === 'lookup';
  const isChoice     = inferredType === 'choice';

  const nativeChip = nativeRaw.startsWith('sharepoint:')
    ? nativeRaw.slice('sharepoint:'.length)
    : nativeRaw;

  const showInternal = displayName !== name;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{displayName}</span>
        {showInternal && (
          <span style={{ fontSize: 10, opacity: 0.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
            {name}
          </span>
        )}
        <span style={{ fontSize: 10, opacity: 0.7 }}>{nativeChip}</span>

        {required && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            required
          </span>
        )}
        {readOnly && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            read-only
          </span>
        )}
        {isCalculated && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            calculated
          </span>
        )}
        {isLookup && (
          <span style={{ ...CHIP_BASE, background: 'rgba(0, 100, 200, 0.10)', color: '#1a5599' }}>
            lookup
          </span>
        )}
        {isChoice && choices > 0 && (
          <span style={{ ...CHIP_BASE, background: 'rgba(40, 140, 80, 0.10)', color: '#1f6a3a' }}>
            {choices} choice{choices === 1 ? '' : 's'}
          </span>
        )}
        {hidden && (
          <span style={{ ...CHIP_BASE, background: 'rgba(100, 100, 100, 0.10)', color: '#666' }}>
            hidden
          </span>
        )}
      </div>

      {isLookup && lookupTarget && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          → references list <code>{lookupTarget}</code>
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — boolean / number / date / choice
// ──────────────────────────────────────────────────────────────────

const SP_READ_ONLY_NATIVE_TYPES = new Set(['sharepoint:calculated']);
const SP_NUMBER_NATIVE_TYPES = new Set(['sharepoint:number', 'sharepoint:currency']);
const SP_DATE_NATIVE_TYPES = new Set(['sharepoint:date', 'sharepoint:dateTime']);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function SharePointNativeTypeConfig({
  nativeType, serviceField, value, onChange,
}: NativeTypeConfigProps) {
  // Read-only types — display disabled hint, no editor
  if (SP_READ_ONLY_NATIVE_TYPES.has(nativeType)) {
    return (
      <div style={{ fontSize: 10, opacity: 0.6, fontStyle: 'italic' }}>
        Calculated fields are read-only — SharePoint computes them server-side.
      </div>
    );
  }

  // Choice — dropdown if choices known
  if (nativeType === 'sharepoint:choice') {
    const choices = isSharePointColumn(serviceField) && Array.isArray(serviceField.choices)
      ? serviceField.choices.filter((c): c is string => typeof c === 'string')
      : [];

    if (choices.length > 0) {
      return (
        <select
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)}
          style={INPUT_STYLE}
        >
          <option value="">— pick choice —</option>
          {choices.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      );
    }
    // Fallback to plain text when choices not in snapshot
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="enter choice value"
        style={INPUT_STYLE}
      />
    );
  }

  // Boolean — dropdown true/false
  if (nativeType === 'sharepoint:boolean') {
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
        <option value="true">YES</option>
        <option value="false">NO</option>
      </select>
    );
  }

  // Number / currency — number input
  if (SP_NUMBER_NATIVE_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'sharepoint:currency' ? '0.00 (locale-formatted)' : '0';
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

  // Date / dateTime — text input with ISO hint
  if (SP_DATE_NATIVE_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'sharepoint:dateTime'
      ? '2026-04-15T10:30:00Z (ISO 8601)'
      : '2026-04-15 (ISO 8601 date)';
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

  // Hyperlink — URL input
  if (nativeType === 'sharepoint:hyperlink') {
    return (
      <input
        type="url"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder="https://example.com/..."
        style={INPUT_STYLE}
      />
    );
  }

  // Default (text/lookup/personOrGroup) — fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 15.5 (5 rules)
// ──────────────────────────────────────────────────────────────────

const SHAREPOINT_HANDSHAKE_OPS_BY_RESOURCE: Record<string, ReadonlySet<string>> = {
  item: new Set(['create', 'update', 'get', 'getMany']),
  list: new Set(['getMany']),
};

/**
 * Fase 15.5 — system fields request-side. Estos NO son columns de la
 * SharePoint List; deben EXEMPT del drift warning Rule 4.
 *
 *   · Handshake adapter system fields (mirror del backend Fase 15.3)
 *   · Paging/identity helpers (singlePage, nextLink, etc.)
 *   · `fields` el wrapper del create body (envelope SharePoint)
 *   · `useExactFieldNames` el flag de dispatch handshake
 */
const SHAREPOINT_REQUEST_PARAMS = new Set([
  'siteId', 'listId', 'itemId', 'cursor',
  'limit', 'returnAll',
  'singlePage', 'nextLink',
  'fields', 'useExactFieldNames',
]);

export function validateSharepointBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  const opsForResource = SHAREPOINT_HANDSHAKE_OPS_BY_RESOURCE[draft.resource];
  if (!opsForResource || !opsForResource.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as SharePointSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, SharePointColumnDescriptor>(
    columns.map((c) => [c.name, c]),
  );
  const outbound = draft.outbound ?? [];
  const listLabel = data?.list?.displayName ?? data?.list?.name ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: get/update require externalId identity
  // ──────────────────────────────────────────────────────────────
  if (
    (draft.operation === 'get' || draft.operation === 'update')
    && draft.identity.kind !== 'externalId'
  ) {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `item:${draft.operation} requires externalId identity (the SharePoint itemId). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: Read-only fields rejection (calculated columns)
  // SharePoint calculated columns are computed server-side — outbound
  // bindings to them will be rejected with HTTP 400.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (SHAREPOINT_REQUEST_PARAMS.has(b.serviceField)) continue;
    const col = columnByName.get(b.serviceField);
    if (!col) continue;  // covered by Rule 3 (drift)

    if (col.inferredType === 'calculated' || col.readOnly) {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Column '${b.serviceField}' is read-only` +
          (col.inferredType === 'calculated' ? ' (calculated — SharePoint computes server-side)' : '') +
          `. Outbound writes will be rejected by the API.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Drift detection — outbound binding to unknown column
  // ──────────────────────────────────────────────────────────────
  if (columns.length > 0) {
    for (const b of outbound) {
      if (SHAREPOINT_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of list '${listLabel}'. Schema may have drifted ` +
            `(column added/renamed in SharePoint) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Choice value validation (warning if static value not in
  // allowed choices). Solo aplica cuando la column tiene `choices`
  // populated en el snapshot Y el binding es source.kind='static'.
  //
  // Skip cuando `col.allowTextEntry === true` — SharePoint acepta
  // valores fuera del set predefinido en choice columns con free-text
  // habilitado (Status/Priority lists son el caso más común).
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (SHAREPOINT_REQUEST_PARAMS.has(b.serviceField)) continue;
    const col = columnByName.get(b.serviceField);
    if (!col || col.inferredType !== 'choice') continue;
    if (!col.choices || col.choices.length === 0) continue;
    if (col.allowTextEntry === true) continue;
    if (b.source.kind !== 'static') continue;
    if (typeof b.source.value !== 'string') continue;

    if (!col.choices.includes(b.source.value)) {
      const preview = col.choices.slice(0, 5).join(', ');
      const more = col.choices.length > 5 ? ', …' : '';
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Choice column '${b.serviceField}': value '${b.source.value}' is not in allowed ` +
          `choices [${preview}${more}]. SharePoint will reject — use allowTextEntry=true ` +
          `column setting if free-text is intended.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: create without column bindings → empty item warning
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'create' && draft.resource === 'item' && columns.length > 0) {
    const dataBindings = outbound.filter((b) => !SHAREPOINT_REQUEST_PARAMS.has(b.serviceField));
    if (dataBindings.length === 0) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `item:create without any column bindings will create a SharePoint item with only ` +
          `system metadata. Bind at least one column.`,
      });
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const sharepointUIAdapter: HandshakeUIAdapter = {
  service:     'sharepoint',
  displayName: 'Microsoft SharePoint',

  actionProfile(resource, operation) {
    const tpl = SHAREPOINT_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'sharepoint', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(SHAREPOINT_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...SHAREPOINT_RESOURCES];
  },

  locators:         sharepointLocators,
  FieldDescriptor:  SharePointFieldDescriptor,
  NativeTypeConfig: SharePointNativeTypeConfig,
  validateBody:     validateSharepointBody,
};

registerUIAdapter(sharepointUIAdapter);
