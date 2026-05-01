// ═══════════════════════════════════════════════════════════════════
// lib/services/hubspot/schema.ts — Fase 11.1
//
// Schema introspection for HubSpot CRM v3. Cuatro capabilities expuestas:
//
//   · listObjectTypes()
//       Lista hardcoded de los 6 supported resources (CRM core + form +
//       engagement). Custom objects en Fase 12 (decisión Fase 11.0).
//
//   · getProperties(creds, objectType, opts?)
//       Descubre el schema de propiedades de un objectType vía
//       `GET /crm/v3/properties/{plural}`. Cubre standard properties +
//       custom properties uniformemente. Single round-trip — HubSpot
//       no pagina este endpoint (típicamente <500 props per objectType).
//
//   · getPipelines(creds, objectType)
//       Solo para deal/ticket. Devuelve pipelines + stages como
//       enum-source para validateBody Fase 11.5 (warn cuando outbound
//       binding declara `dealstage` static fuera del pipeline).
//
//   · listForms(creds, opts?)
//       Solo para form:getSubmissions resource. Pagina via `after`
//       cursor (estándar v3). Filtra archived por default.
//
// Auth: dual-token resolution
//   · OAuth2     → creds.accessToken (Bearer)
//   · AppToken   → creds.appToken    (Bearer; HubSpot Private App)
//   · Legacy ApiKey → NO supported aquí (deprecated 2022-11). Migrate
//     a AppToken antes de usar handshake.
//
// Type translation
// ────────────────
// HubSpot v3 expone propiedades con `type` (data shape) + `fieldType`
// (UI hint). Mapping a `hubspot:<key>` namespacing:
//
//   string + fieldType=phonenumber → :phone
//   string + fieldType=html        → :html
//   string (other)                 → :string  (covers text, textarea, email-by-name, url-by-name)
//   number + fieldType=currency*   → :currency
//   number (other)                 → :number
//   currency_number                → :currency  (newer API name)
//   phone_number                   → :phone     (newer API name)
//   date                           → :date
//   datetime                       → :datetime
//   bool                           → :bool
//   enumeration + fieldType=checkbox     → :multipleEnums
//   enumeration + fieldType=booleancheckbox → :bool  (some bools come as enum)
//   enumeration (other)            → :enumeration
//   json                           → :json
//   object_coordinates             → :objectCoordinates
//
// Email/URL no tienen native type en HubSpot — caen a `:string`. El
// user puede override via NativeTypePicker en el wizard si conoce el
// shape semántico.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const HUBSPOT_API = 'https://api.hubapi.com';
const HS = 'hubspot:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface HubSpotObjectTypeInfo {
  /** Singular id (matches action profile resource). */
  id:    string;
  /** Plural URL segment used in CRM v3 endpoints. */
  plural: string;
  /** Display label for wizard dropdown. */
  label:  string;
}

export interface HubSpotPropertyOption {
  /** Stored value. */
  value:        string;
  /** Display label. */
  label:        string;
  /** Order in the dropdown. */
  displayOrder?: number;
}

export interface HubSpotPropertyInfo {
  /** Internal name (e.g., 'email', 'firstname', custom 'lead_score__c'). */
  name:         string;
  /** Human label (e.g., 'Email', 'First Name'). */
  label:        string;
  /** HubSpot data type (string, number, date, datetime, enumeration, bool, json, etc.). */
  type:         string;
  /** UI fieldType (text, textarea, select, radio, checkbox, booleancheckbox, phonenumber, html, currency, etc.). */
  fieldType:    string;
  /** Namespaced key — ej. 'hubspot:enumeration'. */
  nativeType:   string;
  /** Property group (UI organization — e.g., 'contactinformation'). */
  groupName?:   string;
  /** Description. */
  description?: string;
  /** Enum values (only present cuando type=enumeration). */
  options?:     HubSpotPropertyOption[];
  /** True si HubSpot computes this server-side (read-only en outbound). */
  calculated?:  boolean;
  /** True si es system-managed (createdAt, updatedAt, hubspot_owner_id, etc.). */
  hubspotDefined?: boolean;
}

