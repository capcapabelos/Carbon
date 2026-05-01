// lib/handshake/adapters/googleSheets.ts
// ═══════════════════════════════════════════════════════════════════
// GoogleSheetsHandshakeAdapter — Fase 10.3
// ═══════════════════════════════════════════════════════════════════
//
// Cuarto servicio del paradigma handshake. Sheets es la "DB visual de
// pobre" de millones de SMBs — penetración real más alta que cualquier
// otro servicio bridge-able. Caso pivote canónico: SMB con Sheets como
// CRM o tracking master, Storely sincroniza con su ontology/automation.
//
// Diferencias estructurales con los 3 servicios previos
// ─────────────────────────────────────────────────────
//   1. Schema-less por design: no hay "field types" autoritativos
//      desde el API. La inferencia (Fase 10.1) lee headers + sample
//      rows con `valueRenderOption=UNFORMATTED_VALUE` para obtener
//      native JS types, strict all-or-nothing.
//   2. Identity para `update` es A1 cell notation (`"A2"`) —
//      self-documenting, alineado con la convención de Sheets API.
//   3. Sin pagination cursor: Sheets API es one-shot por range.
//      `singlePage:true` siempre + `extractContinuationToken=null`.
//   4. Row-based vs record-based: el "id" de una row es su posición,
//      no un opaco server-assigned. Mismo paradigm-fix de la Fase 8.2
//      (request-side fallback Path C) cubre el caso "BQ rows" igual.
//   5. STRUCT/ARRAY no aplican: cells son atómicos. JSON-stringified
//      blobs van como `:string` con `json_stringify` transform.
//
// Las 4 ops handshake-driven (las governed quedan fuera del paradigma):
//   · sheet:read           — inbound batch (hidrata OT desde sheet)
//   · sheet:append         — outbound (OT → row nueva)
//   · sheet:appendOrUpdate — reciprocal (upsert por columna PK)
//   · sheet:update         — outbound (overwrite row at A1 position)
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getSheetSchema,
  type GoogleSheetsFieldInfo,
} from '@/lib/services/googleSheets/schema';
import type {
  CanonicalDataType,
  GoogleSheetsFieldDescriptor,
  GoogleSheetsSchemaData,
  Identity,
  ServiceSchemaSnapshot,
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

const GS = 'googlesheets:';
const SHEETS_API_VERSION = 'v4'; // Sheets API version pin

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//     El user los bindea como outbound con `static`/`contextual`.
//   · Data-cell (systemField=false) — los 6 types observables en celdas.
//     `formula` y `error` son read-only (writable=false) — solo aparecen
//     en inbound bindings; intentar bindearlas en outbound falla loud
//     vía UnknownNativeTypeError no, en realidad UnsafeSerialization no
//     aplica a lectura — el catalog las marca writable=false y el wizard
//     las filtra del outbound editor.

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (params del request) ─────────────────────
  // Locator/system fields que Sheets API consume al nivel request.
  { nativeType: `${GS}spreadsheetId`,           canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${GS}sheetName`,               canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${GS}range`,                   canonical: 'String',  writable: true,  systemField: true  },
  { nativeType: `${GS}headerRow`,               canonical: 'Integer', writable: true,  systemField: true  },
  { nativeType: `${GS}firstDataRow`,            canonical: 'Integer', writable: true,  systemField: true  },
  // 'RAW' (literal) | 'USER_ENTERED' (interpret formulas/dates)
  { nativeType: `${GS}valueInputOption`,        canonical: 'String',  writable: true,  systemField: true  },
  // 'FORMATTED_VALUE' | 'UNFORMATTED_VALUE' | 'FORMULA'
  { nativeType: `${GS}valueRenderOption`,       canonical: 'String',  writable: true,  systemField: true  },
  // For appendOrUpdate: which column header to match on (ej. 'Email').
  { nativeType: `${GS}matchColumn`,             canonical: 'String',  writable: true,  systemField: true  },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${GS}string`,   canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${GS}number`,   canonical: 'Double',    writable: true,  systemField: false },
  { nativeType: `${GS}boolean`,  canonical: 'Boolean',   writable: true,  systemField: false },
  // Date — UNFORMATTED + FORMATTED_STRING devuelve ISO date en strings
  // que matchean ISO_DATE_REGEX (Fase 10.1). Inverso: outbound writes
  // de Date canonical → ISO string. User puede override a Timestamp si
  // necesita full datetime.
  { nativeType: `${GS}date`,     canonical: 'Date',      writable: true,  systemField: false },
  // Read-only — formula source / error result. Solo aparecen en inbound;
  // outbound bindings con estos nativeTypes se rechazan vía isWritable.
  { nativeType: `${GS}formula`,  canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${GS}error`,    canonical: 'String',    writable: false, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Sheets native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${GS}string`,
  Text:      `${GS}string`,
  Enum:      `${GS}string`,
  Email:     `${GS}string`,
  URL:       `${GS}string`,
  Phone:     `${GS}string`,
  UUID:      `${GS}string`,
  Boolean:   `${GS}boolean`,
  Short:     `${GS}number`,
  Integer:   `${GS}number`,
  Long:      `${GS}number`,
  Float:     `${GS}number`,
  Double:    `${GS}number`,
  Decimal:   `${GS}number`,  // potencial precision loss; user override a string si bignum
  Date:      `${GS}date`,
  Timestamp: `${GS}date`,    // Sheets no distingue datetime vs date al storage; ISO string ambos
  Time:      `${GS}string`,  // Sheets no tiene time-only nativo; ISO string passthrough
  Object:    `${GS}string`,  // requiere normalization json_stringify
  Array:     `${GS}string`,  // idem
  // Sin equivalente: Vector, GeoPoint, Geohash, Geometry, Binary, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='sheet')
// ──────────────────────────────────────────────────────────────────

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  // Read: inbound batch — hidrata OT desde rows del sheet.
  // hasOutbound=true porque system fields (range, headerRow, etc.)
  // pueden ser bound como outbound endpoint params.
  'sheet:read': {
    resource: 'sheet', operation: 'read', contract: 'inbound',
    needsIdentity: false, identityKind: 'insertOnly',
    hasOutbound: true, hasInbound: true, batchInbound: true,
  },
  // Append: outbound puro — OT → new row. Sheets no asigna IDs; sin
  // echo back semánticamente útil. Decisión confirmada Fase 10.0.
  'sheet:append': {
    resource: 'sheet', operation: 'append', contract: 'outbound',
    needsIdentity: false, identityKind: 'none',
    hasOutbound: true, hasInbound: false, batchInbound: false,
  },
  // AppendOrUpdate: reciprocal — upsert por columna PK. fieldMatch
  // identity con arity=1 (1 columna match — ej. "Email"). Sheets API
  // no soporta multi-column matching; validateBody Fase 10.5 enforce.
  'sheet:appendOrUpdate': {
    resource: 'sheet', operation: 'appendOrUpdate', contract: 'reciprocal',
    needsIdentity: true, identityKind: 'fieldMatch',
    hasOutbound: true, hasInbound: true, batchInbound: false,
  },
  // Update: outbound — overwrite row at A1 cell notation. externalId
  // identity con value="A2" (o similar). validateBody Fase 10.5 enforce
  // el regex /^[A-Z]+\d+$/i para el formato A1.
  'sheet:update': {
    resource: 'sheet', operation: 'update', contract: 'outbound',
    needsIdentity: true, identityKind: 'externalId',
    hasOutbound: true, hasInbound: false, batchInbound: false,
  },
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface GoogleSheetsDiscoveryParams extends AdapterDiscoveryParams {
  spreadsheetId: string;
  sheetTitle:    string;
  headerRow?:    number;
  sampleRows?:   number;
  /** Display name del spreadsheet — surfaces en el snapshot. */
  spreadsheetName?: string;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${GS}string`,
]);

/**
 * Type-safety pass para outbound bindings — misma policy que airtable +
 * dynamodb + bigquery:
 *   · nativeType desconocido → UnknownNativeTypeError
 *   · objeto/array a text-class → UnsafeSerializationError
 *   · system fields y read-only types skipean check
 *   · null/undefined bypass
 *   · read-only nativeTypes (formula, error) en outbound → fail loud
 *     (writable=false en catalog).
 */
function validateOutboundBindingForSheets(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('googlesheets', serviceField, serviceNativeType);
  }
  // Read-only nativeType en outbound binding → drift / usage error.
  if (!mapping.writable) {
    throw new UnknownNativeTypeError('googlesheets', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'googlesheets', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

/**
 * Convierte un GoogleSheetsFieldInfo (schema service) al
 * GoogleSheetsFieldDescriptor (snapshot serviceData). Mismo shape;
 * la conversión existe para insulación de evolución entre capas.
 */
function fieldInfoToDescriptor(f: GoogleSheetsFieldInfo): GoogleSheetsFieldDescriptor {
  return {
    name:          f.name,
    position:      f.position,
    nativeType:    f.nativeType,
    observedCount: f.observedCount,
  };
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const googleSheetsHandshakeAdapter:
  HandshakeServiceAdapter<GoogleSheetsSchemaData> = {
  service:     'googlesheets',
  displayName: 'Google Sheets',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<GoogleSheetsSchemaData>> {
    const p = params as GoogleSheetsDiscoveryParams;
    if (!p.spreadsheetId) throw new SchemaDiscoveryError('googlesheets', 'missing spreadsheetId');
    if (!p.sheetTitle)    throw new SchemaDiscoveryError('googlesheets', 'missing sheetTitle');

    let raw;
    try {
      raw = await getSheetSchema(credentials, p.spreadsheetId, p.sheetTitle, {
        headerRow:       p.headerRow,
        sampleRows:      p.sampleRows,
        spreadsheetName: p.spreadsheetName,
      });
    } catch (err) {
      throw new SchemaDiscoveryError('googlesheets', (err as Error).message, err);
    }

    return {
      service: 'googlesheets',
      version: SHEETS_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData: {
        spreadsheet: { id: raw.spreadsheet.id, name: raw.spreadsheet.name },
        sheet: {
          id:          raw.sheet.id,
          title:       raw.sheet.title,
          rowCount:    raw.sheet.rowCount,
          columnCount: raw.sheet.columnCount,
        },
        headerRow: raw.headerRow,
        fields:    raw.fields.map(fieldInfoToDescriptor),
      },
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) throw new UnsupportedOperationError('googlesheets', resource, operation);
    return { service: 'googlesheets', ...profile };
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
  //
  // Produce shapes compatibles con el legacy executor
  // (lib/executors/services/googleSheets.executor.ts):
  //
  //   read:            { documentId, sheetName, options:{range?,
  //                       valueRenderMode, dataLocationOnSheet:{values:
  //                       {headerRow,firstDataRow}}}, singlePage:true }
  //   append:          { documentId, sheetName, mappingColumnMode:'raw',
  //                       values:[[...]], options:{cellFormat,range?} }
  //   appendOrUpdate:  idem append + matchColumn + matchValue
  //   update:          idem append + options.range = identity.value
  //
  // Convención: `mappingColumnMode='raw'` para deterministic column
  // ordering (vs 'auto' que depende de object insertion order, fragile).
  // Los `values[0]` se construyen en posición de snapshot.fields[].

  assembleRequest(input: AssembleRequestInput): Record<string, unknown> {
    const {
      serviceSchemaSnapshot, resolvedOutbound, outboundBindings,
      identity, profile,
    } = input;

    const data = serviceSchemaSnapshot as unknown as GoogleSheetsSchemaData | undefined;
    const spreadsheetId = data?.spreadsheet?.id;
    const sheetTitle    = data?.sheet?.title;
    if (!spreadsheetId) {
      throw new Error(`googleSheetsAdapter.assembleRequest: schema snapshot missing spreadsheet.id`);
    }
    if (!sheetTitle) {
      throw new Error(`googleSheetsAdapter.assembleRequest: schema snapshot missing sheet.title`);
    }

    // Type-safety pass — opt-in via outboundBindings.
    if (outboundBindings) {
      for (const b of outboundBindings) {
        const value = resolvedOutbound[b.serviceField];
        validateOutboundBindingForSheets(b.serviceField, b.serviceNativeType, value);
      }
    }

    // Particionar resolvedOutbound: endpoint params reconocidos vs data-cell.
    let range:             string  | undefined;
    let valueInputOption:  string  | undefined;
    let valueRenderOption: string  | undefined;
    let headerRowOverride: number  | undefined;
    let firstDataRowOverride: number | undefined;
    let matchColumn:       string  | undefined;
    const dataAttrs: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(resolvedOutbound)) {
      switch (key) {
        case 'range':             range             = value as string; continue;
        case 'valueInputOption':  valueInputOption  = value as string; continue;
        case 'valueRenderOption': valueRenderOption = value as string; continue;
        case 'headerRow':         headerRowOverride = value as number; continue;
        case 'firstDataRow':      firstDataRowOverride = value as number; continue;
        case 'matchColumn':       matchColumn       = value as string; continue;
        case 'spreadsheetId':
        case 'sheetName':
          // Locators — viven en el snapshot, ignoramos en outbound (defensive).
          continue;
      }
      dataAttrs[key] = value;
    }

    switch (profile.operation) {
      case 'read': {
        const headerRow = headerRowOverride ?? data!.headerRow ?? 1;
        const firstDataRow = firstDataRowOverride ?? headerRow + 1;
        const params: Record<string, unknown> = {
          documentId: spreadsheetId,
          sheetName:  sheetTitle,
          singlePage: true,
          options: {
            valueRenderMode: valueRenderOption ?? 'UNFORMATTED_VALUE',
            dataLocationOnSheet: {
              values: { headerRow, firstDataRow },
            },
            ...(range ? { range } : {}),
          },
        };
        return params;
      }

      case 'append': {
        if (identity.kind !== 'none' && identity.kind !== 'insertOnly') {
          throw new Error(
            `googlesheets append requires identity.kind=none, got ${identity.kind}`,
          );
        }
        const values = buildValueRow(data!.fields, dataAttrs);
        const params: Record<string, unknown> = {
          documentId:        spreadsheetId,
          sheetName:         sheetTitle,
          mappingColumnMode: 'raw',
          values:            [values],
          options: {
            cellFormat: valueInputOption ?? 'USER_ENTERED',
            ...(range ? { range } : {}),
          },
        };
        return params;
      }

      case 'appendOrUpdate': {
        if (identity.kind !== 'fieldMatch') {
          throw new Error(
            `googlesheets appendOrUpdate requires identity.kind=fieldMatch, got ${identity.kind}`,
          );
        }
        const mergeKeys = Object.keys(identity.mergeFields);
        if (mergeKeys.length !== 1) {
          throw new Error(
            `googlesheets appendOrUpdate requires exactly 1 merge key, got ${mergeKeys.length}`,
          );
        }
        const matchKey = mergeKeys[0];
        const matchValue = identity.mergeFields[matchKey];
        // matchColumn override del binding gana; default al merge key name.
        const finalMatchColumn = matchColumn ?? matchKey;

        const values = buildValueRow(data!.fields, dataAttrs);
        const params: Record<string, unknown> = {
          documentId:        spreadsheetId,
          sheetName:         sheetTitle,
          mappingColumnMode: 'raw',
          values:            [values],
          matchColumn:       finalMatchColumn,
          matchValue:        stringifyMatchValue(matchValue),
          options: {
            cellFormat: valueInputOption ?? 'USER_ENTERED',
            ...(range ? { range } : {}),
          },
        };
        return params;
      }

      case 'update': {
        if (identity.kind !== 'externalId') {
          throw new Error(
            `googlesheets update requires identity.kind=externalId, got ${identity.kind}`,
          );
        }
        // identity.value = "A2" (A1 cell notation). Range = same value;
        // executor extiende por el width del values array.
        // Runtime A1 regex check — el draft validateBody no puede hacerlo
        // (Identity en draft solo expone otProperty/serviceField). Si el
        // OT property resuelve a algo que no es A1 valido, fail loud
        // antes de hit Sheets API con range malformado.
        const cellRef = String(identity.value ?? '');
        if (cellRef && !/^[A-Z]+\d+$/i.test(cellRef)) {
          throw new Error(
            `googlesheets update: identity value '${cellRef}' is not A1 cell notation ` +
            `(expected e.g. "A2", "B47"). Check the OT property bound to identity.`,
          );
        }
        const values = buildValueRow(data!.fields, dataAttrs);
        const params: Record<string, unknown> = {
          documentId:        spreadsheetId,
          sheetName:         sheetTitle,
          mappingColumnMode: 'raw',
          values:            [values],
          options: {
            cellFormat: valueInputOption ?? 'USER_ENTERED',
            // identity.value override siempre — outbound `range` binding
            // se ignora para update (el A1 viene de la identity).
            range: cellRef,
          },
        };
        return params;
      }

      default:
        throw new UnsupportedOperationError(
          'googlesheets', profile.resource, profile.operation,
        );
    }
  },

  // ── parseResponse ──────────────────────────────────────────────
  //
  //   read:           data es array de objetos (el executor ya parsea
  //                    headers → object). Cada row → ParsedResponseItem.
  //   append:         hasInbound=false → []
  //   appendOrUpdate: data del executor varia (call interno a updateRows
  //                    o appendRows). Para reciprocal capturamos la
  //                    response como single item con identity=null
  //                    (Sheets no surface row position en append).
  //   update:         hasInbound=false → []
  //
  // Identity capture: Sheets no asigna row IDs server-side (las rows
  // existen por posición, no por ID). identity=null per row siempre —
  // mismo paradigm-fix Fase 8.2 (request-side fallback Path C).

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    const inner: any =
      typeof rawResponse === 'object' && rawResponse !== null && 'success' in rawResponse
        ? (rawResponse as { data?: unknown }).data
        : rawResponse;

    if (inner == null) return [];

    switch (profile.operation) {
      case 'read': {
        if (!Array.isArray(inner)) return [];
        return inner.map((row) => parseSheetRow(row));
      }

      case 'appendOrUpdate': {
        // Capturamos como single ParsedResponseItem para que reciprocal
        // sync popule inbound bindings. El executor puede devolver el
        // appendValues response { updates: { updatedRange, ... } } o el
        // updateValues response { updatedRange, ... }. En ambos casos, no
        // hay row data echoed back — el reciprocal sync usará Path C
        // (request-side fallback) para resolver primary key.
        return [{ fields: {}, identity: null, raw: inner }];
      }

      case 'append':
      case 'update':
        // hasInbound=false → applyInbound es no-op de todos modos.
        return [];
    }

    return [];
  },

  // Sheets API es one-shot por range — no hay continuation token.
  // Pipeline completa el loop tras round 1.
  extractContinuationToken(): string | null {
    return null;
  },
};

// ──────────────────────────────────────────────────────────────────
// Internal helpers
// ──────────────────────────────────────────────────────────────────

/**
 * Construye el array de values en posición canonical del snapshot.
 *
 *   snapshot.fields = [{name:'a',pos:0}, {name:'b',pos:1}, {name:'c',pos:2}]
 *   dataAttrs = { a: 'x', c: 'z' }
 *   → [ 'x', '', 'z' ]
 *
 * Columnas no bindeadas → empty string. Sheets API trata `''` como
 * "clear cell" en update y "celda vacía" en append (lo que importa
 * para el caso append: la nueva row tiene esa columna vacía).
 *
 * NOTA Fase 10.4: para `update`, columnas no bindeadas SE LIMPIAN. Si
 * el user quiere preservar valores, debe bindear todas las columnas
 * o restringir el range. validateBody Fase 10.5 emite warning visible.
 */
function buildValueRow(
  fields:   GoogleSheetsFieldDescriptor[],
  dataAttrs: Record<string, unknown>,
): unknown[] {
  // Order by position to garantizar canonical column order.
  const ordered = [...fields].sort((a, b) => a.position - b.position);
  return ordered.map((f) => {
    const v = dataAttrs[f.name];
    return v === undefined ? '' : v;
  });
}

/**
 * Stringify match value para `appendOrUpdate`. Sheets API matchea por
 * string equality (los valores leidos vuelven como string en modo
 * UNFORMATTED si la columna es texto). Coerce defensivo.
 */
function stringifyMatchValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * Normaliza una row del executor (ya keyed por header) → ParsedResponseItem.
 * El executor `readRows` devuelve `{ [header1]: val, [header2]: val, ... }`.
 */
function parseSheetRow(row: unknown): ParsedResponseItem {
  if (typeof row !== 'object' || row === null) {
    return { fields: {}, identity: null, raw: row };
  }
  return {
    fields:   row as Record<string, unknown>,
    identity: null,
    raw:      row,
  };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function googleSheetsIdentityKindFor(operation: string): Identity['kind'] {
  return googleSheetsHandshakeAdapter.actionProfile('sheet', operation).identityKind;
}

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(googleSheetsHandshakeAdapter);
