// ═══════════════════════════════════════════════════════════════════
// lib/services/salesforce/schema.ts — Fase 12.1
//
// Schema introspection for Salesforce REST API v59.0. Cuatro
// capabilities expuestas:
//
//   · listSObjects(creds, opts?)
//       Lista los sObjects del org via `GET /services/data/v59.0/sobjects`.
//       Single round-trip — Salesforce devuelve TODOS los sObjects en un
//       payload (típicamente <600 entries: standard + custom). Filtros
//       opcionales: `queryable`, `createable`, `updateable`, `triggerable`,
//       `customOnly`, `standardOnly`. Default: queryable=true (los relevantes
//       para mapping inbound/outbound). El handshake adapter aplicará
//       filtros más estrictos por operación.
//
//   · describeSObject(creds, name)
//       `GET /services/data/v59.0/sobjects/{Name}/describe`. Devuelve el
//       payload crudo para máximo control. Se usa internamente por
//       getFields/getRecordTypes/getPicklistValues, pero también se
//       expone porque el adapter de Fase 12.3 lo cachea per-session.
//
//   · getFields(creds, sObjectName)
//       Wraps describe y normaliza el array `fields` a SalesforceFieldInfo
//       con `nativeType` resuelto + `writable` flag (false para formula/
//       calculated/system). Cubre standard + custom uniformemente — todos
//       vienen en el mismo describe.
//
//   · getRecordTypes(creds, sObjectName)
//       Wraps describe y filtra `recordTypeInfos` a los record types
//       disponibles para el caller (master excluido, available=true).
//       Útil para Account/Opportunity/Case/Lead que pueden tener
//       multi-RT con required-fields distintos.
//
//   · getPicklistValues(creds, sObjectName, fieldName)
//       Wraps describe + extrae `picklistValues` de un campo específico.
//       Para record-type-specific picklist filtering, Fase 12.5 usará el
//       endpoint dedicado `/ui-api/object-info/{name}/picklist-values/
//       {recordTypeId}/{fieldName}`; en Fase 12.1 baseline cubre el caso
//       común (picklist global del sObject).
//
// Auth: dual-token resolution
//   · OAuth2 (canónico) → creds.accessToken                  (Bearer)
//   · OAuth refresh     → creds.oauthTokenData.access_token  (Bearer)
//   · Plain token       → creds.token                        (fallback)
//   En todos los casos `instanceUrl` se resuelve desde creds.instanceUrl
//   o creds.oauthTokenData.instance_url. Sin instance_url no hay request
//   posible — Salesforce requiere base URL específica del org.
//
// Type translation
// ────────────────
// Salesforce expone fields con `type` (REST simplified) y `soapType` (SOAP
// detallado). Usamos `type` por simplicidad — `soapType` es redundante en
// el 99% de casos. Mapping a `salesforce:<key>` namespacing:
//
//   id              → :reference     (record ID es un reference type)
//   string          → :string
//   textarea        → :textLong
//   email           → :email
//   url             → :url
//   phone           → :phone
//   boolean         → :bool
//   int             → :number
//   long            → :number
//   double          → :number
//   currency        → :currency
//   percent         → :percent
//   date            → :date
//   datetime        → :datetime
//   time            → :time
//   picklist        → :enumeration
//   multipicklist   → :multipleEnums
//   reference       → :reference     (lookup/master-detail; referenceTo[])
//   address         → :address       (compound, read-only outbound)
//   location        → :geolocation   (compound; subfields writable)
//   combobox        → :string        (free-text + sugerencias)
//   encryptedstring → :string
//   base64          → :base64
//   byte            → :base64
//   complexvalue    → :json
//   anyType         → :string
//   junctionIdList  → :multipleEnums
//
// Read-only detection
// ───────────────────
// `writable=false` cuando: calculated=true | (createable=false &&
// updateable=false). Las formulas (calculated) y los compound fields
// (Address, Geolocation a nivel compound — sus subfields sí son writable)
// son los casos canónicos. Salesforce no expone FLS aquí — los permisos
// reales se validan al ejecutar la op (limitación del REST API).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

