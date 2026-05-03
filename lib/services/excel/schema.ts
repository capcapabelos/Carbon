// ═══════════════════════════════════════════════════════════════════
// lib/services/excel/schema.ts — Fase 14.1
//
// Schema introspection for Microsoft Excel via Microsoft Graph API
// v1.0. Cuatro capabilities expuestas (Tables-only baseline):
//
//   · listWorkbooks(creds, opts?)
//       Lista los .xlsx workbooks accesibles via `/me/drive` (default)
//       o un drive específico (`/drives/{driveId}` para SharePoint).
//       Pagina via `@odata.nextLink` hasta agotar (cap 50 pages × 100 = 5K).
//       Post-filter por `endswith(name, '.xlsx')` defensivo.
//
//   · listWorksheets(creds, workbookId, opts?)
//       Lista las pestañas de un workbook. Single round-trip — workbooks
//       típicamente <30 sheets.
//
//   · listTables(creds, workbookId, opts?)
//       Lista los Excel Tables del workbook. Optional `worksheetId`
//       filter scope.
//
//   · getTableSchema(creds, workbookId, tableNameOrId, opts?)
//       Devuelve table metadata + columns con sample-based type inference.
//       3 round-trips: meta + range (values+formulas+numberFormat) +
//       columns. La inference es strict all-or-nothing (default a `:string`
//       cuando hay mixed types) — paralelo al patrón de Sheets Fase 10.
//
// Tables vs Ranges scope (Fase 14.0 decision)
// ────────────────────────────────────────────
// Esta capa cubre SOLO Tables (Excel structured tables — `Insert > Table`).
// Tables tienen schema explícito (columns array), identity natural
// (rowIndex), y son el subset de mayor calidad del corpus enterprise.
//
// Ranges (schema-less rows + headers row inferred) → Fase 15. Cuando
// llegue, expondrá `getRangeSchema()` paralelo a `googleSheets/schema.ts`.
//
// Auth: dual-token resolution
//   · OAuth2 (canónico) → creds.accessToken                  (Bearer)
//   · OAuth refresh     → creds.oauthTokenData.access_token  (Bearer)
//   · Plain token       → creds.token                        (fallback)
//
// Drive boundary
// ──────────────
// Default: `/me/drive` (OneDrive personal/business del user autenticado).
// Override: `opts.driveId` → `/drives/{driveId}` (SharePoint Document
// Libraries, Teams files). El locator API route Fase 14.2 expondrá
// listing de drives accesibles si hace falta.
//
// Type inference (Tables)
// ───────────────────────
// Per column, sample N data rows (skip header row si showHeaders=true).
// Tally types con strict all-or-nothing:
//
//   formula (string en formulas[][] que arranca con `=`) → :formula  (read-only)
//   error (#REF!|#NAME?|#VALUE!|#DIV/0!|#N/A|#NULL!|#NUM!) → :error  (read-only)
//   typeof number + numberFormat con [$€£¥₹] o "currency"   → :currency
//   typeof number + numberFormat con %                       → :percent
//   typeof number + numberFormat con date/time tokens        → :date | :datetime
//   typeof number (otro)                                     → :number
//   typeof boolean                                           → :boolean
//   typeof string + ISO date (YYYY-MM-DD)                    → :date
//   typeof string + ISO datetime (YYYY-MM-DDTHH:MM)          → :datetime
//   typeof string (otro)                                     → :string
//
// Mixed types per column → `:string` defensive default. Empty column
// (todos null/'') → `:string` con `observedCount=0`.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const GRAPH_API = 'https://graph.microsoft.com/v1.0';
const XL = 'excel:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface ExcelWorkbookInfo {
  /** DriveItem ID — opaque string usado en `/drives/{X}/items/{id}/workbook/...`. */
  id:                   string;
  /** File name with extension — siempre `.xlsx`. */
  name:                 string;
  /** Optional ID of the parent drive (SharePoint, OneDrive). */
  driveId?:             string;
  /** Web URL para abrir en Excel Online (opt — útil para deep-links UI). */
  webUrl?:              string;
  /** File size in bytes. */
  size?:                number;
  /** ISO timestamp — útil para sort dropdown by recently-modified. */
  lastModifiedDateTime?: string;
}

export interface ExcelWorksheetInfo {
  /** Worksheet ID (opaque GUID-like, formato `{<guid>}`). */
  id:         string;
  /** Tab title visible al user. */
  name:       string;
  /** 0-indexed position en la tab bar. */
  position:   number;
  visibility: 'Visible' | 'Hidden' | 'VeryHidden';
}

