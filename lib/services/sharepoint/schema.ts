// ═══════════════════════════════════════════════════════════════════
// lib/services/sharepoint/schema.ts — Fase 15.1
//
// Schema introspection for Microsoft SharePoint via Microsoft Graph
// API v1.0. Tres capabilities expuestas:
//
//   · listSites(creds, opts?)
//       Lista los sites accesibles tenant-wide via `/sites?search=*`.
//       Pagina via `@odata.nextLink` hasta agotar (cap 50 pages × 100
//       = 5K sites). Optional `query` para narrow del search.
//
//   · listLists(creds, siteId, opts?)
//       Lista las Lists del site. Default skipea hidden/system lists
//       (Documents library, Form Templates, etc.). Single round-trip
//       — sites típicamente <100 lists.
//
//   · getListSchema(creds, siteId, listId, opts?)
//       Devuelve list metadata + columns con tipos nativos explícitos.
//       2 round-trips: list metadata + columns. Strict typing — Graph
//       expone column type via sub-object presence (`text`, `number`,
//       `choice`, `lookup`, etc.), no hay inferencia tipo Excel.
//
// Schema source: explicit (vs Excel inferencia)
// ──────────────────────────────────────────────
// SharePoint Lists son schema-on-write con tipos enforced por la
// plataforma. `/lists/{id}/columns` devuelve cada columna con un sub-
// object que indica su tipo exclusivo: `text`, `number`, `boolean`,
// `dateTime`, `choice`, `lookup`, `personOrGroup`, `hyperlinkOrPicture`,
// `currency`, `calculated`. Sólo uno está populated por columna.
// Detection es match-by-presence con orden de prioridad:
//
//   calculated > lookup > choice > personOrGroup > hyperlinkOrPicture
//   > currency > boolean > dateTime > number > text > (fallback text)
//
// `calculated` gana sobre todos porque su `outputType` puede solapar
// con number/dateTime/text (la columna es read-only en cualquier caso).
//
// Auth: dual-token resolution (paridad Excel/Dynamics)
//   · OAuth2 (canónico) → creds.accessToken                  (Bearer)
//   · OAuth refresh     → creds.oauthTokenData.access_token  (Bearer)
//   · Plain token       → creds.token                        (fallback)
//
// Site IDs
// ────────
// SharePoint site IDs son composite con formato
// `{hostname},{site-collection-guid},{site-guid}` — opaque al adapter.
// Se pasan tal cual en URLs de Graph (con `encodeURIComponent` para
// safety; las commas se preservan porque Graph las acepta literal).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';
const SP = 'sharepoint:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface SharePointSiteInfo {
  /**
   * Composite site ID — formato `{hostname},{collection-guid},{site-guid}`.
   * Opaque al adapter; se pasa tal cual en URLs de Graph.
   */
  id:                   string;
  /** URL segment short name — ej. 'engineering'. */
  name:                 string;
  /** Localized display title — ej. 'Engineering Team'. */
  displayName:          string;
  description?:         string;
  /** SharePoint web URL — útil para deep-links UI. */
  webUrl?:              string;
  createdDateTime?:     string;
  /** ISO timestamp — sort dropdown by recently-modified. */
  lastModifiedDateTime?: string;
}

export interface SharePointListInfo {
  /** List GUID. */
  id:                   string;
  /** Internal name (URL segment). */
  name:                 string;
  /** Localized display title. */
  displayName:          string;
  description?:         string;
  webUrl?:              string;
  createdDateTime?:     string;
  lastModifiedDateTime?: string;
  /** Template type — 'genericList' | 'documentLibrary' | 'tasks' | etc. */
  template?:            string;
  /** True si es system/hidden list (Form Templates, MicroFeed, etc.). */
  hidden?:              boolean;
}

export type SharePointNativeType =
  | 'text' | 'number' | 'boolean'
  | 'date' | 'dateTime'
  | 'choice' | 'lookup'
  | 'personOrGroup' | 'hyperlink'
  | 'currency' | 'calculated';

