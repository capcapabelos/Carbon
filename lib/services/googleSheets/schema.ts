// ═══════════════════════════════════════════════════════════════════
// lib/services/googleSheets/schema.ts — Fase 10.1
//
// Schema introspection for Google Sheets. Tres capabilities expuestas:
//
//   · listSpreadsheets(creds)
//       Lista todos los Sheets accesibles al user vía Drive API.
//       Pagina con `nextPageToken` hasta agotar (cap 50 pages × 100 = 5K).
//
//   · listSheets(creds, spreadsheetId)
//       Lista los sheets (tabs) de un spreadsheet — devuelve `sheetId`
//       (numérico, único dentro del spreadsheet), `title`, `rowCount`,
//       `columnCount`, `type`. Single round-trip vía Sheets API.
//
//   · getSheetSchema(creds, spreadsheetId, sheetTitle, opts?)
//       Lee headers + sample rows con `valueRenderOption=UNFORMATTED_VALUE`
//       + `dateTimeRenderOption=FORMATTED_STRING`. Infiere `nativeType`
//       por columna desde el typeof de los valores observados (strict
//       all-or-nothing — defensivo contra silent coercion).
//
// Sheets es schema-less por design — no hay "field types" autoritativos.
// La inferencia es best-effort: si una columna tiene valores mezclados
// (ej. unas filas con string, otras con number), default a `:string`.
// El user puede override el nativeType del binding via NativeTypePicker
// del wizard si conoce el shape mejor que la heurística.
//
// Type inference convention
// ─────────────────────────
//   typeof === 'number'     → googlesheets:number
//   typeof === 'boolean'    → googlesheets:boolean
//   typeof === 'string' AND ISO date pattern → googlesheets:date
//   typeof === 'string' (otro)               → googlesheets:string
//   mixed types per column                    → googlesheets:string (default)
//
// ISO date detection covers `YYYY-MM-DD` y `YYYY-MM-DDTHH:MM:SS[.SSS][Z|±HH:MM]`.
// Locale-formatted dates (4/27/2026, 27/04/2026) caen a `:string` —
// el user agrega un `parse_date` transform en el binding source.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '../credentials';
import { retryFetch } from '@/lib/executors/utils/rate-limit';

const DRIVE_API  = 'https://www.googleapis.com/drive/v3';
const SHEETS_API = 'https://sheets.googleapis.com/v4';
const GS         = 'googlesheets:';

// ────────────────────────────────────────────────────────────────────
// Public types
// ────────────────────────────────────────────────────────────────────

export interface GoogleSheetsSpreadsheetInfo {
  /** Drive file id — opaque string usado como path param en Sheets API. */
  id:           string;
  name:         string;
  /** ISO timestamp — útil para ordenar el dropdown por recently-modified. */
  modifiedTime?: string;
}

export interface GoogleSheetsSheetInfo {
  /** Numeric sheetId — único dentro del spreadsheet (lo asigna Sheets API). */
  id:          number;
  /** Display title — el que el user ve en la pestaña inferior de Sheets. */
  title:       string;
  /** Aproximado del rowCount; útil para warning de "tabla grande". */
  rowCount?:   number;
  columnCount?: number;
  /** GRID (normal) / OBJECT (charts/forms inside spreadsheet) / UNKNOWN. */
  type:        'GRID' | 'OBJECT' | 'UNKNOWN';
}

export interface GoogleSheetsFieldInfo {
  /** Header text (de la fila configurada como headerRow). */
  name:          string;
  /** 0-indexed column position dentro del sheet. */
  position:      number;
  /** Namespaced — ej. 'googlesheets:number'. */
  nativeType:    string;
  /**
   * Cuántos sampled values matched el inferred type. Pista de coverage:
   * `0` = todos null/empty (default a string), `N` = tipo confiable.
   */
  observedCount: number;
}

export interface GoogleSheetsSheetSchema {
  spreadsheet:  { id: string; name?: string };
  sheet:        {
    id:           number;
    title:        string;
    rowCount?:    number;
    columnCount?: number;
  };
  /** 1-indexed — fila usada como headers. */
  headerRow:    number;
  fields:       GoogleSheetsFieldInfo[];
}

// ────────────────────────────────────────────────────────────────────
// HTTP plumbing
// ────────────────────────────────────────────────────────────────────

function getToken(creds: ServiceCredentials): string {
  return creds.accessToken || creds.token || '';
}

