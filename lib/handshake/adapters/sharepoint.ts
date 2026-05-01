// lib/handshake/adapters/sharepoint.ts
// ═══════════════════════════════════════════════════════════════════
// SharePointHandshakeAdapter — Fase 15.3
// ═══════════════════════════════════════════════════════════════════
//
// Noveno servicio del paradigma handshake. Scope baseline:
// 5 ops handshake-driven sobre 2 resources (`item` × 4, `list` × 1).
// Microsoft SharePoint Online enterprise content management — segundo
// pilar Microsoft 365 (Excel = primero). Multi-tenant via Azure AD +
// Microsoft Graph.
//
// Decisiones críticas (Fase 15.0)
// ──────────────────────────────────
//   1. Scope = 4 item ops (create/update/get/getMany) + list:getMany
//      como inbound metadata. Files quedan governed (Fase 16+).
//   2. 3-level locator chain: site → list → (columns implicit).
//   3. Strict typing — Graph API expone tipos explícitos via sub-objects
//      (text/number/choice/lookup/...), NO inferencia tipo Excel.
//   4. Identity capture Path A — `item:create`/`update` responses tienen
//      `{id: '5'}` numérico que se preserva como externalId.
//   5. Drive/file ops out of scope (paralelo Excel — files = governed).
//   6. Auth dual: oauthApp client_credentials O accessToken paste — el
//      adapter es oblivious, lee `creds.accessToken` ya resuelto.
//
// Pagination cursor
// ──────────────────
// Composite `{n?: string, v: 'graph'}` JSON-encoded — mismo shape que
// Excel + Dynamics (todos Graph-based). El executor surface
// `meta.nextLink` desde `data['@odata.nextLink']` para que
// `extractContinuationToken` lo capture.
//
// Identity capture
// ──────────────────
//   · POST /sites/{s}/lists/{l}/items → `{id: '5', fields: {...}}`
//     `id` queda como externalId (Path A). El handshake reciprocal
//     materializa el binding inverso al OT row.
//   · PATCH /items/{id}/fields → `{id: '5', fields: {...}}` o 200 OK
//     con fields actualizados. Identity preservada del input (Path A
//     echo, no re-captura).
//   · GET /items/{id}?expand=fields → `{id: '5', fields: {Title: ...}}`.
//     parseResponse aplana `fields.<name>` como serviceField, mantiene
//     `id` accesible.
//   · GET /items?expand=fields&$top=N → `{value: [{id, fields}, ...]}`.
//     Items aplanados igual que single get; identity insertOnly batch.
//   · GET /sites/{s}/lists → list metadata array. parseResponse aplana
//     fields directos (id/displayName/template/etc.) — no hay sub-object
//     fields wrapper. Identity insertOnly batch.
//
// `useExactFieldNames` flag preservado para parity con Salesforce/
// Dynamics/Excel — señaliza al executor Fase 15.4 que el body trae
// internal names ya resueltos (no re-mangle). SharePoint internal names
// pueden tener `_x0020_` encoded para spaces (ej. 'My Field' → 'My_x0020_Field')
// — se preservan tal cual.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getListSchema,
  type SharePointColumnInfo,
  type SharePointListInfo,
  type SharePointNativeType,
} from '@/lib/services/sharepoint/schema';
import type {
  CanonicalDataType,
  Identity,
  ServiceSchemaSnapshot,
  SharePointColumnDescriptor,
  SharePointListDescriptor,
  SharePointNativeTypeDescriptor,
  SharePointSchemaData,
} from '../types';
import {
  SchemaDiscoveryError,
  UnknownNativeTypeError,
  UnsafeSerializationError,
  UnsupportedOperationError,
  type ActionProfile,
  type AdapterDiscoveryParams,
  type AssembleRequestInput,
  type HandshakeServiceAdapter,
  type NativeTypeMapping,
  type ParsedResponseItem,
} from './types';