export const SALESFORCE_API_VERSION = 'v59.0';
const SF = 'salesforce:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface SalesforceSObjectInfo {
  /** API name — ej. 'Account', 'MyCustom__c'. */
  name:        string;
  /** Display label — ej. 'Account'. */
  label:       string;
  /** Plural label — ej. 'Accounts'. */
  labelPlural: string;
  /** True si es custom (sufijo __c). */
  custom:      boolean;
  /** True si soporta SELECT (SOQL). */
  queryable:   boolean;
  /** True si soporta INSERT. */
  createable:  boolean;
  /** True si soporta UPDATE. */
  updateable:  boolean;
  /** True si soporta DELETE. */
  deletable:   boolean;
  /** True si emite triggers (Platform Events / Streaming). */
  triggerable: boolean;
  /** True si soporta SOSL search. */
  searchable:  boolean;
  /** True si soporta GET by id. */
  retrieveable: boolean;
  /** Key prefix de 3 chars que identifica el sObject (Lead='00Q', Acc='001', etc). */
  keyPrefix?:  string;
}

export interface SalesforcePicklistValue {
  /** Stored value. */
  value:        string;
  /** Display label. */
  label:        string;
  /** Active flag — false significa deprecated/inactive. */
  active:       boolean;
  /** True si es el default cuando no se provee value. */
  defaultValue: boolean;
}

export interface SalesforceFieldInfo {
  /** API name — ej. 'Email', 'CustomField__c'. */
  name:           string;
  /** Display label. */
  label:          string;
  /** REST simplified type (string|int|picklist|reference|...). */
  type:           string;
  /** SOAP detailed type — útil para edge cases. */
  soapType?:      string;
  /** Namespaced key — ej. 'salesforce:enumeration'. */
  nativeType:     string;
  /** True si es custom (__c). */
  custom:         boolean;
  /** True si es formula/roll-up — siempre read-only en outbound. */
  calculated:     boolean;
  /** True si Salesforce permite null (relevante para required validation). */
  nillable:       boolean;
  /** True si SF acepta el field en POST /sobjects/{Name}. */
  createable:     boolean;
  /** True si SF acepta el field en PATCH /sobjects/{Name}/{id}. */
  updateable:     boolean;
  /** True si SF asigna default value cuando el field se omite en create. */
  defaultedOnCreate: boolean;
  /** Resolved: false si calculated || (!createable && !updateable). */
  writable:       boolean;
  /** Max length para text-like fields. */
  length?:        number;
  /** Precision total para number-like fields. */
  precision?:     number;
  /** Decimales para number-like fields. */
  scale?:         number;
  /** Picklist options (solo para type=picklist|multipicklist). */
  picklistValues?: SalesforcePicklistValue[];
  /** sObjects target para lookup/master-detail (solo type=reference). */
  referenceTo?:   string[];
  /** Relationship API name — ej. 'Owner' apunta a User vía OwnerId. */
  relationshipName?: string;
  /** True si picklist solo permite valores definidos (no custom). */
  restrictedPicklist?: boolean;
  /** Field description. */
  description?:   string;
  /** True si el default value en create no se permite override (rare). */
  defaultValue?:  string | number | boolean | null;
}

export interface SalesforceRecordTypeInfo {
  /** Record Type ID (15 o 18 chars). */
  recordTypeId:    string;
  /** UI label. */
  name:            string;
  /** API name (DeveloperName). */
  developerName:   string;
  /** True si el caller puede crear records con este RT. */
  available:       boolean;
  /** True si es el master record type (no usable directamente). */
  master:          boolean;
  /** True si es el RT por default cuando el caller no especifica. */
  defaultRecordTypeMapping: boolean;
}

export interface SalesforceSObjectDescribe {
  name:            string;
  label:           string;
  labelPlural:     string;
  custom:          boolean;
  fields:          SalesforceFieldInfo[];
  recordTypeInfos: SalesforceRecordTypeInfo[];
  /** Raw payload preserved for adapter caching. */
  raw?:            unknown;
}