async function googleFetch(url: string, creds: ServiceCredentials): Promise<any> {
  const res = await retryFetch(url, {
    headers: {
      'Authorization': `Bearer ${getToken(creds)}`,
      'Content-Type':  'application/json',
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || body?.error?.status || `HTTP ${res.status}`;
    throw new Error(`Google API: ${msg}`);
  }
  return body;
}

// ────────────────────────────────────────────────────────────────────
// A1 sheet title escaping
// ────────────────────────────────────────────────────────────────────

/**
 * Wraps un sheet title en single quotes para A1 notation cuando es
 * necesario. Convención de la API:
 *   · Title alphanumeric simple (`Sheet1`, `Data`) → no quotes.
 *   · Cualquier otra cosa (espacios, símbolos, leading digit, etc.)
 *     → wrapped in single quotes; embedded `'` se escapa duplicándose.
 *
 * Ejemplos:
 *   quoteSheetTitle('Sheet1')        → 'Sheet1'        (no quotes)
 *   quoteSheetTitle('My Data')       → "'My Data'"
 *   quoteSheetTitle("Steve's data")  → "'Steve''s data'"
 *   quoteSheetTitle('2026')          → "'2026'"
 */
export function quoteSheetTitle(title: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(title)) return title;
  return `'${title.replace(/'/g, "''")}'`;
}

// ────────────────────────────────────────────────────────────────────
// Type inference
// ────────────────────────────────────────────────────────────────────

const ISO_DATE_REGEX =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;

/**
 * Infiere el nativeType de una columna desde los valores sampled.
 *
 * Estrategia: strict all-or-nothing. Si TODOS los valores no-null son
 * del mismo tipo, ese gana. Si hay mezcla, default a `:string` (el
 * binding se puede override via NativeTypePicker en el wizard).
 *
 * Ignora valores null/undefined/'' — son celdas vacías, no ofrecen señal.
 *
 * Devuelve `observedCount` = # de valores no-null sampled (no necesariamente
 * matched, pero relevante para confidence display en el UI).
 */
export function inferNativeType(samples: unknown[]): {
  nativeType:    string;
  observedCount: number;
} {
  const nonNull = samples.filter(
    (v) => v !== null && v !== undefined && v !== '',
  );
  if (nonNull.length === 0) {
    return { nativeType: `${GS}string`, observedCount: 0 };
  }

  let numCount = 0, boolCount = 0, dateCount = 0, stringCount = 0;
  for (const v of nonNull) {
    if (typeof v === 'number')  { numCount++;  continue; }
    if (typeof v === 'boolean') { boolCount++; continue; }
    if (typeof v === 'string') {
      if (ISO_DATE_REGEX.test(v)) dateCount++;
      else                        stringCount++;
      continue;
    }
    // object / array fallback to string class (rare — Sheets cells son atómicos).
    stringCount++;
  }

  const total = nonNull.length;
  if (numCount  === total) return { nativeType: `${GS}number`,  observedCount: total };
  if (boolCount === total) return { nativeType: `${GS}boolean`, observedCount: total };
  if (dateCount === total) return { nativeType: `${GS}date`,    observedCount: total };
  // Mixed → string (defensive default).
  return { nativeType: `${GS}string`, observedCount: total };
}

// ────────────────────────────────────────────────────────────────────
// Public helpers — Spreadsheets / Sheets / Schema
// ────────────────────────────────────────────────────────────────────

/**
 * Lista todos los spreadsheets accesibles al user vía Drive API. Filtra
 * por mimeType (solo Sheets, no Docs/Drawings) y excluye trashed. Ordena
 * por modifiedTime DESC — el dropdown muestra los más recientes primero.
 */
export async function listSpreadsheets(
  creds: ServiceCredentials,
  opts?: { pageSize?: number },
): Promise<GoogleSheetsSpreadsheetInfo[]> {
  const out: GoogleSheetsSpreadsheetInfo[] = [];
  const pageSize = Math.min(1000, Math.max(1, opts?.pageSize ?? 100));
  const MAX_PAGES = 50;

  let pageToken: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const qs = new URLSearchParams({
      q:       "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
      fields:  'nextPageToken,files(id,name,modifiedTime)',
      orderBy: 'modifiedTime desc',
      pageSize: String(pageSize),
    });
    if (pageToken) qs.set('pageToken', pageToken);

    const body = await googleFetch(`${DRIVE_API}/files?${qs.toString()}`, creds);
    const files = body.files ?? [];
    for (const f of files) {
      out.push({
        id:           f.id,
        name:         f.name,
        modifiedTime: f.modifiedTime,
      });
    }
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

/**
 * Lista los sheets (tabs) dentro de un spreadsheet. Single round-trip
 * vía Sheets API con `fields` mask para minimizar payload.
 */
export async function listSheets(
  creds:         ServiceCredentials,
  spreadsheetId: string,
): Promise<GoogleSheetsSheetInfo[]> {
  if (!spreadsheetId) return [];

  const url =
    `${SHEETS_API}/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `?fields=sheets.properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount))`;
  const body = await googleFetch(url, creds);

  return (body.sheets ?? []).map((s: any) => ({
    id:          typeof s?.properties?.sheetId === 'number' ? s.properties.sheetId : 0,
    title:       String(s?.properties?.title ?? ''),
    rowCount:    s?.properties?.gridProperties?.rowCount,
    columnCount: s?.properties?.gridProperties?.columnCount,
    type:        normalizeSheetType(s?.properties?.sheetType),
  }));
}

function normalizeSheetType(raw: unknown): GoogleSheetsSheetInfo['type'] {
  if (typeof raw !== 'string') return 'UNKNOWN';
  const upper = raw.toUpperCase();
  if (upper === 'GRID' || upper === 'OBJECT') return upper;
  return 'UNKNOWN';
}

/**
 * Devuelve el schema inferido de un sheet — headers + nativeType por
 * columna. Lee `headerRow` + `sampleRows` filas con UNFORMATTED_VALUE
 * (devuelve native JS types) + FORMATTED_STRING para dates (ISO-detectable).
 *
 * Defaults:
 *   headerRow  = 1
 *   sampleRows = 20  (clamped a [1, 200])
 *
 * Sheet vacío → fields[] = []. Header row vacío → fields[] = []. Mixed
 * type column → `googlesheets:string` (default defensivo).
 *
 * Sheet no encontrado en el spreadsheet → throws.
 */
export async function getSheetSchema(
  creds:         ServiceCredentials,
  spreadsheetId: string,
  sheetTitle:    string,
  opts?: {
    headerRow?:       number;
    sampleRows?:      number;
    /** Optional — surfaces en el snapshot.spreadsheet.name. */
    spreadsheetName?: string;
  },
): Promise<GoogleSheetsSheetSchema> {
  if (!spreadsheetId || !sheetTitle) {
    throw new Error('getSheetSchema: spreadsheetId + sheetTitle required');
  }
  const headerRow  = Math.max(1, opts?.headerRow ?? 1);
  const sampleRows = Math.min(200, Math.max(1, opts?.sampleRows ?? 20));

  // Lookup metadata del sheet (sheetId, rowCount, columnCount).
  const sheets = await listSheets(creds, spreadsheetId);
  const sheet = sheets.find((s) => s.title === sheetTitle);
  if (!sheet) {
    throw new Error(
      `getSheetSchema: sheet '${sheetTitle}' not found in spreadsheet`,
    );
  }

  // Range: headerRow → headerRow + sampleRows. Sin column letter cap
  // (Sheets API expande por defecto a todas las columnas con data).
  const startRow = headerRow;
  const endRow   = headerRow + sampleRows;
  const range    = `${quoteSheetTitle(sheetTitle)}!${startRow}:${endRow}`;
  const url =
    `${SHEETS_API}/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `/values/${encodeURIComponent(range)}` +
    `?valueRenderOption=UNFORMATTED_VALUE` +
    `&dateTimeRenderOption=FORMATTED_STRING`;
  const body = await googleFetch(url, creds);
  const values: any[][] = Array.isArray(body?.values) ? body.values : [];

  // First row = headers; resto = samples.
  const headerRowValues = values[0] ?? [];
  const sampleMatrix    = values.slice(1);

  const fields: GoogleSheetsFieldInfo[] = headerRowValues.map((rawHeader, position) => {
    const name = String(rawHeader ?? '').trim();
    const columnSamples = sampleMatrix.map((row) => row?.[position]);
    const { nativeType, observedCount } = inferNativeType(columnSamples);
    return { name, position, nativeType, observedCount };
  });

  return {
    spreadsheet: { id: spreadsheetId, name: opts?.spreadsheetName },
    sheet: {
      id:          sheet.id,
      title:       sheet.title,
      rowCount:    sheet.rowCount,
      columnCount: sheet.columnCount,
    },
    headerRow,
    fields,
  };
}