const SP = 'sharepoint:';
const GRAPH_API_VERSION = 'v1.0';

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//   · Data-cell (systemField=false) — los 11 column types observables.
//     `:calculated` siempre read-only.

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (request params) ─────────────────────────
  { nativeType: `${SP}siteId`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SP}listId`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SP}itemId`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SP}cursor`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${SP}limit`,     canonical: 'Integer', writable: true, systemField: true },

  // ── Data-cell types (11) ─────────────────────────────────────
  { nativeType: `${SP}text`,          canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${SP}number`,        canonical: 'Double',    writable: true,  systemField: false },
  { nativeType: `${SP}boolean`,       canonical: 'Boolean',   writable: true,  systemField: false },
  { nativeType: `${SP}date`,          canonical: 'Date',      writable: true,  systemField: false },
  { nativeType: `${SP}dateTime`,      canonical: 'Timestamp', writable: true,  systemField: false },
  { nativeType: `${SP}choice`,        canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${SP}lookup`,        canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${SP}personOrGroup`, canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${SP}hyperlink`,     canonical: 'URL',       writable: true,  systemField: false },
  { nativeType: `${SP}currency`,      canonical: 'Decimal',   writable: true,  systemField: false },
  // calculated siempre read-only — SharePoint computes server-side.
  { nativeType: `${SP}calculated`,    canonical: 'String',    writable: false, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred SharePoint native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${SP}text`,
  Text:      `${SP}text`,
  Email:     `${SP}text`,
  URL:       `${SP}hyperlink`,
  Phone:     `${SP}text`,
  UUID:      `${SP}text`,
  Boolean:   `${SP}boolean`,
  Short:     `${SP}number`,
  Integer:   `${SP}number`,
  Long:      `${SP}number`,
  Float:     `${SP}number`,
  Double:    `${SP}number`,
  Decimal:   `${SP}currency`,    // user override a :number si non-monetary
  Date:      `${SP}date`,
  Timestamp: `${SP}dateTime`,
  Object:    `${SP}text`,        // SP cells son scalar — JSON.stringify upstream
  Array:     `${SP}text`,        // idem (CSV-style upstream)
  Enum:      `${SP}choice`,
  // Sin equivalente: Time, GeoPoint, Geohash, Geometry, Vector,
  //                  Binary, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (5 ops)
// ──────────────────────────────────────────────────────────────────

function makeListItemProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'item:create': {
      resource: 'item', operation: 'create', contract: 'reciprocal',
      needsIdentity: false, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    'item:update': {
      resource: 'item', operation: 'update', contract: 'reciprocal',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
    'item:get': {
      resource: 'item', operation: 'get', contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: false, hasInbound: true, batchInbound: false,
    },
    'item:getMany': {
      resource: 'item', operation: 'getMany', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    },
  };
}

function makeListMetadataProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'list:getMany': {
      resource: 'list', operation: 'getMany', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: false, hasInbound: true, batchInbound: true,
    },
  };
}

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  ...makeListItemProfiles(),
  ...makeListMetadataProfiles(),
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface SharePointDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — 'item' (default) o 'list'. */
  resource:              string;
  /** Composite site ID (required). */
  siteId:                string;
  /** List GUID — required cuando resource='item'. Ignored cuando resource='list'. */
  listId?:               string;
  /** Pasa-through al schema layer. Default false (filtra system columns). */
  includeSystemColumns?: boolean;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${SP}text`,
  `${SP}choice`,
  `${SP}calculated`,
  `${SP}hyperlink`,
  `${SP}lookup`,
  `${SP}personOrGroup`,
]);