export interface HubSpotPipelineStage {
  id:           string;
  label:        string;
  displayOrder?: number;
  /** Probabilidad (0-1) que un deal en este stage cierre. Solo aplica a deal. */
  metadata?:    Record<string, unknown>;
}

export interface HubSpotPipelineInfo {
  id:     string;
  label:  string;
  /** Stages ordered por displayOrder ascending. */
  stages: HubSpotPipelineStage[];
}

export interface HubSpotFormInfo {
  /** Form GUID. */
  id:         string;
  name:       string;
  /** ISO timestamp. */
  createdAt?: string;
  /** ISO timestamp. */
  updatedAt?: string;
  /** Form type (newsletter, contactlead, etc.) */
  formType?:  string;
  /** Archived flag. */
  archived?:  boolean;
}

// ────────────────────────────────────────────────────────────────────
// Object types — hardcoded list de los 6 supported resources
// ────────────────────────────────────────────────────────────────────

const OBJECT_TYPES: ReadonlyArray<HubSpotObjectTypeInfo> = [
  { id: 'contact',    plural: 'contacts',    label: 'Contact' },
  { id: 'company',    plural: 'companies',   label: 'Company' },
  { id: 'deal',       plural: 'deals',       label: 'Deal' },
  { id: 'ticket',     plural: 'tickets',     label: 'Ticket' },
  { id: 'engagement', plural: 'notes',       label: 'Engagement (Note/Call/Email/Task/Meeting)' },
  { id: 'form',       plural: 'forms',       label: 'Form (submissions only)' },
];

const OBJECT_TYPE_BY_ID = new Map<string, HubSpotObjectTypeInfo>(
  OBJECT_TYPES.map((o) => [o.id, o]),
);

export function listObjectTypes(): HubSpotObjectTypeInfo[] {
  return OBJECT_TYPES.map((o) => ({ ...o }));
}

/**
 * Convierte `objectType` singular del action profile a la URL segment
 * plural que CRM v3 usa. Engagement se mapea a `notes` por default
 * (decisión Fase 11.0 — schema baseline; engagementType específico
 * routea al endpoint correcto en Fase 11.4 executor hardening).
 */
export function objectTypeToHubspotPath(objectType: string): string {
  const info = OBJECT_TYPE_BY_ID.get(objectType);
  if (!info) {
    throw new Error(
      `HubSpot: unknown objectType '${objectType}'. Supported: ` +
      `${OBJECT_TYPES.map((o) => o.id).join(', ')}.`,
    );
  }
  return info.plural;
}

// ────────────────────────────────────────────────────────────────────
// Type translation — HubSpot type+fieldType → namespaced native key
// ────────────────────────────────────────────────────────────────────

/**
 * Mapea (type, fieldType) HubSpot a `hubspot:<key>`. Tipos desconocidos
 * caen a `:string` defensivo (HubSpot añade types nuevos ocasionalmente
 * — composite_field, calculation_*).
 */