export interface SharePointColumnInfo {
  /** Column ID (opaque). */
  id:            string;
  /**
   * Internal name — el key que va en el body POST/PATCH `{fields: {<name>: ...}}`.
   * SharePoint puede mangle spaces/special chars (e.g. 'My Column' → '_x0020_').
   */
  name:          string;
  /** Localized display title. */
  displayName:   string;
  description?:  string;
  /** True si requerido para create. */
  required:      boolean;
  /** True si platform-managed (calculated, system fields). */
  readOnly:      boolean;
  /** True si oculto en list views (system metadata). */
  hidden:        boolean;
  /** True si la list enforce uniqueness. */
  enforceUniqueValues: boolean;
  /** Detected native type. */
  inferredType:  SharePointNativeType;
  /** Namespaced — ej. 'sharepoint:choice'. */
  nativeType:    string;
  /** Type-specific options — populated según inferredType. */
  textOptions?:        { allowMultipleLines?: boolean; maxLength?: number };
  numberOptions?:      { decimalPlaces?: number; minimum?: number; maximum?: number; displayAs?: string };
  booleanOptions?:     {};
  dateTimeOptions?:    { format?: 'dateOnly' | 'dateTime'; displayAs?: string };
  choiceOptions?:      { choices: string[]; allowTextEntry?: boolean; displayAs?: string };
  lookupOptions?:      { listId?: string; columnName?: string; allowMultipleValues?: boolean; primaryLookupColumnId?: string };
  personOrGroupOptions?: { allowMultipleSelection?: boolean; chooseFromType?: string; displayAs?: string };
  hyperlinkOptions?:   { isPicture?: boolean };
  currencyOptions?:    { locale?: string };
  calculatedOptions?:  { formula?: string; format?: string; outputType?: string };
}

export interface SharePointListSchema {
  site:    { id: string };
  list:    SharePointListInfo;
  columns: SharePointColumnInfo[];
}

export interface ListSitesOptions {
  /** Search query — default `*` (todos los sites accesibles). */
  query?:    string;
  /** Page size por request — Graph cap 200, default 100. */
  pageSize?: number;
  /** Cap defensivo de páginas — default 50 (= 5K sites). */
  maxPages?: number;
}

export interface ListListsOptions {
  /** Incluir hidden/system lists. Default false (skipea Form Templates, MicroFeed, etc.). */
  includeHidden?: boolean;
  /** Page size — Graph cap 200, default 100. */
  pageSize?:      number;
  /** Cap defensivo páginas — default 20 (= 2K lists, sites grandes). */
  maxPages?:      number;
}