export interface ExcelTableInfo {
  /** Table ID (opaque). */
  id:           string;
  /** Table name (API-friendly, asignado por Excel; el user puede renombrar). */
  name:         string;
  showHeaders:  boolean;
  showTotals:   boolean;
  /**
   * Worksheet ID que contiene esta table — populated cuando se descubre
   * via worksheet-scoped listing. Sin scope (workbook-wide), undefined.
   */
  worksheetId?: string;
}

export type ExcelInferredType =
  | 'string' | 'number' | 'boolean'
  | 'date' | 'datetime'
  | 'currency' | 'percent'
  | 'formula' | 'error'
  | 'mixed' | 'empty';

export interface ExcelColumnInfo {
  /** Column ID (opaque, asignado por Excel). */
  id:            string;
  /** Header text — el name visible en la primera fila de la table. */
  name:          string;
  /** 0-indexed column position dentro de la table. */
  index:         number;
  /** Tipo inferred del sample. */
  inferredType:  ExcelInferredType;
  /** Namespaced — ej. 'excel:string'. */
  nativeType:    string;
  /**
   * Cuántos sampled values matched el inferred type. Pista de coverage:
   * `0` = todos null/empty, default a string. `N` ≥ 1 = tipo confiable.
   */
  observedCount: number;
}

export interface ExcelTableSchema {
  workbook:     { id: string; driveId?: string };
  table:        ExcelTableInfo;
  /** Range address de la table — ej. 'Sheet1!A1:D100'. */
  rangeAddress?: string;
  columns:      ExcelColumnInfo[];
  /** Total filas de la table (incluye header si showHeaders=true). */
  rowCount?:    number;
}

export interface ListWorkbooksOptions {
  /** Drive ID — default `/me/drive`. Override para SharePoint/Teams. */
  driveId?:  string;
  /** Page size por request — Graph cap 200, default 100. */
  pageSize?: number;
  /** Cap defensivo de páginas — default 50 (= 5K workbooks). */
  maxPages?: number;
}

export interface GetTableSchemaOptions {
  driveId?:    string;
  /** Filas a samplear para type inference. Default 20. */
  sampleSize?: number;
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing — auth + Graph fetch
// ────────────────────────────────────────────────────────────────────

/**
 * Resuelve el bearer token desde la credential. Microsoft Graph SOLO
 * acepta Bearer auth — mismo path que Dynamics.
 *
 * Dual auth en Excel credentials (oauthApp client_credentials O
 * accessToken paste manual) — el token llega en `accessToken` en ambos
 * casos a este punto (el credential resolver upstream maneja el token
 * exchange si es client_credentials).
 */
export function getToken(creds: ServiceCredentials): string {
  return creds.accessToken
      || creds.oauthTokenData?.access_token
      || creds.token
      || '';
}

/**
 * Resuelve el path base del drive. Default `/me/drive` (OneDrive del
 * user autenticado); override `/drives/{driveId}` para SharePoint
 * Document Libraries o Teams files.
 */
function buildDrivePath(driveId?: string): string {
  return driveId
    ? `/drives/${encodeURIComponent(driveId)}`
    : '/me/drive';
}

async function graphFetch(
  pathOrUrl: string,
  creds:     ServiceCredentials,
): Promise<any> {
  const token = getToken(creds);
  if (!token) throw new Error('Excel: missing access token');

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
    throw new Error(`Excel API: ${msg}`);
  }
  return body;
}

/**
 * Helper para listings paginados via `@odata.nextLink`. Cap defensivo
 * a 50 pages — más allá es atypical para listings de workbooks/sheets/
 * tables (orgs >5K workbooks deberían filtrar con search/folder).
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
// Type translation — Excel → namespaced native key
// ────────────────────────────────────────────────────────────────────

/**
 * Mapea `ExcelInferredType` a `excel:<key>`. Tipos `mixed`/`empty` caen
 * a `:string` defensive default (el user puede override el nativeType
 * via NativeTypePicker en el wizard si conoce el shape mejor).
 */
export function excelInferredTypeToNativeKey(type: ExcelInferredType): string {
  switch (type) {
    case 'string':   return `${XL}string`;
    case 'number':   return `${XL}number`;
    case 'boolean':  return `${XL}boolean`;
    case 'date':     return `${XL}date`;
    case 'datetime': return `${XL}datetime`;
    case 'currency': return `${XL}currency`;
    case 'percent':  return `${XL}percent`;
    case 'formula':  return `${XL}formula`;
    case 'error':    return `${XL}error`;
    case 'empty':
    case 'mixed':
    default:         return `${XL}string`;
  }
}