function validateOutboundBindingForSharePoint(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('sharepoint', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'sharepoint', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

function columnInfoToDescriptor(c: SharePointColumnInfo): SharePointColumnDescriptor {
  const out: SharePointColumnDescriptor = {
    id:           c.id,
    name:         c.name,
    displayName:  c.displayName,
    required:     c.required,
    readOnly:     c.readOnly,
    hidden:       c.hidden,
    inferredType: c.inferredType as SharePointNativeTypeDescriptor,
    nativeType:   c.nativeType,
  };
  if (c.description) out.description = c.description;
  if (c.choiceOptions?.choices && c.choiceOptions.choices.length > 0) {
    out.choices = [...c.choiceOptions.choices];
  }
  if (c.choiceOptions?.allowTextEntry === true) {
    out.allowTextEntry = true;
  }
  if (c.lookupOptions?.listId) {
    out.lookupListId = c.lookupOptions.listId;
  }
  return out;
}

function listInfoToDescriptor(l: SharePointListInfo): SharePointListDescriptor {
  const out: SharePointListDescriptor = {
    id:          l.id,
    name:        l.name,
    displayName: l.displayName,
  };
  if (l.description) out.description = l.description;
  if (l.template) out.template = l.template;
  if (typeof l.hidden === 'boolean') out.hidden = l.hidden;
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {n?, v} para Graph paging
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** Graph `@odata.nextLink` (URL absoluto). */
  n?: string;
  /** API mode — 'graph' para Microsoft Graph. */
  v: 'graph';
  /** Service discriminator — Fase 25 fix lección 15.6 M.4 (cross-service cursor reuse defense). */
  s: 'sharepoint';
}

function encodeCursor(c: Omit<CursorShape, 'v' | 's'>): string {
  return JSON.stringify({ ...c, v: 'graph', s: 'sharepoint' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== 'graph') return null;
    if (parsed.s !== 'sharepoint') return null;  // reject cross-service cursor reuse
    return {
      v: 'graph',
      s: 'sharepoint',
      n: typeof parsed.n === 'string' ? parsed.n : undefined,
    };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const sharepointHandshakeAdapter: HandshakeServiceAdapter<SharePointSchemaData> = {
  service:     'sharepoint',
  displayName: 'Microsoft SharePoint',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<SharePointSchemaData>> {
    const p = params as SharePointDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('sharepoint', 'missing resource');
    }
    if (!p.siteId) {
      throw new SchemaDiscoveryError('sharepoint', 'missing siteId');
    }

    let serviceData: SharePointSchemaData;

    if (p.resource === 'item') {
      if (!p.listId) {
        throw new SchemaDiscoveryError('sharepoint', 'missing listId for resource=item');
      }
      let schema;
      try {
        schema = await getListSchema(credentials, p.siteId, p.listId, {
          ...(p.includeSystemColumns ? { includeSystemColumns: true } : {}),
        });
      } catch (err) {
        throw new SchemaDiscoveryError('sharepoint', (err as Error).message, err);
      }

      serviceData = {
        resource: p.resource,
        siteId:   p.siteId,
        listId:   p.listId,
        list:     listInfoToDescriptor(schema.list),
        columns:  schema.columns.map(columnInfoToDescriptor),
      };
    } else if (p.resource === 'list') {
      // resource=list: schema discovery doesn't need a list pivot. The
      // op (`list:getMany`) returns metadata for ALL lists in the site.
      // The schema "fields" are the well-known list metadata keys (id,
      // displayName, name, template, hidden, etc.) which the UI handshake
      // adapter exposes as inbound bindable fields (Fase 15.5).
      serviceData = {
        resource: p.resource,
        siteId:   p.siteId,
      };
    } else {
      throw new SchemaDiscoveryError('sharepoint', `unsupported resource '${p.resource}'`);
    }

    return {
      service:      'sharepoint',
      version:      GRAPH_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('sharepoint', resource, operation);
    }
    return { service: 'sharepoint', ...profile };
  },

  nativeTypeToCanonical(nativeType: string): CanonicalDataType | null {
    return NATIVE_BY_KEY.get(nativeType)?.canonical ?? null;
  },

  canonicalToNativeType(canonical: CanonicalDataType): string | null {
    return CANONICAL_TO_NATIVE[canonical] ?? null;
  },

  isWritable(nativeType: string): boolean {
    return NATIVE_BY_KEY.get(nativeType)?.writable ?? false;
  },

  nativeTypes(): NativeTypeMapping[] {
    return NATIVE_TYPE_CATALOG.map((m) => ({ ...m }));
  },

  // ── Execution-time ─────────────────────────────────────────────

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile, continuationToken,
    } = input;

    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForSharePoint(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as SharePointSchemaData | undefined;
    if (!data) {
      throw new Error('sharepoint assembleRequest: missing serviceSchemaSnapshot');
    }

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'item:create':  return assembleCreateItem(resolvedOutbound, data);
      case 'item:update':  return assembleUpdateItem(identity, resolvedOutbound, data);
      case 'item:get':     return assembleGetItem(identity, data);
      case 'item:getMany': return assembleGetManyItems(resolvedOutbound, data, continuationToken);
      case 'list:getMany': return assembleGetManyLists(resolvedOutbound, data, continuationToken);
      default:
        throw new UnsupportedOperationError('sharepoint', profile.resource, profile.operation);
    }
  },

  // ── parseResponse ──────────────────────────────────────────────

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    // Envelope detection — mismo guard que Excel/Dynamics/Salesforce.
    const isEnvelope =
      typeof rawResponse === 'object' && rawResponse !== null
      && 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    if (inner == null) return [];

    const key = `${profile.resource}:${profile.operation}`;
    switch (key) {
      case 'item:create':
      case 'item:update':
      case 'item:get':
        return [parseItemRecord(inner, /*captureIdentity=*/true)];

      case 'item:getMany': {
        const items = Array.isArray(inner)
          ? inner
          : Array.isArray((inner as { value?: unknown[] })?.value)
            ? (inner as { value: unknown[] }).value
            : [];
        return items.map((it) => parseItemRecord(it, /*captureIdentity=*/false));
      }

      case 'list:getMany': {
        const items = Array.isArray(inner)
          ? inner
          : Array.isArray((inner as { value?: unknown[] })?.value)
            ? (inner as { value: unknown[] }).value
            : [];
        return items.map(parseListRecord);
      }

      default:
        return [];
    }
  },

  extractContinuationToken(rawResponse: unknown, profile: ActionProfile): string | null {
    if (!profile.batchInbound) return null;
    if (rawResponse == null || typeof rawResponse !== 'object') return null;

    const isEnvelope = 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    const nextLink = inner?.['@odata.nextLink'];
    if (typeof nextLink === 'string' && nextLink.length > 0) {
      return encodeCursor({ n: nextLink });
    }
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Per-operation assemblers
// ──────────────────────────────────────────────────────────────────

const SYSTEM_KEYS_TO_STRIP_FROM_BODY: ReadonlySet<string> = new Set([
  'siteId', 'listId', 'itemId', 'cursor', 'limit', 'returnAll',
]);

function partitionBody(
  resolvedOutbound: Record<string, unknown>,
): { body: Record<string, unknown>; system: Record<string, unknown> } {
  const body: Record<string, unknown> = {};
  const system: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(resolvedOutbound)) {
    if (SYSTEM_KEYS_TO_STRIP_FROM_BODY.has(key)) {
      system[key] = value;
    } else {
      body[key] = value;
    }
  }
  return { body, system };
}

function requireListContext(
  data: SharePointSchemaData,
  op:   string,
): { listId: string } {
  if (!data.listId) {
    throw new Error(
      `sharepoint ${op}: missing listId in serviceSchemaSnapshot — re-discover with resource='item'`,
    );
  }
  return { listId: data.listId };
}

/**
 * `item:create` — POST /sites/{s}/lists/{l}/items con body `{fields: {...}}`.
 *
 * SharePoint requiere envelope `fields` en POST/PATCH. Outbound bindings
 * van directos al body sin further mapping (los serviceField son los
 * internal names, ya resueltos).
 */
function assembleCreateItem(
  resolvedOutbound: Record<string, unknown>,
  data:             SharePointSchemaData,
): Record<string, unknown> {
  const { listId } = requireListContext(data, 'item:create');
  const { body } = partitionBody(resolvedOutbound);

  return {
    siteId: data.siteId,
    listId,
    useExactFieldNames: true,
    fields: body,
  };
}

/**
 * `item:update` — PATCH /sites/{s}/lists/{l}/items/{i}/fields con body
 * `{<field>: <value>, ...}` (sin envelope `fields`, porque la URL es
 * `/fields` directo).
 *
 * Identity (externalId) trae el itemId. Lo extraemos y dropamos del body.
 */
function assembleUpdateItem(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             SharePointSchemaData,
): Record<string, unknown> {
  const { listId } = requireListContext(data, 'item:update');
  const { body, system } = partitionBody(resolvedOutbound);

  const itemId = system.itemId !== undefined && system.itemId !== null && system.itemId !== ''
    ? String(system.itemId)
    : (identity.kind === 'externalId' ? String(identity.value ?? '') : '');

  if (!itemId) {
    throw new Error(
      `sharepoint item:update: requires itemId via identity.value or outbound 'itemId' system field`,
    );
  }

  return {
    siteId: data.siteId,
    listId,
    itemId,
    useExactFieldNames: true,
    fields: body,
  };
}

/**
 * `item:get` — GET /sites/{s}/lists/{l}/items/{i}?expand=fields.
 * Identity provides itemId; no body.
 */
function assembleGetItem(
  identity: AssembleRequestInput['identity'],
  data:     SharePointSchemaData,
): Record<string, unknown> {
  const { listId } = requireListContext(data, 'item:get');

  if (identity.kind !== 'externalId') {
    throw new Error(`sharepoint item:get: requires externalId identity (got '${identity.kind}')`);
  }
  const itemId = String(identity.value ?? '');
  if (!itemId) {
    throw new Error(`sharepoint item:get: itemId is empty in identity`);
  }

  return {
    siteId: data.siteId,
    listId,
    itemId,
    useExactFieldNames: true,
  };
}

/**
 * `item:getMany` — GET /sites/{s}/lists/{l}/items?expand=fields&$top=N.
 * Continuation token (cuando presente) tiene `nextLink` absoluto.
 *
 * `useExactFieldNames:true` señaliza al executor Fase 15.4 que rutee al
 * handshake path (singlePage + nextLink semantics). Sin esto, el executor
 * cae al legacy `getManyItemsLegacy` que ignora cursor — paginación rota.
 */
function assembleGetManyItems(
  resolvedOutbound:  Record<string, unknown>,
  data:              SharePointSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const { listId } = requireListContext(data, 'item:getMany');

  const baseParams = {
    siteId: data.siteId,
    listId,
    useExactFieldNames: true,
  };

  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.v === 'graph' && cursor.n) {
      return {
        ...baseParams,
        nextLink:   cursor.n,
        singlePage: true,
      };
    }
  }

  const limit = typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 50;

  return {
    ...baseParams,
    limit,
    singlePage: true,
  };
}