export interface GetListSchemaOptions {
  /**
   * Incluir read-only/system columns en el resultado. Default false
   * (skipea ContentType, Modified, Editor, etc. — el adapter los
   * añade automáticamente en handshake como systemFields).
   */
  includeSystemColumns?: boolean;
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — auth + Graph fetch
// ────────────────────────────────────────────────────────────────────

/**
 * Resuelve el bearer token desde la credential. Microsoft Graph SOLO
 * acepta Bearer auth — mismo path que Excel/Dynamics.
 */
export function getToken(creds: ServiceCredentials): string {
  return creds.accessToken
      || creds.oauthTokenData?.access_token
      || creds.token
      || '';
}

async function graphFetch(
  pathOrUrl: string,
  creds:     ServiceCredentials,
): Promise<any> {
  const token = getToken(creds);
  if (!token) throw new Error('SharePoint: missing access token');

  const url = pathOrUrl.startsWith('http')
    ? pathOrUrl
    : `${GRAPH_API}${pathOrUrl}`;

  const res = await retryFetch(url, {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type':  'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message
             || body?.error?.code
             || body?.message
             || `HTTP ${res.status}`;
    throw new Error(`SharePoint API: ${msg}`);
  }
  return body;
}

/**
 * Helper para listings paginados via `@odata.nextLink`. Cap defensivo
 * configurable — sites tenant grandes pueden tener 1K+ entries.
 */
async function graphPaginate<T>(
  initialPath: string,
  creds:       ServiceCredentials,
  maxPages:    number = 50,
): Promise<T[]> {
  const out: T[] = [];
  let next: string | undefined = initialPath;
  let page = 0;
  while (next && page < maxPages) {
    const body: any = await graphFetch(next, creds);
    const items = Array.isArray(body?.value) ? body.value : [];
    out.push(...items);
    next = typeof body?.['@odata.nextLink'] === 'string' ? body['@odata.nextLink'] : undefined;
    page++;
  }
  return out;
}

// ────────────────────────────────────────────────────────────────────
// Type translation — SharePoint column → namespaced native key
// ────────────────────────────────────────────────────────────────────

/**
 * Mapea `SharePointNativeType` a `sharepoint:<key>`. Mapeo 1:1 — los
 * tipos ya están explícitos del API, no hay collapsado defensivo.
 */
export function sharepointTypeToNativeKey(type: SharePointNativeType): string {
  return `${SP}${type}`;
}

interface ColumnDetectResult {
  type: SharePointNativeType;
  meta: any;
}

/**
 * Inspecciona el column raw object y determina su tipo nativo via
 * presencia de sub-object. Orden de prioridad: calculated wins (puede
 * tener outputType=number/dateTime/text), después tipos específicos,
 * fallback text si nada matchea.
 *
 * Graph API garantiza que sólo uno de [text, number, boolean, dateTime,
 * choice, lookup, personOrGroup, hyperlinkOrPicture, currency,
 * calculated] está populated por columna.
 */
function detectColumnType(raw: any): ColumnDetectResult {
  if (raw?.calculated && typeof raw.calculated === 'object') {
    return { type: 'calculated', meta: raw.calculated };
  }
  if (raw?.lookup && typeof raw.lookup === 'object') {
    return { type: 'lookup', meta: raw.lookup };
  }
  if (raw?.choice && typeof raw.choice === 'object') {
    return { type: 'choice', meta: raw.choice };
  }
  if (raw?.personOrGroup && typeof raw.personOrGroup === 'object') {
    return { type: 'personOrGroup', meta: raw.personOrGroup };
  }
  if (raw?.hyperlinkOrPicture && typeof raw.hyperlinkOrPicture === 'object') {
    return { type: 'hyperlink', meta: raw.hyperlinkOrPicture };
  }
  if (raw?.currency && typeof raw.currency === 'object') {
    return { type: 'currency', meta: raw.currency };
  }
  if (raw?.boolean && typeof raw.boolean === 'object') {
    return { type: 'boolean', meta: raw.boolean };
  }
  if (raw?.dateTime && typeof raw.dateTime === 'object') {
    const fmt = typeof raw.dateTime?.format === 'string' ? raw.dateTime.format : '';
    return { type: fmt === 'dateOnly' ? 'date' : 'dateTime', meta: raw.dateTime };
  }
  if (raw?.number && typeof raw.number === 'object') {
    return { type: 'number', meta: raw.number };
  }
  if (raw?.text && typeof raw.text === 'object') {
    return { type: 'text', meta: raw.text };
  }
  return { type: 'text', meta: {} };
}

// ────────────────────────────────────────────────────────────────────
// Public — listSites
// ────────────────────────────────────────────────────────────────────

/**
 * Lista los SharePoint sites accesibles via `/sites?search=<q>`. Default
 * `query='*'` (todos accesibles). Search recorre el índice de SharePoint
 * Search; tenant-wide visibility depende de los permisos del token.
 */
export async function listSites(
  creds: ServiceCredentials,
  opts?: ListSitesOptions,
): Promise<SharePointSiteInfo[]> {
  const query    = opts?.query ?? '*';
  const pageSize = Math.min(200, Math.max(1, opts?.pageSize ?? 100));
  const maxPages = opts?.maxPages ?? 50;

  const selectFields = ['id', 'name', 'displayName', 'description', 'webUrl', 'createdDateTime', 'lastModifiedDateTime'].join(',');
  const path = `/sites?search=${encodeURIComponent(query)}` +
               `&$select=${selectFields}&$top=${pageSize}`;

  const items = await graphPaginate<any>(path, creds, maxPages);
  const parsed = items.map(parseSiteInfo);

  parsed.sort((a, b) => {
    // Items with timestamps come before items without (most recent first;
    // unknown = oldest). Among timestamp-bearing items, desc by date.
    // Among timestamp-less items, asc by displayName.
    const ta = a.lastModifiedDateTime;
    const tb = b.lastModifiedDateTime;
    if (ta && tb) return tb.localeCompare(ta);
    if (ta && !tb) return -1;
    if (!ta && tb) return 1;
    return a.displayName.localeCompare(b.displayName);
  });

  return parsed;
}

function parseSiteInfo(raw: any): SharePointSiteInfo {
  return {
    id:                   String(raw?.id ?? ''),
    name:                 String(raw?.name ?? ''),
    displayName:          String(raw?.displayName ?? raw?.name ?? ''),
    description:          typeof raw?.description === 'string' ? raw.description : undefined,
    webUrl:               typeof raw?.webUrl === 'string' ? raw.webUrl : undefined,
    createdDateTime:      typeof raw?.createdDateTime === 'string' ? raw.createdDateTime : undefined,
    lastModifiedDateTime: typeof raw?.lastModifiedDateTime === 'string' ? raw.lastModifiedDateTime : undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// Public — listLists
// ────────────────────────────────────────────────────────────────────

/**
 * Lista las Lists del site. Default skipea hidden lists (Form Templates,
 * MicroFeed, IWConvertedForms, etc.) — el caller puede opt-in.
 *
 * Graph filtering por `system` flag no está disponible en `/lists` —
 * filtramos client-side con el `list.hidden` flag retornado por API.
 */
export async function listLists(
  creds:  ServiceCredentials,
  siteId: string,
  opts?:  ListListsOptions,
): Promise<SharePointListInfo[]> {
  if (!siteId) throw new Error('SharePoint listLists: siteId is required');
  const pageSize = Math.min(200, Math.max(1, opts?.pageSize ?? 100));
  const maxPages = opts?.maxPages ?? 20;

  const selectFields = ['id', 'name', 'displayName', 'description', 'webUrl', 'createdDateTime', 'lastModifiedDateTime', 'list'].join(',');
  const path = `/sites/${encodeURIComponent(siteId)}/lists` +
               `?$select=${selectFields}&$top=${pageSize}`;

  const items = await graphPaginate<any>(path, creds, maxPages);
  const parsed = items.map(parseListInfo);

  if (opts?.includeHidden) return parsed;
  return parsed.filter((l) => !l.hidden);
}

function parseListInfo(raw: any): SharePointListInfo {
  const listMeta = raw?.list && typeof raw.list === 'object' ? raw.list : {};
  return {
    id:                   String(raw?.id ?? ''),
    name:                 String(raw?.name ?? ''),
    displayName:          String(raw?.displayName ?? raw?.name ?? ''),
    description:          typeof raw?.description === 'string' ? raw.description : undefined,
    webUrl:               typeof raw?.webUrl === 'string' ? raw.webUrl : undefined,
    createdDateTime:      typeof raw?.createdDateTime === 'string' ? raw.createdDateTime : undefined,
    lastModifiedDateTime: typeof raw?.lastModifiedDateTime === 'string' ? raw.lastModifiedDateTime : undefined,
    template:             typeof listMeta?.template === 'string' ? listMeta.template : undefined,
    hidden:               typeof listMeta?.hidden === 'boolean' ? listMeta.hidden : false,
  };
}

// ────────────────────────────────────────────────────────────────────
// Public — getListSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Lee list metadata + columns con tipos nativos resueltos. 2 round-trips:
 *   1. GET /sites/{s}/lists/{l} — list metadata.
 *   2. GET /sites/{s}/lists/{l}/columns — column array con type sub-objects.
 *
 * Default filtra system/read-only columns (ContentType, Modified, Editor,
 * etc.); el caller puede opt-in via `includeSystemColumns`.
 */
export async function getListSchema(
  creds:  ServiceCredentials,
  siteId: string,
  listId: string,
  opts?:  GetListSchemaOptions,
): Promise<SharePointListSchema> {
  if (!siteId) throw new Error('SharePoint getListSchema: siteId is required');
  if (!listId) throw new Error('SharePoint getListSchema: listId is required');

  const listBase = `/sites/${encodeURIComponent(siteId)}/lists/${encodeURIComponent(listId)}`;

  const listMeta = await graphFetch(
    `${listBase}?$select=id,name,displayName,description,webUrl,createdDateTime,lastModifiedDateTime,list`,
    creds,
  );

  const columnsResp = await graphFetch(
    `${listBase}/columns`,
    creds,
  );
  const columnsRaw = Array.isArray(columnsResp?.value) ? columnsResp.value : [];

  const columns: SharePointColumnInfo[] = [];
  for (const raw of columnsRaw) {
    const parsed = parseColumnInfo(raw);
    if (!opts?.includeSystemColumns) {
      // Skip system columns: hidden + readOnly heuristic. SharePoint expone
      // ~25 system columns por defecto (ContentType, Created, Editor, etc.)
      // que rompen el list view si se exponen como mappable fields.
      if (parsed.hidden && parsed.readOnly) continue;
    }
    columns.push(parsed);
  }

  return {
    site:    { id: siteId },
    list:    parseListInfo(listMeta),
    columns,
  };
}

function parseColumnInfo(raw: any): SharePointColumnInfo {
  const detect = detectColumnType(raw);
  const out: SharePointColumnInfo = {
    id:                  String(raw?.id ?? ''),
    name:                String(raw?.name ?? ''),
    displayName:         String(raw?.displayName ?? raw?.name ?? ''),
    description:         typeof raw?.description === 'string' && raw.description ? raw.description : undefined,
    required:            Boolean(raw?.required),
    readOnly:            Boolean(raw?.readOnly),
    hidden:              Boolean(raw?.hidden),
    enforceUniqueValues: Boolean(raw?.enforceUniqueValues),
    inferredType:        detect.type,
    nativeType:          sharepointTypeToNativeKey(detect.type),
  };

  switch (detect.type) {
    case 'text':
      out.textOptions = {
        allowMultipleLines: Boolean(detect.meta?.allowMultipleLines),
        maxLength:          typeof detect.meta?.maxLength === 'number' ? detect.meta.maxLength : undefined,
      };
      break;
    case 'number':
      out.numberOptions = {
        decimalPlaces: typeof detect.meta?.decimalPlaces === 'string' ? parseDecimalPlaces(detect.meta.decimalPlaces) : (typeof detect.meta?.decimalPlaces === 'number' ? detect.meta.decimalPlaces : undefined),
        minimum:       typeof detect.meta?.minimum === 'number' ? detect.meta.minimum : undefined,
        maximum:       typeof detect.meta?.maximum === 'number' ? detect.meta.maximum : undefined,
        displayAs:     typeof detect.meta?.displayAs === 'string' ? detect.meta.displayAs : undefined,
      };
      break;
    case 'boolean':
      out.booleanOptions = {};
      break;
    case 'date':
    case 'dateTime':
      out.dateTimeOptions = {
        format:    detect.meta?.format === 'dateOnly' || detect.meta?.format === 'dateTime' ? detect.meta.format : undefined,
        displayAs: typeof detect.meta?.displayAs === 'string' ? detect.meta.displayAs : undefined,
      };
      break;
    case 'choice': {
      const choicesRaw = detect.meta?.choices;
      out.choiceOptions = {
        choices:        Array.isArray(choicesRaw) ? choicesRaw.filter((c: any) => typeof c === 'string') : [],
        allowTextEntry: Boolean(detect.meta?.allowTextEntry),
        displayAs:      typeof detect.meta?.displayAs === 'string' ? detect.meta.displayAs : undefined,
      };
      break;
    }
    case 'lookup':
      out.lookupOptions = {
        listId:                typeof detect.meta?.listId === 'string' ? detect.meta.listId : undefined,
        columnName:            typeof detect.meta?.columnName === 'string' ? detect.meta.columnName : undefined,
        allowMultipleValues:   Boolean(detect.meta?.allowMultipleValues),
        primaryLookupColumnId: typeof detect.meta?.primaryLookupColumnId === 'string' ? detect.meta.primaryLookupColumnId : undefined,
      };
      break;
    case 'personOrGroup':
      out.personOrGroupOptions = {
        allowMultipleSelection: Boolean(detect.meta?.allowMultipleSelection),
        chooseFromType:         typeof detect.meta?.chooseFromType === 'string' ? detect.meta.chooseFromType : undefined,
        displayAs:              typeof detect.meta?.displayAs === 'string' ? detect.meta.displayAs : undefined,
      };
      break;
    case 'hyperlink':
      out.hyperlinkOptions = {
        isPicture: Boolean(detect.meta?.isPicture),
      };
      break;
    case 'currency':
      out.currencyOptions = {
        locale: typeof detect.meta?.locale === 'string' ? detect.meta.locale : undefined,
      };
      break;
    case 'calculated':
      out.calculatedOptions = {
        formula:    typeof detect.meta?.formula === 'string' ? detect.meta.formula : undefined,
        format:     typeof detect.meta?.format === 'string' ? detect.meta.format : undefined,
        outputType: typeof detect.meta?.outputType === 'string' ? detect.meta.outputType : undefined,
      };
      // Calculated fields are always read-only — enforce defensively.
      out.readOnly = true;
      break;
  }

  return out;
}

/**
 * Graph devuelve `decimalPlaces` como string ('automatic' | '0' | '1' | ...
 * | '5'). Convertimos a number cuando sea numérico, undefined si 'automatic'.
 */
function parseDecimalPlaces(raw: string): number | undefined {
  if (raw === 'automatic') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}