export function hubspotTypeToNativeKey(type: string, fieldType?: string): string {
  const t  = (type ?? '').toLowerCase();
  const ft = (fieldType ?? '').toLowerCase();

  // Modern unified types (newer API)
  if (t === 'currency_number') return `${HS}currency`;
  if (t === 'phone_number')    return `${HS}phone`;

  // String family
  if (t === 'string') {
    if (ft === 'phonenumber') return `${HS}phone`;
    if (ft === 'html')        return `${HS}html`;
    return `${HS}string`;
  }

  // Number family
  if (t === 'number') {
    if (ft === 'currency' || ft === 'currencyhubspot') return `${HS}currency`;
    return `${HS}number`;
  }

  // Enumeration family
  if (t === 'enumeration') {
    if (ft === 'checkbox')        return `${HS}multipleEnums`;
    if (ft === 'booleancheckbox') return `${HS}bool`;
    return `${HS}enumeration`;
  }

  // Other types
  if (t === 'date')                return `${HS}date`;
  if (t === 'datetime')            return `${HS}datetime`;
  if (t === 'bool')                return `${HS}bool`;
  if (t === 'json')                return `${HS}json`;
  if (t === 'object_coordinates')  return `${HS}objectCoordinates`;

  // Defensive default
  return `${HS}string`;
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — auth header + retryFetch + envelope
// ────────────────────────────────────────────────────────────────────

/**
 * Resuelve el bearer token desde la credential. Soporta dos paths:
 *   · OAuth2:   creds.accessToken
 *   · AppToken: creds.appToken (Private App Token)
 * En ambos casos, HubSpot acepta `Authorization: Bearer <token>`.
 *
 * Legacy hapikey query param (deprecated 2022-11) NO soportado.
 */
export function getToken(creds: ServiceCredentials): string {
  return creds.accessToken || creds.appToken || creds.token || '';
}

async function hubspotFetch(path: string, creds: ServiceCredentials): Promise<any> {
  const url = path.startsWith('http') ? path : `${HUBSPOT_API}${path}`;
  const res = await retryFetch(url, {
    headers: {
      'Authorization': `Bearer ${getToken(creds)}`,
      'Content-Type':  'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.message || body?.error?.message || body?.error || `HTTP ${res.status}`;
    throw new Error(`HubSpot API: ${msg}`);
  }
  return body;
}

/**
 * Helper for paginated GETs vía `paging.next.after`. Cap defensivo a
 * 50 pages (= 5K items con limit=100) — más allá es un uso atípico
 * que debería hacerse via search filter.
 */
async function hubspotPaginate<T>(
  basePath:  string,
  creds:     ServiceCredentials,
  extract:   (body: any) => T[],
): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  const MAX_PAGES = 50;
  for (let page = 0; page < MAX_PAGES; page++) {
    const sep = basePath.includes('?') ? '&' : '?';
    const qs  = after ? `${sep}after=${encodeURIComponent(after)}` : '';
    const body = await hubspotFetch(`${basePath}${qs}`, creds);
    const items = extract(body) ?? [];
    out.push(...items);
    after = body?.paging?.next?.after;
    if (!after) break;
  }
  return out;
}

// ────────────────────────────────────────────────────────────────────
// Public — Properties / Pipelines / Forms
// ────────────────────────────────────────────────────────────────────

/**
 * Descubre las propiedades de un objectType. Cubre standard + custom
 * properties uniformemente — HubSpot expone ambas en el mismo endpoint.
 *
 * `includeArchived` default false — el wizard quiere properties activas.
 *
 * Engagement maps a `/crm/v3/properties/notes` por default (la baseline).
 * Si el user quiere properties específicas de calls/emails/meetings/tasks,
 * Fase 11.3 expondrá `engagementSubtype` como discovery param.
 */
export async function getProperties(
  creds:      ServiceCredentials,
  objectType: string,
  opts?: { includeArchived?: boolean },
): Promise<HubSpotPropertyInfo[]> {
  if (!objectType) return [];
  if (objectType === 'form') {
    throw new Error(
      `HubSpot: 'form' has no properties — use listForms() instead. ` +
      `Form submissions schema is per-form (Fase 11.3 will discover via ` +
      `formId).`,
    );
  }
  const plural = objectTypeToHubspotPath(objectType);
  const archived = opts?.includeArchived ? 'true' : 'false';
  const path = `/crm/v3/properties/${encodeURIComponent(plural)}?archived=${archived}`;

  const body = await hubspotFetch(path, creds);
  const results = Array.isArray(body?.results) ? body.results : [];

  return results.map(parseProperty);
}

function parseProperty(raw: any): HubSpotPropertyInfo {
  const type      = String(raw?.type ?? 'string');
  const fieldType = String(raw?.fieldType ?? 'text');
  const options   = Array.isArray(raw?.options)
    ? raw.options.map((o: any) => ({
        value:        String(o?.value ?? ''),
        label:        String(o?.label ?? o?.value ?? ''),
        displayOrder: typeof o?.displayOrder === 'number' ? o.displayOrder : undefined,
      }))
    : undefined;

  return {
    name:           String(raw?.name ?? ''),
    label:          String(raw?.label ?? raw?.name ?? ''),
    type,
    fieldType,
    nativeType:     hubspotTypeToNativeKey(type, fieldType),
    groupName:      typeof raw?.groupName === 'string' ? raw.groupName : undefined,
    description:    typeof raw?.description === 'string' ? raw.description : undefined,
    ...(options && options.length > 0 ? { options } : {}),
    calculated:     Boolean(raw?.calculated),
    hubspotDefined: Boolean(raw?.hubspotDefined),
  };
}

/**
 * Devuelve los pipelines + stages de deal/ticket. Otros objectTypes
 * no tienen pipelines — `getPipelines('contact')` lanza un error.
 *
 * Useful para validateBody Fase 11.5 (warn cuando outbound binding
 * declara `dealstage` static que no existe en ningún pipeline, o
 * cuando el stage no pertenece al pipeline declarado).
 */
export async function getPipelines(
  creds:      ServiceCredentials,
  objectType: string,
): Promise<HubSpotPipelineInfo[]> {
  if (objectType !== 'deal' && objectType !== 'ticket') {
    throw new Error(
      `HubSpot getPipelines: only 'deal' and 'ticket' have pipelines, got '${objectType}'.`,
    );
  }
  const plural = objectTypeToHubspotPath(objectType);
  const path = `/crm/v3/pipelines/${encodeURIComponent(plural)}`;

  const body = await hubspotFetch(path, creds);
  const results = Array.isArray(body?.results) ? body.results : [];

  return results.map((p: any): HubSpotPipelineInfo => {
    const rawStages = Array.isArray(p?.stages) ? p.stages : [];
    const stages = rawStages
      .map((s: any): HubSpotPipelineStage => ({
        id:           String(s?.id ?? ''),
        label:        String(s?.label ?? s?.id ?? ''),
        displayOrder: typeof s?.displayOrder === 'number' ? s.displayOrder : undefined,
        metadata:     s?.metadata && typeof s.metadata === 'object'
                       ? s.metadata as Record<string, unknown>
                       : undefined,
      }))
      .sort((a: HubSpotPipelineStage, b: HubSpotPipelineStage) =>
        (a.displayOrder ?? 0) - (b.displayOrder ?? 0));

    return {
      id:    String(p?.id ?? ''),
      label: String(p?.label ?? p?.id ?? ''),
      stages,
    };
  });
}

/**
 * Lista los forms del portal. Pagina via `paging.next.after` cursor.
 * Default excludes archived; opt-in con `includeArchived=true`.
 *
 * Used por el form:getSubmissions resource (locator `formId`).
 */
export async function listForms(
  creds: ServiceCredentials,
  opts?: { includeArchived?: boolean; pageSize?: number },
): Promise<HubSpotFormInfo[]> {
  const archived = opts?.includeArchived ? 'true' : 'false';
  const limit = Math.min(100, Math.max(1, opts?.pageSize ?? 100));
  const basePath = `/marketing/v3/forms?archived=${archived}&limit=${limit}`;

  return hubspotPaginate<HubSpotFormInfo>(basePath, creds, (body) =>
    (body?.results ?? []).map((f: any): HubSpotFormInfo => ({
      id:        String(f?.id ?? ''),
      name:      String(f?.name ?? f?.id ?? ''),
      createdAt: typeof f?.createdAt === 'string' ? f.createdAt : undefined,
      updatedAt: typeof f?.updatedAt === 'string' ? f.updatedAt : undefined,
      formType:  typeof f?.formType  === 'string' ? f.formType  : undefined,
      archived:  Boolean(f?.archived),
    })),
  );
}
