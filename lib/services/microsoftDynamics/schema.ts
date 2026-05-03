// ═══════════════════════════════════════════════════════════════════
// lib/services/microsoftDynamics/schema.ts — Fase 13.1
//
// Schema introspection for Microsoft Dynamics 365 / Dataverse Web API
// v9.2. Cuatro capabilities expuestas:
//
//   · listEntityDefinitions(creds, opts?)
//       Lista los entities (tables) del org via `GET /EntityDefinitions`.
//       Single round-trip — Dataverse retorna TODOS los entities en un
//       payload (típicamente 200-500 entries: standard + custom + system).
//       Filtros opcionales: customOnly, advancedFindOnly (default true,
//       skipea audit logs y similar system tables).
//
//   · describeEntity(creds, logicalName)
//       `GET /EntityDefinitions(LogicalName='X')?$expand=Attributes`.
//       Devuelve entity metadata + attributes con type/options/targets.
//       Es el read-once pesado — el adapter Fase 13.3 lo cachea.
//
//   · getAttributes(creds, logicalName)
//       Wraps describeEntity, devuelve solo attributes parseados.
//
//   · getOptionSetValues(creds, entityLogicalName, attrLogicalName)
//       Wraps describeEntity, extrae el OptionSet de un attribute
//       específico. Throws si el attribute no es Picklist/Status/State/
//       MultiSelectPicklist.
//
// Auth: dual-token resolution
//   · OAuth2 (canónico) → creds.accessToken               (Bearer)
//   · OAuth refresh     → creds.oauthTokenData.access_token
//   · Plain token       → creds.token                     (fallback)
//   La URL base se resuelve desde `creds.instanceUrl` (`https://{org}.
//   crm.dynamics.com`) y se concatena `/api/data/v9.2`. Si la URL ya
//   incluye `/api/data/`, se respeta tal cual.
//
// Type translation
// ────────────────
// Dataverse expone `AttributeMetadata.Type` (uno de ~25 enum values)
// + `AttributeTypeName` para Virtual subtypes. Mapping a `dynamics:<key>`:
//
//   String + Format=Email      → :email
//   String + Format=Url        → :url
//   String + Format=Phone      → :phone
//   String (other)             → :string
//   Memo                       → :textLong
//   Integer / BigInt           → :integer
//   Decimal                    → :decimal
//   Double                     → :double
//   Money                      → :money     (value + currency dual)
//   Boolean                    → :boolean
//   DateTime + Behavior=DateOnly  → :date
//   DateTime + Behavior=*         → :datetime
//   Picklist / State / Status  → :enumeration
//   Virtual + MultiSelectPicklistType → :multipleEnums
//   Virtual + ImageType        → :binary
//   Virtual + FileType         → :binary
//   Lookup / Customer / Owner  → :lookup    (con Targets[])
//   Uniqueidentifier           → :guid
//   PartyList                  → :json      (collection de EntityReferences)
//   CalendarRules / EntityName → :json      (complex types)
//
// Writability
// ───────────
// `writable = (IsValidForCreate || IsValidForUpdate) && !IsLogical`.
// Logical attributes (computed by platform, ej. `fullname` que concatena
// firstname+lastname) son siempre read-only. Auto-managed (createdon,
// modifiedon, ownerid) usualmente son IsValidForCreate=false.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

export const DATAVERSE_API_VERSION = 'v9.2';
const DV = 'dynamics:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface DataverseEntityInfo {
  /** Logical singular name — ej. 'account', 'contact', 'new_project'. Used in URI segment for $metadata queries. */
  logicalName:        string;
  /** API plural name — ej. 'accounts', 'contacts', 'new_projects'. Used in /accounts(guid) endpoint URLs. */
  entitySetName:      string;
  /** PascalCase variant, rara vez used. */
  schemaName?:        string;
  /** Localized display label. */
  displayName:        string;
  /** Plural display label. */
  displayCollectionName?: string;
  /** True si es un custom entity (con prefijo configurable like `new_` o `cr1234_`). */
  isCustomEntity:     boolean;
  /** True si es activity (Email, Task, PhoneCall, etc. — heredan de Activity). */
  isActivity:         boolean;
  /** Logical name del primary id attribute (usually `<entityLogicalName>id`, ej. 'accountid'). */
  primaryIdAttribute: string;
  /** Logical name del primary name attribute (usually 'name' or '<entity>name'). */
  primaryNameAttribute?: string;
}