export interface ListSObjectsOptions {
  /** Solo queryable. Default: true. */
  queryable?:    boolean;
  /** Solo createable. Default: false (no filter). */
  createable?:   boolean;
  /** Solo updateable. Default: false. */
  updateable?:   boolean;
  /** Solo triggerable. Default: false. */
  triggerable?:  boolean;
  /** Solo custom (__c). Default: false. */
  customOnly?:   boolean;
  /** Solo standard (no __c). Default: false. */
  standardOnly?: boolean;
}

// ────────────────────────────────────────────────────────────────────
// Type translation — Salesforce REST type → namespaced native key
// ────────────────────────────────────────────────────────────────────

/**
 * Mapea `type` Salesforce a `salesforce:<key>`. Tipos desconocidos caen
 * a `:string` defensivo (Salesforce ocasionalmente añade tipos nuevos —
 * ej. `polymorphic` en futuras releases).
 */
export function salesforceTypeToNativeKey(type: string): string {
  const t = (type ?? '').toLowerCase();

  switch (t) {
    case 'id':              return `${SF}reference`;
    case 'string':          return `${SF}string`;
    case 'textarea':        return `${SF}textLong`;
    case 'email':           return `${SF}email`;
    case 'url':             return `${SF}url`;
    case 'phone':           return `${SF}phone`;
    case 'boolean':         return `${SF}bool`;
    case 'int':             return `${SF}number`;
    case 'long':            return `${SF}number`;
    case 'double':          return `${SF}number`;
    case 'currency':        return `${SF}currency`;
    case 'percent':         return `${SF}percent`;
    case 'date':            return `${SF}date`;
    case 'datetime':        return `${SF}datetime`;
    case 'time':            return `${SF}time`;
    case 'picklist':        return `${SF}enumeration`;
    case 'multipicklist':   return `${SF}multipleEnums`;
    case 'reference':       return `${SF}reference`;
    case 'address':         return `${SF}address`;
    case 'location':        return `${SF}geolocation`;
    case 'combobox':        return `${SF}string`;
    case 'encryptedstring': return `${SF}string`;
    case 'base64':          return `${SF}base64`;
    case 'byte':            return `${SF}base64`;
    case 'complexvalue':    return `${SF}json`;
    case 'anytype':         return `${SF}string`;
    case 'junctionidlist':  return `${SF}multipleEnums`;
    default:                return `${SF}string`;
  }
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — auth header + instanceUrl + retryFetch
// ────────────────────────────────────────────────────────────────────

/**
 * Resuelve el bearer token desde la credential. Salesforce SOLO acepta
 * Bearer auth en REST API; los paths legacy (session_id de SOAP) NO se
 * soportan aquí.
 */
export function getToken(creds: ServiceCredentials): string {
  return creds.accessToken
      || creds.oauthTokenData?.access_token
      || creds.token
      || '';
}

/**
 * Resuelve el instance_url base. Salesforce requiere URL específica del
 * org porque cada org vive en una pod distinta (na1, eu5, ap2, etc.).
 * En sandbox: `*.sandbox.my.salesforce.com`.
 */
export function getInstanceUrl(creds: ServiceCredentials): string {
  const raw = creds.instanceUrl
           || creds.oauthTokenData?.instance_url
           || '';
  return String(raw).replace(/\/+$/, '');
}

async function salesforceFetch(
  path:  string,
  creds: ServiceCredentials,
): Promise<any> {
  const token = getToken(creds);
  if (!token) throw new Error('Salesforce: missing access token');
  const base  = getInstanceUrl(creds);
  if (!base)  throw new Error('Salesforce: missing instanceUrl');

  const url = path.startsWith('http') ? path : `${base}${path}`;
  const res = await retryFetch(url, {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type':  'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = Array.isArray(body)
      ? body[0]?.message
      : body?.message || body?.error?.message || `HTTP ${res.status}`;
    throw new Error(`Salesforce API: ${msg}`);
  }
  return body;
}

// ────────────────────────────────────────────────────────────────────
// Public — sObjects / Describe / Fields / RecordTypes / Picklists
// ────────────────────────────────────────────────────────────────────

/**
 * Lista los sObjects del org. Default filter: queryable=true (los
 * relevantes para mapping). Aplica filtros adicionales según `opts`.
 */
export async function listSObjects(
  creds: ServiceCredentials,
  opts?: ListSObjectsOptions,
): Promise<SalesforceSObjectInfo[]> {
  const path = `/services/data/${SALESFORCE_API_VERSION}/sobjects`;
  const body = await salesforceFetch(path, creds);
  const raw  = Array.isArray(body?.sobjects) ? body.sobjects : [];

  const filterQueryable    = opts?.queryable    ?? true;
  const filterCreateable   = opts?.createable   ?? false;
  const filterUpdateable   = opts?.updateable   ?? false;
  const filterTriggerable  = opts?.triggerable  ?? false;
  const filterCustomOnly   = opts?.customOnly   ?? false;
  const filterStandardOnly = opts?.standardOnly ?? false;

  const out: SalesforceSObjectInfo[] = [];
  for (const r of raw) {
    const info = parseSObjectInfo(r);
    if (filterQueryable    && !info.queryable)     continue;
    if (filterCreateable   && !info.createable)    continue;
    if (filterUpdateable   && !info.updateable)    continue;
    if (filterTriggerable  && !info.triggerable)   continue;
    if (filterCustomOnly   && !info.custom)        continue;
    if (filterStandardOnly && info.custom)         continue;
    out.push(info);
  }

  out.sort((a, b) => a.label.localeCompare(b.label));
  return out;
}

function parseSObjectInfo(raw: any): SalesforceSObjectInfo {
  return {
    name:         String(raw?.name ?? ''),
    label:        String(raw?.label ?? raw?.name ?? ''),
    labelPlural:  String(raw?.labelPlural ?? raw?.label ?? raw?.name ?? ''),
    custom:       Boolean(raw?.custom),
    queryable:    Boolean(raw?.queryable),
    createable:   Boolean(raw?.createable),
    updateable:   Boolean(raw?.updateable),
    deletable:    Boolean(raw?.deletable),
    triggerable:  Boolean(raw?.triggerable),
    searchable:   Boolean(raw?.searchable),
    retrieveable: Boolean(raw?.retrieveable),
    keyPrefix:    typeof raw?.keyPrefix === 'string' ? raw.keyPrefix : undefined,
  };
}

/**
 * Describe completo de un sObject. Devuelve fields + recordTypes
 * normalizados, manteniendo el raw payload para casos avanzados.
 */
export async function describeSObject(
  creds:       ServiceCredentials,
  sObjectName: string,
): Promise<SalesforceSObjectDescribe> {
  if (!sObjectName) throw new Error('Salesforce describeSObject: sObjectName is required');
  const safeName = encodeURIComponent(sObjectName);
  const path = `/services/data/${SALESFORCE_API_VERSION}/sobjects/${safeName}/describe`;
  const body = await salesforceFetch(path, creds);

  const fieldsRaw = Array.isArray(body?.fields) ? body.fields : [];
  const fields = fieldsRaw.map(parseField);

  const rtRaw = Array.isArray(body?.recordTypeInfos) ? body.recordTypeInfos : [];
  const recordTypeInfos = rtRaw.map(parseRecordTypeInfo);

  return {
    name:        String(body?.name ?? sObjectName),
    label:       String(body?.label ?? sObjectName),
    labelPlural: String(body?.labelPlural ?? body?.label ?? sObjectName),
    custom:      Boolean(body?.custom),
    fields,
    recordTypeInfos,
    raw:         body,
  };
}

function parseField(raw: any): SalesforceFieldInfo {
  const type     = String(raw?.type ?? 'string');
  const calculated = Boolean(raw?.calculated);
  const createable = Boolean(raw?.createable);
  const updateable = Boolean(raw?.updateable);
  const writable = !calculated && (createable || updateable);

  const picklistValues = Array.isArray(raw?.picklistValues)
    ? raw.picklistValues.map((p: any): SalesforcePicklistValue => ({
        value:        String(p?.value ?? ''),
        label:        String(p?.label ?? p?.value ?? ''),
        active:       Boolean(p?.active),
        defaultValue: Boolean(p?.defaultValue),
      }))
    : undefined;

  const referenceTo = Array.isArray(raw?.referenceTo)
    ? raw.referenceTo.map((r: any) => String(r))
    : undefined;

  let defaultValue: string | number | boolean | null | undefined;
  const dv = raw?.defaultValue;
  if (dv === null || typeof dv === 'string' || typeof dv === 'number' || typeof dv === 'boolean') {
    defaultValue = dv;
  }

  return {
    name:              String(raw?.name ?? ''),
    label:             String(raw?.label ?? raw?.name ?? ''),
    type,
    soapType:          typeof raw?.soapType === 'string' ? raw.soapType : undefined,
    nativeType:        salesforceTypeToNativeKey(type),
    custom:            Boolean(raw?.custom),
    calculated,
    nillable:          Boolean(raw?.nillable),
    createable,
    updateable,
    defaultedOnCreate: Boolean(raw?.defaultedOnCreate),
    writable,
    length:            typeof raw?.length    === 'number' ? raw.length    : undefined,
    precision:         typeof raw?.precision === 'number' ? raw.precision : undefined,
    scale:             typeof raw?.scale     === 'number' ? raw.scale     : undefined,
    ...(picklistValues && picklistValues.length > 0 ? { picklistValues } : {}),
    ...(referenceTo    && referenceTo.length    > 0 ? { referenceTo }    : {}),
    relationshipName:  typeof raw?.relationshipName === 'string' ? raw.relationshipName : undefined,
    restrictedPicklist: typeof raw?.restrictedPicklist === 'boolean' ? raw.restrictedPicklist : undefined,
    description:       typeof raw?.inlineHelpText === 'string'
                        ? raw.inlineHelpText
                        : (typeof raw?.description === 'string' ? raw.description : undefined),
    ...(defaultValue !== undefined ? { defaultValue } : {}),
  };
}

function parseRecordTypeInfo(raw: any): SalesforceRecordTypeInfo {
  return {
    recordTypeId:             String(raw?.recordTypeId ?? ''),
    name:                     String(raw?.name ?? ''),
    developerName:            String(raw?.developerName ?? raw?.name ?? ''),
    available:                Boolean(raw?.available),
    master:                   Boolean(raw?.master),
    defaultRecordTypeMapping: Boolean(raw?.defaultRecordTypeMapping),
  };
}

/**
 * Devuelve los campos del sObject ya normalizados. Convenience wrapper
 * sobre describeSObject (el adapter quizás cachea el describe completo,
 * pero el wizard solo necesita los campos).
 */
export async function getFields(
  creds:       ServiceCredentials,
  sObjectName: string,
): Promise<SalesforceFieldInfo[]> {
  const desc = await describeSObject(creds, sObjectName);
  return desc.fields;
}

/**
 * Devuelve los record types disponibles para el caller. Filtra master
 * (no es un RT real, es el placeholder cuando no hay RT definidos) y
 * los no available (sin permiso de uso).
 */
export async function getRecordTypes(
  creds:       ServiceCredentials,
  sObjectName: string,
): Promise<SalesforceRecordTypeInfo[]> {
  const desc = await describeSObject(creds, sObjectName);
  return desc.recordTypeInfos.filter((r) => !r.master && r.available);
}

/**
 * Extrae los picklist values de un campo. Lanza si el field no es
 * picklist/multipicklist o no existe.
 */
export async function getPicklistValues(
  creds:       ServiceCredentials,
  sObjectName: string,
  fieldName:   string,
): Promise<SalesforcePicklistValue[]> {
  if (!fieldName) throw new Error('Salesforce getPicklistValues: fieldName is required');
  const fields = await getFields(creds, sObjectName);
  const field = fields.find((f) => f.name === fieldName);
  if (!field) {
    throw new Error(
      `Salesforce: field '${fieldName}' not found on sObject '${sObjectName}'.`,
    );
  }
  if (field.type !== 'picklist' && field.type !== 'multipicklist') {
    throw new Error(
      `Salesforce: field '${fieldName}' on '${sObjectName}' is type '${field.type}', ` +
      `not picklist/multipicklist.`,
    );
  }
  return field.picklistValues ?? [];
}