// ────────────────────────────────────────────────────────────────────
// Public — listWorkbooks
// ────────────────────────────────────────────────────────────────────

/**
 * Lista los .xlsx workbooks accesibles. Usa `/<drive>/root/search(q='.xlsx')`
 * que recorre recursivamente desde root del drive (incluye sub-folders).
 *
 * Post-filter `endswith(name, '.xlsx')` defensivo — search puede matchear
 * por content text (poco común para `.xlsx` pero posible) o nombres con
 * `.xlsx` en mid-string (`old.xlsx.bak`).
 */
export async function listWorkbooks(
  creds: ServiceCredentials,
  opts?: ListWorkbooksOptions,
): Promise<ExcelWorkbookInfo[]> {
  const driveBase = buildDrivePath(opts?.driveId);
  const pageSize = Math.min(200, Math.max(1, opts?.pageSize ?? 100));
  const maxPages = opts?.maxPages ?? 50;

  // $select limita el payload — sin esto Graph devuelve ~30 campos por item.
  const selectFields = ['id', 'name', 'webUrl', 'size', 'lastModifiedDateTime', 'parentReference'].join(',');
  const path = `${driveBase}/root/search(q='.xlsx')` +
               `?$select=${selectFields}&$top=${pageSize}`;

  const items = await graphPaginate<any>(path, creds, maxPages);

  const filtered: ExcelWorkbookInfo[] = [];
  for (const item of items) {
    if (typeof item?.name !== 'string') continue;
    if (!item.name.toLowerCase().endsWith('.xlsx')) continue;
    filtered.push(parseWorkbookInfo(item, opts?.driveId));
  }

  filtered.sort((a, b) => {
    // Sort by lastModifiedDateTime desc (most recent first), fallback name asc.
    if (a.lastModifiedDateTime && b.lastModifiedDateTime) {
      return b.lastModifiedDateTime.localeCompare(a.lastModifiedDateTime);
    }
    return a.name.localeCompare(b.name);
  });

  return filtered;
}