export interface DataverseOptionValue {
  /** Numeric stored value — Dynamics persists ints, not strings. */
  value:        number;
  /** Localized label — ej. 'Preferred Customer'. */
  label:        string;
  /** Color hint para UI rendering (ej. '#FF0000') — solo State/Status options. */
  color?:       string;
}

export interface DataverseAttributeInfo {
  /** Logical name lowercase — ej. 'firstname', 'address1_line1'. Used in POST body keys. */
  logicalName:    string;
  /** PascalCase variant — ej. 'FirstName'. Solo informativo. */
  schemaName?:    string;
  /** Localized display label. */
  displayName:    string;
  /** Raw Dataverse type — 'String' | 'Picklist' | 'Lookup' | 'Money' | 'Virtual' | etc. */
  attributeType:  string;
  /** Subtype para Virtual (ej. 'MultiSelectPicklistType', 'ImageType', 'FileType'). */
  attributeTypeName?: string;
  /** Namespaced — ej. 'dynamics:enumeration'. */
  nativeType:     string;
  /** True si es custom (con prefijo del publisher). */
  isCustom:       boolean;
  /** True si es computed by the platform (read-only siempre). */
  isLogical:      boolean;
  /** True si SF acepta el attribute en POST /<entitySet>. */
  isValidForCreate: boolean;
  /** True si SF acepta el attribute en PATCH /<entitySet>(guid). */
  isValidForUpdate: boolean;
  isValidForRead:   boolean;
  /** True si requerido para create — Dataverse expone como `RequiredLevel.Value: 'ApplicationRequired' | 'SystemRequired'`. */
  requiredLevel?:   'None' | 'Recommended' | 'ApplicationRequired' | 'SystemRequired';
  /** Resolved: false si isLogical || (!isValidForCreate && !isValidForUpdate). */
  writable:         boolean;
  /** Format hint para String types — 'Text' | 'Email' | 'Url' | 'Phone' | 'TextArea' | etc. */
  format?:          string;
  /** Behavior para DateTime — 'UserLocal' | 'DateOnly' | 'TimeZoneIndependent'. */
  dateTimeBehavior?: string;
  /** Max length para text-like attributes. */
  maxLength?:       number;
  /** Minimum value para Integer/Decimal/Double/Money. */
  minValue?:        number;
  /** Maximum value. */
  maxValue?:        number;
  /** Decimales de precisión. */
  precision?:       number;
  /** Options para Picklist/State/Status/MultiSelectPicklist. */
  options?:         DataverseOptionValue[];
  /** Target entity logical names para Lookup/Customer/Owner. Múltiples = polymorphic. */
  targets?:         string[];
  /** Description (inline help). */
  description?:     string;
}

export interface DataverseEntityDescribe {
  entity:     DataverseEntityInfo;
  attributes: DataverseAttributeInfo[];
  /** Raw entity payload preserved for adapter caching. */
  raw?:       unknown;
}

export interface ListEntitiesOptions {
  /** Solo custom entities (con publisher prefix). Default: false (incluye standard). */
  customOnly?:      boolean;
  /** Solo activity entities (Email, Task, etc.). Default: false. */
  activityOnly?:    boolean;
  /** Skip activity entities. Default: false. */
  excludeActivity?: boolean;
  /** Filter only entities visible en Advanced Find UI. Default: true (skipea internal/audit tables). */
  advancedFindOnly?: boolean;
}

// ────────────────────────────────────────────────────────────────────
// Type translation — Dataverse → namespaced native key
// ────────────────────────────────────────────────────────────────────

interface TypeTranslationInput {
  attributeType:     string;
  attributeTypeName?: string;
  format?:           string;
  dateTimeBehavior?: string;
}

/**
 * Mapea Dataverse attribute type a `dynamics:<key>`. Tipos desconocidos
 * caen a `:string` defensivo (Dataverse añade types ocasionalmente —
 * AnyType, ManagedProperty, etc., raros pero existen).
 */
