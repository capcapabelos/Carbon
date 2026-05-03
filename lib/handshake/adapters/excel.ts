// lib/handshake/adapters/excel.ts
// ═══════════════════════════════════════════════════════════════════
// ExcelHandshakeAdapter — Fase 14.3
// ═══════════════════════════════════════════════════════════════════
//
// Octavo servicio del paradigma handshake. Scope baseline cerrado:
// 3 ops handshake-driven sobre 1 resource (`table`). Pivote canónico:
// el spreadsheet enterprise por excelencia, integración con Office 365
// + SharePoint + Teams. Multi-tenant via Azure AD + Microsoft Graph.
//
// Decisiones críticas (Fase 14.0)
// ──────────────────────────────────
//   1. Scope = solo Tables (Excel structured tables — `Insert > Table`).
//      Tables tienen schema explícito + identity natural (rowIndex) y
//      son el subset de mayor calidad del corpus enterprise.
//   2. 3 ops mappable: `table:addRow` (outbound), `table:getRows` (inbound
//      batch), `table:lookup` (inbound single). Las 4 ops `worksheet:*`
//      Range-shaped → Fase 15 (sample-based inference + A1 cell math).
//   3. `/me/drive` baseline + `driveId` override para SharePoint/Teams.
//   4. Sin workbook session management — defer Fase 15+ (cambia el shape
//      del executor genérico, no quiero introducirlo en este servicio
//      unilateralmente).
//   5. Auth dual: oauthApp (client_credentials) O accessToken paste — el
//      adapter es oblivious, lee `creds.accessToken` ya resuelto.
//   6. Backwards compat con legacy node UI roto-aceptable (memory dice
//      "romper APIs aceptable").
//
// Pagination cursor
// ──────────────────
// Composite `{n?: string, v: 'graph'}` JSON-encoded — mismo shape que
// Dynamics (también Graph-based). El executor surface `meta.nextLink`
// desde `data['@odata.nextLink']` para que `extractContinuationToken`
// lo capture.
//
// Identity capture
// ──────────────────
// Tables responses:
//   · POST /tables/{tbl}/rows/add → `{values: [[...]], index: number}`
//     Como `addRow` es outbound (no inbound), no capturamos identity.
//     `index` queda en fields para audit.
//   · GET /tables/{tbl}/rows  → `{value: [{values: [[...]], index: N}, ...]}`
//     Cada row se aplana usando `snapshot.columns` (index → name) y se
//     produce `fields: {colName1: v1, colName2: v2, ...}`. Identity null
//     (insertOnly batch — el OT side dedupe).
//   · `lookup` → row matched (same shape as getRows item). Identity =
//     {externalId: lookupValue} (Path A — el value match-criterio se
//     preserva como identity para upstream resolución).
//
// `useExactFieldNames` flag preservado para parity con Salesforce/Dynamics
// (no aplica a Excel Tables que usan body shape `{values: [[...]]}` sin
// field names, pero se setea para señalizar al executor Fase 14.4 que
// está bajo handshake path).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceCredentials } from '@/lib/services/credentials';
import {
  getTableSchema,
  type ExcelColumnInfo,
  type ExcelInferredType,
  type ExcelTableInfo,
} from '@/lib/services/excel/schema';
import type {
  CanonicalDataType,
  ExcelColumnDescriptor,
  ExcelInferredTypeDescriptor,
  ExcelSchemaData,
  ExcelTableDescriptor,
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

const XL = 'excel:';
const GRAPH_API_VERSION = 'v1.0';

// ──────────────────────────────────────────────────────────────────
// Native type catalog
// ──────────────────────────────────────────────────────────────────
//
// Dos clases:
//   · Endpoint-level (systemField=true) — params del request, no cells.
//   · Data-cell (systemField=false) — los 9 types observables en Excel
//     Tables con `:formula`/`:error` marcados read-only.

const NATIVE_TYPE_CATALOG: NativeTypeMapping[] = [
  // ── Endpoint-level (request params) ─────────────────────────
  { nativeType: `${XL}workbookId`,    canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${XL}tableName`,     canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${XL}driveId`,       canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${XL}lookupColumn`,  canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${XL}lookupValue`,   canonical: 'String',  writable: true, systemField: true },
  { nativeType: `${XL}limit`,         canonical: 'Integer', writable: true, systemField: true },

  // ── Data-cell types ──────────────────────────────────────────
  { nativeType: `${XL}string`,   canonical: 'String',    writable: true,  systemField: false },
  { nativeType: `${XL}number`,   canonical: 'Double',    writable: true,  systemField: false },
  { nativeType: `${XL}boolean`,  canonical: 'Boolean',   writable: true,  systemField: false },
  { nativeType: `${XL}date`,     canonical: 'Date',      writable: true,  systemField: false },
  { nativeType: `${XL}datetime`, canonical: 'Timestamp', writable: true,  systemField: false },
  { nativeType: `${XL}currency`, canonical: 'Decimal',   writable: true,  systemField: false },
  { nativeType: `${XL}percent`,  canonical: 'Decimal',   writable: true,  systemField: false },
  // formula y error son siempre read-only — Excel computes formulas
  // server-side, errors son output de fórmulas que falsearon.
  { nativeType: `${XL}formula`,  canonical: 'String',    writable: false, systemField: false },
  { nativeType: `${XL}error`,    canonical: 'String',    writable: false, systemField: false },
];

const NATIVE_BY_KEY = new Map<string, NativeTypeMapping>(
  NATIVE_TYPE_CATALOG.map((m) => [m.nativeType, m]),
);

// ──────────────────────────────────────────────────────────────────
// Canonical → preferred Excel native (default cuando user no pickea)
// ──────────────────────────────────────────────────────────────────

const CANONICAL_TO_NATIVE: Partial<Record<CanonicalDataType, string>> = {
  String:    `${XL}string`,
  Text:      `${XL}string`,
  Email:     `${XL}string`,
  URL:       `${XL}string`,
  Phone:     `${XL}string`,
  UUID:      `${XL}string`,
  Boolean:   `${XL}boolean`,
  Short:     `${XL}number`,
  Integer:   `${XL}number`,
  Long:      `${XL}number`,
  Float:     `${XL}number`,
  Double:    `${XL}number`,
  Decimal:   `${XL}currency`,    // user override a :number si non-monetary
  Date:      `${XL}date`,
  Timestamp: `${XL}datetime`,
  Object:    `${XL}string`,      // Excel cells son scalar — JSON.stringify upstream
  Array:     `${XL}string`,      // idem (CSV-style upstream)
  // Sin equivalente: Time, Enum, GeoPoint, Geohash, Geometry, Vector,
  //                  Binary, Attachment, Media, TimeSeries
};

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (3 ops)
// ──────────────────────────────────────────────────────────────────

function makeTableProfiles(): Record<string, Omit<ActionProfile, 'service'>> {
  return {
    'table:addRow': {
      resource: 'table', operation: 'addRow', contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false, batchInbound: false,
    },
    'table:getRows': {
      resource: 'table', operation: 'getRows', contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
    },
    'table:lookup': {
      resource: 'table', operation: 'lookup', contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
    },
  };
}

const ACTION_PROFILES: Record<string, Omit<ActionProfile, 'service'>> = {
  ...makeTableProfiles(),
};

// ──────────────────────────────────────────────────────────────────
// Discovery params shape
// ──────────────────────────────────────────────────────────────────

interface ExcelDiscoveryParams extends AdapterDiscoveryParams {
  /** Resource del action profile — Fase 14 baseline: 'table'. */
  resource:      string;
  /** Workbook DriveItem ID (required). */
  workbookId:    string;
  /** Table name OR ID (required). */
  tableNameOrId: string;
  /** Optional drive override para SharePoint Document Libraries / Teams. */
  driveId?:      string;
  /** Optional worksheet ID — solo informativo en el snapshot, no afecta paths. */
  worksheetId?:  string;
  /** Sample size para type inference. Default 20. */
  sampleSize?:   number;
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

const TEXT_CLASS_NATIVE_TYPES: ReadonlySet<string> = new Set([
  `${XL}string`,
  `${XL}formula`,
  `${XL}error`,
]);

function validateOutboundBindingForExcel(
  serviceField:      string,
  serviceNativeType: string,
  value:             unknown,
): void {
  const mapping = NATIVE_BY_KEY.get(serviceNativeType);
  if (!mapping) {
    throw new UnknownNativeTypeError('excel', serviceField, serviceNativeType);
  }
  if (mapping.systemField || value == null) return;
  if (typeof value !== 'object') return;

  if (TEXT_CLASS_NATIVE_TYPES.has(serviceNativeType)) {
    throw new UnsafeSerializationError(
      'excel', serviceField, serviceNativeType,
      Array.isArray(value) ? 'array' : 'object',
    );
  }
}

function columnInfoToDescriptor(c: ExcelColumnInfo): ExcelColumnDescriptor {
  return {
    id:            c.id,
    name:          c.name,
    index:         c.index,
    inferredType:  c.inferredType as ExcelInferredTypeDescriptor,
    nativeType:    c.nativeType,
    observedCount: c.observedCount,
  };
}

function tableInfoToDescriptor(t: ExcelTableInfo): ExcelTableDescriptor {
  return {
    id:          t.id,
    name:        t.name,
    showHeaders: t.showHeaders,
    showTotals:  t.showTotals,
    ...(t.worksheetId ? { worksheetId: t.worksheetId } : {}),
  };
}

// ──────────────────────────────────────────────────────────────────
// Cursor encoding — composite {n?, v} para Graph paging
// ──────────────────────────────────────────────────────────────────

interface CursorShape {
  /** Graph `@odata.nextLink` (URL absoluto). */
  n?: string;
  /** API mode — 'graph' para Microsoft Graph (Tables/rows). */
  v: 'graph';
  /** Service discriminator — Fase 25 fix lección 15.6 M.4 (cross-service cursor reuse defense). */
  s: 'excel';
}

function encodeCursor(c: Omit<CursorShape, 'v' | 's'>): string {
  return JSON.stringify({ ...c, v: 'graph', s: 'excel' });
}

function decodeCursor(token: unknown): CursorShape | null {
  if (typeof token !== 'string' || !token) return null;
  try {
    const parsed = JSON.parse(token);
    if (!parsed || typeof parsed !== 'object') return null;
    if (parsed.v !== 'graph') return null;
    if (parsed.s !== 'excel') return null;  // reject cross-service cursor reuse
    return {
      v: 'graph',
      s: 'excel',
      n: typeof parsed.n === 'string' ? parsed.n : undefined,
    };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────────
// Adapter
// ──────────────────────────────────────────────────────────────────

export const excelHandshakeAdapter: HandshakeServiceAdapter<ExcelSchemaData> = {
  service:     'excel',
  displayName: 'Microsoft Excel 365',

  async discoverSchema(
    credentials: ServiceCredentials,
    params:      AdapterDiscoveryParams,
  ): Promise<ServiceSchemaSnapshot<ExcelSchemaData>> {
    const p = params as ExcelDiscoveryParams;
    if (!p.resource) {
      throw new SchemaDiscoveryError('excel', 'missing resource');
    }
    if (!p.workbookId) {
      throw new SchemaDiscoveryError('excel', 'missing workbookId');
    }
    if (!p.tableNameOrId) {
      throw new SchemaDiscoveryError('excel', 'missing tableNameOrId');
    }

    let schema;
    try {
      schema = await getTableSchema(credentials, p.workbookId, p.tableNameOrId, {
        ...(p.driveId    ? { driveId: p.driveId } : {}),
        ...(p.sampleSize ? { sampleSize: p.sampleSize } : {}),
      });
    } catch (err) {
      throw new SchemaDiscoveryError('excel', (err as Error).message, err);
    }

    const serviceData: ExcelSchemaData = {
      resource:    p.resource,
      workbookId:  p.workbookId,
      ...(p.driveId     ? { driveId: p.driveId } : {}),
      ...(p.worksheetId ? { worksheetId: p.worksheetId } : {}),
      table:       tableInfoToDescriptor(schema.table),
      ...(schema.rangeAddress ? { rangeAddress: schema.rangeAddress } : {}),
      columns:     schema.columns.map(columnInfoToDescriptor),
      ...(typeof schema.rowCount === 'number' ? { rowCount: schema.rowCount } : {}),
    };

    return {
      service: 'excel',
      version: GRAPH_API_VERSION,
      discoveredAt: new Date().toISOString(),
      serviceData,
    };
  },

  actionProfile(resource: string, operation: string): ActionProfile {
    const key = `${resource}:${operation}`;
    const profile = ACTION_PROFILES[key];
    if (!profile) {
      throw new UnsupportedOperationError('excel', resource, operation);
    }
    return { service: 'excel', ...profile };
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
        validateOutboundBindingForExcel(b.serviceField, b.serviceNativeType, value);
      }
    }

    const data = serviceSchemaSnapshot as unknown as ExcelSchemaData | undefined;
    if (!data) {
      throw new Error('excel assembleRequest: missing serviceSchemaSnapshot');
    }

    switch (profile.operation) {
      case 'addRow':  return assembleAddRow(resolvedOutbound, data);
      case 'getRows': return assembleGetRows(resolvedOutbound, data, continuationToken);
      case 'lookup':  return assembleLookup(identity, resolvedOutbound, data);
      default:
        throw new UnsupportedOperationError('excel', profile.resource, profile.operation);
    }
  },

  // ── parseResponse ──────────────────────────────────────────────

  parseResponse(rawResponse: unknown, profile: ActionProfile): ParsedResponseItem[] {
    if (rawResponse == null) return [];

    // Envelope detection — mismo guard que Salesforce/Dynamics. Excel
    // Tables responses tienen `value`/`values`/`index` propios; el envelope
    // del executor wrappea con `{success, data, ...}`.
    const isEnvelope =
      typeof rawResponse === 'object' && rawResponse !== null
      && 'success' in rawResponse && 'data' in rawResponse;
    const inner: any = isEnvelope
      ? (rawResponse as { data?: unknown }).data
      : rawResponse;

    if (inner == null) return [];

    // Para parsear rows, necesitamos las columns del snapshot. Se pasan
    // via meta del adapter — Fase 14.4 executor las propaga al pipeline.
    // Si no están, parseamos con index numéricos como fallback.
    const meta = (rawResponse as { meta?: any }).meta;
    const columns: ExcelColumnDescriptor[] | undefined = meta?.columns;

    switch (profile.operation) {
      case 'addRow':  return [parseAddRowResponse(inner)];
      case 'getRows': {
        // {value: [{values: [[...]], index: N}, ...], '@odata.nextLink'?: '...'}
        const items = Array.isArray(inner)
          ? inner
          : Array.isArray((inner as { value?: unknown[] })?.value)
            ? (inner as { value: unknown[] }).value
            : [];
        return items.map((row) => parseRowItem(row, columns));
      }
      case 'lookup': {
        // Single row returned by executor (already filtered/extracted)
        return [parseRowItem(inner, columns, /*captureIdentity=*/true)];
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
  'workbookId', 'tableName', 'driveId',
  'lookupColumn', 'lookupValue',
  'limit', 'returnAll',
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

/**
 * `addRow` — POST /tables/{tableName}/rows/add con body `{values: [[v1,v2,...]]}`.
 *
 * Construye el values array EN COLUMN ORDER usando snapshot.columns.
 * Sin esto, `Object.values(body)` daría orden arbitrario (key insertion
 * order) que podría no matchear column order.
 *
 * Cells faltantes → null (Excel acepta null para cells vacías). El user
 * puede bind cualquier subset de columns; las ausentes quedan vacías.
 */
function assembleAddRow(
  resolvedOutbound: Record<string, unknown>,
  data:             ExcelSchemaData,
): Record<string, unknown> {
  const { body } = partitionBody(resolvedOutbound);

  // Order columns by `index` (preserva Excel column order independiente
  // del orden de insertion en snapshot.columns)
  const orderedColumns = [...data.columns].sort((a, b) => a.index - b.index);

  // Build row values en order. Si user no bindeó la columna, null (cell vacía).
  const valuesRow: unknown[] = orderedColumns.map((c) => {
    const v = body[c.name];
    return v === undefined ? null : v;
  });

  return {
    workbookId: data.workbookId,
    tableName:  data.table.name,
    ...(data.driveId ? { driveId: data.driveId } : {}),
    useExactFieldNames: true,
    body: { values: [valuesRow] },
  };
}

/**
 * `getRows` — GET /tables/{tableName}/rows con `?$top=N&$skip=...` y
 * `singlePage: true` para que el pipeline maneje paging via cursor.
 *
 * Continuation token (cuando presente) tiene `nextLink` absoluto que
 * el executor usa directamente — bypassea construcción de query.
 */
function assembleGetRows(
  resolvedOutbound:  Record<string, unknown>,
  data:              ExcelSchemaData,
  continuationToken: string | undefined,
): Record<string, unknown> {
  // `columns` se propaga via params para que el executor lo wrappee en
  // `meta.columns` del response — parseResponse necesita el mapping
  // (column index → column name) para aplanar `values: [[...]]` rows.
  // Sin esto, parseResponse cae al fallback numeric (`col_0`, `col_1`).
  const baseParams = {
    workbookId: data.workbookId,
    tableName:  data.table.name,
    ...(data.driveId ? { driveId: data.driveId } : {}),
    columns:    data.columns,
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

  const limit = typeof resolvedOutbound.limit === 'number' ? resolvedOutbound.limit : 100;

  return {
    ...baseParams,
    limit,
    singlePage: true,
  };
}

/**
 * `lookup` — find row by column value. El executor decide la estrategia
 * (scan + filter JS-side, o /workbook/functions/match server-side); el
 * adapter solo produce el shape canónico.
 *
 * Identity (externalId): `lookupValue` es el OT-side value que define
 * QUE buscar; `lookupColumn` (system field) define DÓNDE buscar (qué
 * column). Por convención el user binde `lookupColumn` static (siempre
 * la misma columna para esta handshake) y `lookupValue` desde el OT
 * (vía property/computed source).
 *
 * Si user provee `lookupColumn`/`lookupValue` directos en outbound, los
 * preferimos. Si no, derivamos `lookupValue` de identity.value e infer
 * `lookupColumn` desde identity.serviceField (si presente).
 */
function assembleLookup(
  identity:         AssembleRequestInput['identity'],
  resolvedOutbound: Record<string, unknown>,
  data:             ExcelSchemaData,
): Record<string, unknown> {
  const { system } = partitionBody(resolvedOutbound);

  // Extract lookup criteria — prefer system fields, fallback to identity
  const lookupColumn = typeof system.lookupColumn === 'string' && system.lookupColumn
    ? system.lookupColumn
    : (identity.kind === 'externalId' && typeof identity.serviceField === 'string'
        ? identity.serviceField
        : '');

  const lookupValue = system.lookupValue !== undefined && system.lookupValue !== null
    ? system.lookupValue
    : (identity.kind === 'externalId' ? identity.value : undefined);

  if (!lookupColumn) {
    throw new Error(
      `excel lookup: requires 'lookupColumn' (column name to match against). ` +
      `Bind it via outbound static OR set identity.serviceField on the binding.`,
    );
  }
  if (lookupValue === undefined || lookupValue === null || lookupValue === '') {
    throw new Error(
      `excel lookup: requires 'lookupValue' (the value to find). ` +
      `Bind it via identity.value or outbound 'lookupValue' system field.`,
    );
  }

  // Verify lookupColumn exists in snapshot — fail-loud signal de drift
  const colExists = data.columns.some((c) => c.name === lookupColumn);
  if (!colExists && data.columns.length > 0) {
    throw new Error(
      `excel lookup: column '${lookupColumn}' not found in table '${data.table.name}'. ` +
      `Available: [${data.columns.map((c) => c.name).slice(0, 8).join(', ')}` +
      `${data.columns.length > 8 ? ', …' : ''}].`,
    );
  }

  return {
    workbookId:   data.workbookId,
    tableName:    data.table.name,
    ...(data.driveId ? { driveId: data.driveId } : {}),
    lookupColumn,
    lookupValue,
    // Mismo motivo que getRows — parseResponse necesita columns para
    // aplanar la row matched con los nombres correctos.
    columns:      data.columns,
  };
}

// ──────────────────────────────────────────────────────────────────
// Response parsers
// ──────────────────────────────────────────────────────────────────

/**
 * Parser para `addRow` response: `{values: [[...]], index: number}`.
 * `addRow` es contract=outbound — no hay inbound bindings, no capturamos
 * identity. Preservamos `index` y `values` flat en fields para audit.
 */
function parseAddRowResponse(rec: unknown): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { values?: unknown; index?: unknown };
  const fields: Record<string, unknown> = {};
  if (typeof r.index === 'number') fields.index = r.index;
  if (Array.isArray(r.values)) fields.values = r.values;
  return { fields, identity: null, raw: rec };
}

/**
 * Parser para una row (de getRows batch o lookup single).
 *
 * Excel Tables row shape: `{values: [[col1, col2, col3]], index: N}` —
 * el `values` es 2D matrix con UNA inner row (siempre).
 *
 * Aplana usando `columns` del snapshot: cada cell value → `fields[col.name]`.
 * Si no hay columns (snapshot stub), aplanamos con keys numéricos
 * (`col_0`, `col_1`, ...) — best-effort para tests.
 *
 * `captureIdentity` (lookup): si true, captura el primer value como
 * identity.externalId (Path A — el value match-criterio se preserva).
 */
function parseRowItem(
  rec:             unknown,
  columns:         ExcelColumnDescriptor[] | undefined,
  captureIdentity: boolean = false,
): ParsedResponseItem {
  if (typeof rec !== 'object' || rec === null) {
    return { fields: {}, identity: null, raw: rec };
  }
  const r = rec as { values?: unknown; index?: unknown };

  // Extract the inner row — Excel returns `[[col1, col2, ...]]`
  const inner = Array.isArray(r.values) && Array.isArray(r.values[0])
    ? (r.values[0] as unknown[])
    : Array.isArray(r.values)
      ? (r.values as unknown[])
      : [];

  const fields: Record<string, unknown> = {};
  if (columns && columns.length > 0) {
    // Map by column index → name
    for (const col of columns) {
      fields[col.name] = inner[col.index] ?? null;
    }
  } else {
    // Fallback: numeric keys
    for (let i = 0; i < inner.length; i++) {
      fields[`col_${i}`] = inner[i];
    }
  }

  // Preserve raw rowIndex (útil para inbound bindings que quieren la fila #).
  if (typeof r.index === 'number') {
    fields.rowIndex = r.index;
  }

  let identity: ParsedResponseItem['identity'] = null;
  if (captureIdentity) {
    // For lookup: preserve the rowIndex como externalId surrogate.
    if (typeof r.index === 'number') {
      identity = { externalId: String(r.index) };
    }
  }

  return { fields, identity, raw: rec };
}

/** Helper de identityKind explícito (paralelo a los otros adapters). */
export function excelIdentityKindFor(
  resource:  string,
  operation: string,
): Identity['kind'] {
  return excelHandshakeAdapter.actionProfile(resource, operation).identityKind;
}

export { decodeCursor, encodeCursor };

// ──────────────────────────────────────────────────────────────────
// Auto-registro en el adapter registry (side-effect del import)
// ──────────────────────────────────────────────────────────────────
import { register as registerHandshakeAdapter } from './registry';
registerHandshakeAdapter(excelHandshakeAdapter);