/**
 * `list:getMany` — GET /sites/{s}/lists. Sin pivot a list específica
 * (devuelve TODAS las del site). Continuation paginado igual que items.
 *
 * `useExactFieldNames:true` igual que getManyItems — sin esto, el executor
 * cae al legacy path que ignora cursor.
 */
function assembleGetManyLists(
  resolvedOutbound:  Record<string, unknown>,
  data:              SharePointSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  const baseParams = {
    siteId: data.siteId,
    useExactFieldNames: true,
  };

  if (continuationToken) {
    const cursor = decodeCursor(continuationToken);
    if (cursor && cursor.v === 'graph' && cursor.n) {
      return {
        ...baseParams,
        nextLink:   cursor.n,
        singlePage: true,
      };
    }
  }

  const limit = typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 50;

  return {
    ...baseParams,
    limit,
    singlePage: true,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Parser para item record (single get/create/update o batch entry).
 *
 * SharePoint item shape: `{id: '5', fields: {Title: 'X', AssignedTo: ...}, ...}`.
 * Aplanamos `fields.<name>` como serviceField, preservamos `id` como
 * `_itemId` accessor. Identity (Path A): `{externalId: id}` cuando
 * `captureIdentity=true`.
 */
function parseItemRecord(
  rec:             unknown,
  captureIdentity: boolean,
): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { id?: unknown; fields?: unknown };

  const fields: Record<string, unknown> = {};
  if (r.fields && typeof r.fields === 'object' && !Array.isArray(r.fields)) {
    for (const [k, v] of Object.entries(r.fields)) {
      fields[k] = v;
    }
  }
  // Preserve itemId at the top level so inbound bindings can target it
  // sin tener que inspeccionar `fields`. Use a non-conflicting key name.
  if (r.id !== undefined && r.id !== null) {
    fields._itemId = String(r.id);
  }

  let identity: ParsedResponseItem['identity'] = null;
  if (captureIdentity && r.id !== undefined && r.id !== null) {
    identity = { externalId: String(r.id) };
  }

  return { fields, identity, raw: rec };
}

/**
 * Parser para list record (de list:getMany batch).
 *
 * SharePoint list shape: `{id, name, displayName, description, webUrl,
 * createdDateTime, lastModifiedDateTime, list: {template, hidden}, ...}`.
 * Whitelist explicit de los known metadata keys + flatten `list.template`
 * y `list.hidden`. Sin whitelist, parserías `@odata.etag`, `parentReference`,
 * `system`, `@microsoft.graph.downloadUrl` (documentLibrary lists) al
 * inbound binding namespace, contaminando dropdown del UI con keys
 * Graph-internas que el user no debería ver.
 */
const LIST_METADATA_KEYS: ReadonlyArray<string> = [
  'id', 'name', 'displayName', 'description', 'webUrl',
  'createdDateTime', 'lastModifiedDateTime',
];

function parseListRecord(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as Record<string, unknown>;

  const fields: Record<string, unknown> = {};
  for (const k of LIST_METADATA_KEYS) {
    if (r[k] !== undefined) fields[k] = r[k];
  }

  // Elevate list.template + list.hidden para acceso plano
  const sub = r.list;
  if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
    const listMeta = sub as Record<string, unknown>;
    if (listMeta.template !== undefined) fields.template = listMeta.template;
    if (listMeta.hidden !== undefined)   fields.hidden   = listMeta.hidden;
  }

  return { fields, identity: null, raw: rec };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function sharepointIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return sharepointHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

/** Helper introspectivo. */
export function sharepointInferredTypeOf(
  nativeType: string,
): SharePointNativeType | null {
  if (!nativeType.startsWith(SP)) return null;
  const t = nativeType.slice(SP.length);
  const known: SharePointNativeType[] = [
    'text', 'number', 'boolean', 'date', 'dateTime',
    'choice', 'lookup', 'personOrGroup', 'hyperlink',
    'currency', 'calculated',
  ];
  return (known as readonly string[]).includes(t) ? (t as SharePointNativeType) : null;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(sharepointHandshakeAdapter);