function parseWorkbookInfo(raw: any, fallbackDriveId?: string): ExcelWorkbookInfo {
  const driveId = typeof raw?.parentReference?.driveId === 'string'
    ? raw.parentReference.driveId
    : fallbackDriveId;
  return {
    id:                   String(raw?.id ?? ''),
    name:                 String(raw?.name ?? ''),
    ...(driveId ? { driveId } : {}),
    webUrl:               typeof raw?.webUrl === 'string' ? raw.webUrl : undefined,
    size:                 typeof raw?.size === 'number' ? raw.size : undefined,
    lastModifiedDateTime: typeof raw?.lastModifiedDateTime === 'string' ? raw.lastModifiedDateTime : undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// Public — listWorksheets
// ────────────────────────────────────────────────────────────────────

export async function listWorksheets(
  creds:      ServiceCredentials,
  workbookId: string,
  opts?:      { driveId?: string },
): Promise<ExcelWorksheetInfo[]> {
  if (!workbookId) throw new Error('Excel listWorksheets: workbookId is required');
  const driveBase = buildDrivePath(opts?.driveId);
  const path = `${driveBase}/items/${encodeURIComponent(workbookId)}/workbook/worksheets` +
               `?$select=id,name,position,visibility`;

  const body = await graphFetch(path, creds);
  const raw = Array.isArray(body?.value) ? body.value : [];

  return raw
    .map(parseWorksheetInfo)
    .sort((a: ExcelWorksheetInfo, b: ExcelWorksheetInfo) => a.position - b.position);
}

function parseWorksheetInfo(raw: any): ExcelWorksheetInfo {
  const visRaw = typeof raw?.visibility === 'string' ? raw.visibility : 'Visible';
  const visibility: ExcelWorksheetInfo['visibility'] =
    visRaw === 'Hidden' || visRaw === 'VeryHidden' ? visRaw : 'Visible';
  return {
    id:         String(raw?.id ?? ''),
    name:       String(raw?.name ?? ''),
    position:   typeof raw?.position === 'number' ? raw.position : 0,
    visibility,
  };
}

// ────────────────────────────────────────────────────────────────────
// Public — listTables
// ────────────────────────────────────────────────────────────────────

/**
 * Lista los Excel Tables del workbook. Default workbook-wide; opt
 * `worksheetId` filtra al scope de una pestaña específica.
 */
export async function listTables(
  creds:      ServiceCredentials,
  workbookId: string,
  opts?:      { driveId?: string; worksheetId?: string },
): Promise<ExcelTableInfo[]> {
  if (!workbookId) throw new Error('Excel listTables: workbookId is required');
  const driveBase = buildDrivePath(opts?.driveId);
  const scopePath = opts?.worksheetId
    ? `/workbook/worksheets/${encodeURIComponent(opts.worksheetId)}/tables`
    : `/workbook/tables`;
  const path = `${driveBase}/items/${encodeURIComponent(workbookId)}${scopePath}` +
               `?$select=id,name,showHeaders,showTotals`;

  const body = await graphFetch(path, creds);
  const raw = Array.isArray(body?.value) ? body.value : [];

  return raw.map((t: any) => parseTableInfo(t, opts?.worksheetId));
}

function parseTableInfo(raw: any, worksheetId?: string): ExcelTableInfo {
  return {
    id:          String(raw?.id ?? ''),
    name:        String(raw?.name ?? ''),
    showHeaders: raw?.showHeaders !== false,
    showTotals:  Boolean(raw?.showTotals),
    ...(worksheetId ? { worksheetId } : {}),
  };
}

// ────────────────────────────────────────────────────────────────────
// Public — getTableSchema
// ────────────────────────────────────────────────────────────────────

/**
 * Lee table metadata + columns + sample-based type inference. 3 round-trips:
 *   1. GET /tables/{id} — metadata (showHeaders, showTotals).
 *   2. GET /tables/{id}/range?$select=values,numberFormat,formulas,address
 *      — sample data + format hints + formula detection en una sola call.
 *   3. GET /tables/{id}/columns?$select=id,name,index — column array.
 *
 * Type inference per column: skip header row si showHeaders=true, samplea
 * primeras N data rows (default 20). Strict all-or-nothing: si hay mixed
 * types, default a `:string` (defensivo — paralelo Sheets Fase 10).
 */
export async function getTableSchema(
  creds:        ServiceCredentials,
  workbookId:   string,
  tableNameOrId: string,
  opts?:        GetTableSchemaOptions,
): Promise<ExcelTableSchema> {
  if (!workbookId)    throw new Error('Excel getTableSchema: workbookId is required');
  if (!tableNameOrId) throw new Error('Excel getTableSchema: tableNameOrId is required');

  const sampleSize = Math.max(1, opts?.sampleSize ?? 20);
  const driveBase = buildDrivePath(opts?.driveId);
  const tableBase = `${driveBase}/items/${encodeURIComponent(workbookId)}` +
                    `/workbook/tables/${encodeURIComponent(tableNameOrId)}`;

  // 1. Table metadata
  const tableMeta = await graphFetch(
    `${tableBase}?$select=id,name,showHeaders,showTotals`,
    creds,
  );

  // 2. Range with values + numberFormat + formulas (single round-trip).
  //    `$select=values,numberFormat,formulas,address,rowCount` da todo lo
  //    necesario para inference.
  const range = await graphFetch(
    `${tableBase}/range?$select=values,numberFormat,formulas,address,rowCount`,
    creds,
  );

  // 3. Columns metadata (id + name + index).
  const columnsResp = await graphFetch(
    `${tableBase}/columns?$select=id,name,index`,
    creds,
  );
  const columnsRaw = Array.isArray(columnsResp?.value) ? columnsResp.value : [];

  const showHeaders: boolean = tableMeta?.showHeaders !== false;
  const values: any[][]      = Array.isArray(range?.values)       ? range.values       : [];
  const numberFmt: string[][] = Array.isArray(range?.numberFormat) ? range.numberFormat : [];
  const formulas: any[][]    = Array.isArray(range?.formulas)     ? range.formulas     : [];

  // Skip header row when sampling — Tables con showHeaders=true tienen la
  // header text en row 0, data desde row 1.
  const dataStart = showHeaders ? 1 : 0;
  const dataEnd   = Math.min(values.length, dataStart + sampleSize);
  const sampledValues  = values.slice(dataStart, dataEnd);
  const sampledFormats = numberFmt.slice(dataStart, dataEnd);
  const sampledFormulas = formulas.slice(dataStart, dataEnd);

  const columns: ExcelColumnInfo[] = columnsRaw.map((c: any): ExcelColumnInfo => {
    const idx = typeof c?.index === 'number' ? c.index : 0;
    const colVals    = sampledValues.map((row)  => row?.[idx]);
    const colFormats = sampledFormats.map((row) => typeof row?.[idx] === 'string' ? row[idx] : '');
    const colForms   = sampledFormulas.map((row) => row?.[idx]);
    const inferred = inferColumnType(colVals, colFormats, colForms);
    return {
      id:            String(c?.id ?? ''),
      name:          String(c?.name ?? ''),
      index:         idx,
      inferredType:  inferred.type,
      nativeType:    excelInferredTypeToNativeKey(inferred.type),
      observedCount: inferred.observed,
    };
  });

  return {
    workbook:     { id: workbookId, ...(opts?.driveId ? { driveId: opts.driveId } : {}) },
    table:        parseTableInfo(tableMeta),
    rangeAddress: typeof range?.address === 'string' ? range.address : undefined,
    columns,
    rowCount:     typeof range?.rowCount === 'number' ? range.rowCount : undefined,
  };
}

// ────────────────────────────────────────────────────────────────────
// Type inference (strict all-or-nothing)
// ────────────────────────────────────────────────────────────────────

const EXCEL_ERROR_PATTERN = /^#(?:REF|NAME|VALUE|DIV\/0|N\/A|NULL|NUM)[!?]?$/;
const ISO_DATE_PATTERN     = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2}T/;
const CURRENCY_FORMAT      = /[$€£¥₹]/;
const DATE_FORMAT_TOKENS   = /y{1,4}|m{1,4}|d{1,4}/i;
const TIME_FORMAT_TOKENS   = /h{1,2}|s{1,2}|am\/pm/i;

/**
 * Infiere el tipo de una columna a partir de N samples paralelos:
 * `values[i]` (raw cell value), `formats[i]` (numberFormat string),
 * `formulas[i]` (formula source si la cell es una fórmula).
 *
 * Strict: todos los non-empty values deben matchear un único type para
 * promote. Si hay mixed → `:string` defensive default.
 */
function inferColumnType(
  values:   unknown[],
  formats:  string[],
  formulas: unknown[],
): { type: ExcelInferredType; observed: number } {
  const counts: Partial<Record<ExcelInferredType, number>> = {};
  let nonEmpty = 0;

  for (let i = 0; i < values.length; i++) {
    const v   = values[i];
    const fmt = formats[i] ?? '';
    const formula = formulas[i];

    // Empty cell — skip
    if (v === null || v === undefined || v === '') continue;
    nonEmpty++;

    // Formula detection — wins over value type (formulas son read-only)
    if (typeof formula === 'string' && formula.startsWith('=')) {
      counts.formula = (counts.formula ?? 0) + 1;
      continue;
    }

    // Excel error strings
    if (typeof v === 'string' && EXCEL_ERROR_PATTERN.test(v)) {
      counts.error = (counts.error ?? 0) + 1;
      continue;
    }

    // Boolean
    if (typeof v === 'boolean') {
      counts.boolean = (counts.boolean ?? 0) + 1;
      continue;
    }

    // Number — refine via numberFormat
    if (typeof v === 'number') {
      if (CURRENCY_FORMAT.test(fmt)) {
        counts.currency = (counts.currency ?? 0) + 1;
      } else if (fmt.includes('%')) {
        counts.percent = (counts.percent ?? 0) + 1;
      } else if (DATE_FORMAT_TOKENS.test(fmt)) {
        // Has time tokens? → datetime; else date
        if (TIME_FORMAT_TOKENS.test(fmt)) {
          counts.datetime = (counts.datetime ?? 0) + 1;
        } else {
          counts.date = (counts.date ?? 0) + 1;
        }
      } else {
        counts.number = (counts.number ?? 0) + 1;
      }
      continue;
    }

    // String — refine via ISO date pattern
    if (typeof v === 'string') {
      if (ISO_DATETIME_PATTERN.test(v)) {
        counts.datetime = (counts.datetime ?? 0) + 1;
      } else if (ISO_DATE_PATTERN.test(v)) {
        counts.date = (counts.date ?? 0) + 1;
      } else {
        counts.string = (counts.string ?? 0) + 1;
      }
      continue;
    }

    // Object / array / other — fall to string
    counts.string = (counts.string ?? 0) + 1;
  }

  if (nonEmpty === 0) return { type: 'empty', observed: 0 };

  const types = Object.keys(counts) as ExcelInferredType[];
  if (types.length === 1) {
    const t = types[0]!;
    return { type: t, observed: counts[t]! };
  }

  // Mixed — defensive fallback
  return { type: 'mixed', observed: nonEmpty };
}