export function dataverseTypeToNativeKey(input: TypeTranslationInput): string {
  const t  = (input.attributeType ?? '').toLowerCase();
  const tn = (input.attributeTypeName ?? '').toLowerCase();
  const f  = (input.format ?? '').toLowerCase();
  const b  = (input.dateTimeBehavior ?? '').toLowerCase();

  switch (t) {
    case 'string': {
      if (f === 'email')    return `${DV}email`;
      if (f === 'url')      return `${DV}url`;
      if (f === 'phone')    return `${DV}phone`;
      if (f === 'textarea') return `${DV}textLong`;
      return `${DV}string`;
    }
    case 'memo':            return `${DV}textLong`;
    case 'integer':
    case 'bigint':          return `${DV}integer`;
    case 'decimal':         return `${DV}decimal`;
    case 'double':          return `${DV}double`;
    case 'money':           return `${DV}money`;
    case 'boolean':         return `${DV}boolean`;
    case 'datetime': {
      if (b === 'dateonly') return `${DV}date`;
      return `${DV}datetime`;
    }
    case 'picklist':
    case 'state':
    case 'status':          return `${DV}enumeration`;
    case 'lookup':
    case 'customer':
    case 'owner':           return `${DV}lookup`;
    case 'uniqueidentifier': return `${DV}guid`;
    case 'partylist':       return `${DV}json`;
    case 'calendarrules':   return `${DV}json`;
    case 'entityname':      return `${DV}string`;
    case 'virtual': {
      if (tn.includes('multiselect')) return `${DV}multipleEnums`;
      if (tn === 'imagetype' || tn === 'filetype') return `${DV}binary`;
      return `${DV}json`;
    }
    default:                return `${DV}string`;
  }
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — auth header + instanceUrl + retryFetch
// ────────────────────────────────────────────────────────────────────

/**
 * Resuelve el bearer token desde la credential. Dynamics SOLO acepta
 * Bearer auth en Web API; los paths legacy (CrmServiceClient/IOrganizationService)
 * NO se soportan aquí.
 */
export function getToken(creds: ServiceCredentials): string {
  return creds.accessToken
      || creds.oauthTokenData?.access_token
      || creds.token
      || '';
}

/**
 * Resuelve el base URL del Dataverse Web API. Cada org tiene URL única
 * (`https://{subdomain}.{region}.dynamics.com`). Si la URL ya incluye
 * `/api/data/`, la respeta tal cual; si no, concatena `/api/data/v9.2`.
 */
export function getBaseUrl(creds: ServiceCredentials): string {
  const raw = creds.instanceUrl || creds.url || '';
  const stripped = String(raw).replace(/\/+$/, '');
  if (!stripped) return '';
  if (stripped.includes('/api/data/')) return stripped;
  return `${stripped}/api/data/${DATAVERSE_API_VERSION}`;
}

async function dataverseFetch(
  path:  string,
  creds: ServiceCredentials,
): Promise<any> {
  const token = getToken(creds);
  if (!token) throw new Error('Dynamics: missing access token');
  const base  = getBaseUrl(creds);
  if (!base)  throw new Error('Dynamics: missing instanceUrl');

  const url = path.startsWith('http') ? path : `${base}${path}`;
  const res = await retryFetch(url, {
    headers: {
      'Authorization':    `Bearer ${token}`,
      'Content-Type':     'application/json',
      'OData-MaxVersion': '4.0',
      'OData-Version':    '4.0',
      'Accept':           'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || body?.message || `HTTP ${res.status}`;
    throw new Error(`Dynamics API: ${msg}`);
  }
  return body;
}

// ────────────────────────────────────────────────────────────────────
// Public — Entity definitions / Describe / Attributes / Option sets
// ────────────────────────────────────────────────────────────────────

/**
 * Lista los entities (tables) del org. Default filter: advancedFindOnly=true
 * (skipea audit logs, system tables, etc.). Aplica filtros adicionales
 * según `opts`.
 */
export async function listEntityDefinitions(
  creds: ServiceCredentials,
  opts?: ListEntitiesOptions,
): Promise<DataverseEntityInfo[]> {
  // $select restringido a campos relevantes — el payload sin filtros
  // pesa varios MB para orgs grandes (~500 entities × full metadata).
  const selectFields = [
    'LogicalName', 'EntitySetName', 'SchemaName',
    'DisplayName', 'DisplayCollectionName',
    'IsCustomEntity', 'IsActivity', 'IsValidForAdvancedFind',
    'PrimaryIdAttribute', 'PrimaryNameAttribute',
  ].join(',');

  const path = `/EntityDefinitions?$select=${encodeURIComponent(selectFields)}`;
  const body = await dataverseFetch(path, creds);
  const raw  = Array.isArray(body?.value) ? body.value : [];

  const filterAdvancedFindOnly = opts?.advancedFindOnly ?? true;
  const filterCustomOnly       = opts?.customOnly       ?? false;
  const filterActivityOnly     = opts?.activityOnly     ?? false;
  const filterExcludeActivity  = opts?.excludeActivity  ?? false;

  const out: DataverseEntityInfo[] = [];
  for (const r of raw) {
    if (filterAdvancedFindOnly && r?.IsValidForAdvancedFind === false) continue;
    const info = parseEntityInfo(r);
    if (filterCustomOnly      && !info.isCustomEntity) continue;
    if (filterActivityOnly    && !info.isActivity)     continue;
    if (filterExcludeActivity && info.isActivity)      continue;
    out.push(info);
  }

  out.sort((a, b) => a.displayName.localeCompare(b.displayName));
  return out;
}

function extractLocalizedLabel(label: any): string {
  if (!label) return '';
  if (label.UserLocalizedLabel?.Label) return String(label.UserLocalizedLabel.Label);
  if (Array.isArray(label.LocalizedLabels) && label.LocalizedLabels.length > 0) {
    return String(label.LocalizedLabels[0]?.Label ?? '');
  }
  return '';
}

function parseEntityInfo(raw: any): DataverseEntityInfo {
  const logicalName  = String(raw?.LogicalName ?? '');
  return {
    logicalName,
    entitySetName:         String(raw?.EntitySetName ?? `${logicalName}s`),
    schemaName:            typeof raw?.SchemaName === 'string' ? raw.SchemaName : undefined,
    displayName:           extractLocalizedLabel(raw?.DisplayName) || logicalName,
    displayCollectionName: extractLocalizedLabel(raw?.DisplayCollectionName) || undefined,
    isCustomEntity:        Boolean(raw?.IsCustomEntity),
    isActivity:            Boolean(raw?.IsActivity),
    primaryIdAttribute:    String(raw?.PrimaryIdAttribute ?? `${logicalName}id`),
    primaryNameAttribute:  typeof raw?.PrimaryNameAttribute === 'string' ? raw.PrimaryNameAttribute : undefined,
  };
}

/**
 * Describe completo de un entity. Devuelve entity + attributes
 * normalizados, manteniendo el raw payload para casos avanzados.
 *
 * `$expand=Attributes` trae todos los attributes en un round-trip,
 * pero el payload puede ser pesado (300+ attributes × full metadata
 * para entities grandes como Account). Usamos $select para reducir.
 */
export async function describeEntity(
  creds:       ServiceCredentials,
  logicalName: string,
): Promise<DataverseEntityDescribe> {
  if (!logicalName) throw new Error('Dynamics describeEntity: logicalName is required');

  const safeName = encodeURIComponent(logicalName);
  // $expand con $select inner — Dataverse soporta nested $select.
  const attrSelect = [
    'LogicalName', 'SchemaName', 'DisplayName', 'Description',
    'AttributeType', 'AttributeTypeName',
    'IsCustomAttribute', 'IsLogical',
    'IsValidForCreate', 'IsValidForUpdate', 'IsValidForRead',
    'RequiredLevel', 'Format', 'MaxLength',
    'MinValue', 'MaxValue', 'Precision',
    'Targets', 'DateTimeBehavior',
  ].join(',');
  const expand = `Attributes($select=${attrSelect})`;
  const path = `/EntityDefinitions(LogicalName='${safeName}')?$expand=${encodeURIComponent(expand)}`;

  const body = await dataverseFetch(path, creds);
  const entity = parseEntityInfo(body);

  // Para attributes con OptionSet (Picklist/State/Status), el $expand
  // de arriba no trae OptionSet por default — hacemos un segundo pass
  // selectivo para los attributes que lo necesitan.
  const attrsRaw = Array.isArray(body?.Attributes) ? body.Attributes : [];
  const attributes: DataverseAttributeInfo[] = [];

  for (const a of attrsRaw) {
    const parsed = parseAttribute(a);
    attributes.push(parsed);
  }

  // Hydrate option sets — solo para los que son enum-shaped y no traen
  // options aún (algunos vienen inline si Dataverse decide expandirlos).
  const enumAttrs = attributes.filter((a) => needsOptionSetHydration(a));
  if (enumAttrs.length > 0 && enumAttrs.length <= 30) {
    // Cap defensivo — entities con >30 picklists suelen ser custom edge
    // cases. Para estos hacemos discovery on-demand vía getOptionSetValues.
    await Promise.all(enumAttrs.map(async (attr) => {
      try {
        const opts = await fetchOptionSetForAttribute(logicalName, attr.logicalName, creds);
        attr.options = opts;
      } catch {
        attr.options = [];
      }
    }));
  }

  return {
    entity,
    attributes,
    raw: body,
  };
}

function needsOptionSetHydration(attr: DataverseAttributeInfo): boolean {
  if (attr.options && attr.options.length > 0) return false;
  const t = attr.attributeType.toLowerCase();
  const tn = (attr.attributeTypeName ?? '').toLowerCase();
  return t === 'picklist' || t === 'state' || t === 'status'
      || (t === 'virtual' && tn.includes('multiselect'));
}

function parseAttribute(raw: any): DataverseAttributeInfo {
  const attributeType     = String(raw?.AttributeType ?? 'String');
  const attributeTypeName = typeof raw?.AttributeTypeName?.Value === 'string'
    ? raw.AttributeTypeName.Value
    : (typeof raw?.AttributeTypeName === 'string' ? raw.AttributeTypeName : undefined);
  const format = typeof raw?.Format === 'string' ? raw.Format : undefined;
  const dateTimeBehavior = typeof raw?.DateTimeBehavior?.Value === 'string'
    ? raw.DateTimeBehavior.Value
    : (typeof raw?.DateTimeBehavior === 'string' ? raw.DateTimeBehavior : undefined);

  const isLogical        = Boolean(raw?.IsLogical);
  const isValidForCreate = Boolean(raw?.IsValidForCreate);
  const isValidForUpdate = Boolean(raw?.IsValidForUpdate);
  const writable = !isLogical && (isValidForCreate || isValidForUpdate);

  const requiredLevel = (() => {
    const v = raw?.RequiredLevel?.Value;
    if (v === 'None' || v === 'Recommended' || v === 'ApplicationRequired' || v === 'SystemRequired') {
      return v;
    }
    return undefined;
  })();

  const targets = Array.isArray(raw?.Targets)
    ? raw.Targets.map((t: any) => String(t)).filter((t: string) => t.length > 0)
    : undefined;

  const description = extractLocalizedLabel(raw?.Description) || undefined;

  return {
    logicalName:     String(raw?.LogicalName ?? ''),
    schemaName:      typeof raw?.SchemaName === 'string' ? raw.SchemaName : undefined,
    displayName:     extractLocalizedLabel(raw?.DisplayName) || String(raw?.LogicalName ?? ''),
    attributeType,
    attributeTypeName,
    nativeType:      dataverseTypeToNativeKey({ attributeType, attributeTypeName, format, dateTimeBehavior }),
    isCustom:        Boolean(raw?.IsCustomAttribute),
    isLogical,
    isValidForCreate,
    isValidForUpdate,
    isValidForRead:  Boolean(raw?.IsValidForRead),
    requiredLevel,
    writable,
    format,
    dateTimeBehavior,
    maxLength:       typeof raw?.MaxLength === 'number' ? raw.MaxLength : undefined,
    minValue:        typeof raw?.MinValue  === 'number' ? raw.MinValue  : undefined,
    maxValue:        typeof raw?.MaxValue  === 'number' ? raw.MaxValue  : undefined,
    precision:       typeof raw?.Precision === 'number' ? raw.Precision : undefined,
    ...(targets && targets.length > 0 ? { targets } : {}),
    ...(description ? { description } : {}),
  };
}

async function fetchOptionSetForAttribute(
  entityLogicalName: string,
  attrLogicalName:   string,
  creds:             ServiceCredentials,
): Promise<DataverseOptionValue[]> {
  // Dataverse expone OptionSet via attribute-specific endpoint con
  // casting para que devuelva el subtipo correcto (PicklistAttributeMetadata,
  // StateAttributeMetadata, StatusAttributeMetadata).
  const safeEntity = encodeURIComponent(entityLogicalName);
  const safeAttr   = encodeURIComponent(attrLogicalName);
  const path =
    `/EntityDefinitions(LogicalName='${safeEntity}')` +
    `/Attributes(LogicalName='${safeAttr}')` +
    `/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$expand=OptionSet,GlobalOptionSet`;

  let body: any;
  try {
    body = await dataverseFetch(path, creds);
  } catch {
    // Fallback: try as State or Status attribute
    return await fetchOptionSetForAttributeFallback(entityLogicalName, attrLogicalName, creds);
  }

  return parseOptionSetOptions(body);
}

async function fetchOptionSetForAttributeFallback(
  entityLogicalName: string,
  attrLogicalName:   string,
  creds:             ServiceCredentials,
): Promise<DataverseOptionValue[]> {
  const safeEntity = encodeURIComponent(entityLogicalName);
  const safeAttr   = encodeURIComponent(attrLogicalName);

  for (const cast of ['StateAttributeMetadata', 'StatusAttributeMetadata', 'MultiSelectPicklistAttributeMetadata']) {
    try {
      const path =
        `/EntityDefinitions(LogicalName='${safeEntity}')` +
        `/Attributes(LogicalName='${safeAttr}')` +
        `/Microsoft.Dynamics.CRM.${cast}?$expand=OptionSet,GlobalOptionSet`;
      const body = await dataverseFetch(path, creds);
      return parseOptionSetOptions(body);
    } catch {
      // try next cast
    }
  }
  return [];
}

function parseOptionSetOptions(body: any): DataverseOptionValue[] {
  // Local OptionSet (inline) wins over Global. Some Dataverse responses
  // include both — local always takes precedence per attribute scope.
  const optionSet = body?.OptionSet ?? body?.GlobalOptionSet;
  const optionsRaw = Array.isArray(optionSet?.Options) ? optionSet.Options : [];
  return optionsRaw.map((o: any): DataverseOptionValue => ({
    value: typeof o?.Value === 'number' ? o.Value : Number(o?.Value ?? 0),
    label: extractLocalizedLabel(o?.Label) || String(o?.Value ?? ''),
    ...(typeof o?.Color === 'string' ? { color: o.Color } : {}),
  }));
}

/**
 * Devuelve los attributes del entity ya normalizados. Convenience wrapper
 * sobre describeEntity (el adapter Fase 13.3 quizás cachea el describe
 * completo, pero el wizard solo necesita los attributes).
 */
export async function getAttributes(
  creds:       ServiceCredentials,
  logicalName: string,
): Promise<DataverseAttributeInfo[]> {
  const desc = await describeEntity(creds, logicalName);
  return desc.attributes;
}

/**
 * Extrae los option set values de un attribute específico. Lanza si el
 * attribute no es picklist/state/status/multipicklist o no existe.
 */
export async function getOptionSetValues(
  creds:             ServiceCredentials,
  entityLogicalName: string,
  attrLogicalName:   string,
): Promise<DataverseOptionValue[]> {
  if (!attrLogicalName) {
    throw new Error('Dynamics getOptionSetValues: attrLogicalName is required');
  }
  const attrs = await getAttributes(creds, entityLogicalName);
  const attr = attrs.find((a) => a.logicalName === attrLogicalName);
  if (!attr) {
    throw new Error(
      `Dynamics: attribute '${attrLogicalName}' not found on entity '${entityLogicalName}'.`,
    );
  }
  const t = attr.attributeType.toLowerCase();
  const tn = (attr.attributeTypeName ?? '').toLowerCase();
  const isEnumLike =
    t === 'picklist' || t === 'state' || t === 'status'
    || (t === 'virtual' && tn.includes('multiselect'));
  if (!isEnumLike) {
    throw new Error(
      `Dynamics: attribute '${attrLogicalName}' on '${entityLogicalName}' is type ` +
      `'${attr.attributeType}', not picklist/state/status/multipicklist.`,
    );
  }
  // Si describeEntity ya hidrata las options, las devolvemos cacheadas.
  if (attr.options && attr.options.length > 0) return attr.options;
  return await fetchOptionSetForAttribute(entityLogicalName, attrLogicalName, creds);
}
