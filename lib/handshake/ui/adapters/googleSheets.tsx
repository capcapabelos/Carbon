// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/googleSheets.tsx — Fase 10.5
//
// Cuarto HandshakeUIAdapter del paradigma. Sigue el patrón de
// `googleBigQuery.tsx` (locators chain de 2 + validateBody con error/
// warning severities) extendido con las decisiones Sheets-specific:
//
//   1. Schema-less drift detection vía binding validation: warning
//      cuando un outbound binding referencia un column que no existe
//      en el snapshot (señal de schema drift, typo, o columna agregada
//      post-sign).
//
//   2. `update` identity validation: regex /^[A-Z]+\d+$/i para A1
//      cell notation. Catch precoz vs error opaco en runtime de
//      Sheets API.
//
//   3. `appendOrUpdate` arity=1 enforcement: Sheets API matchea por
//      una sola columna; identity.mergeKeys.length !== 1 falla loud.
//      Plus: el merge key debe referenciar un column existente en el
//      snapshot.
//
//   4. `update` unbound columns warning: dado que la operación es
//      "row replacement" (Sheets PUT /values escribe el array completo),
//      columnas no bound se LIMPIAN. Warning visible para que el user
//      decida (pattern paternalismo-bajo, mismo que BQ cost guard).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `SHEETS_PROFILES` debe permanecer en sync con
// `lib/handshake/adapters/googleSheets.ts:ACTION_PROFILES`. Tests
// validan la parity automáticamente.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { registerUIAdapter } from './registry';
import type {
  FieldDescriptorProps,
  HandshakeUIAdapter,
  LocatorDescriptor,
  UIActionProfile,
} from './types';
import type {
  GoogleSheetsSchemaData,
  HandshakeDraft,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (resource='sheet')
// ──────────────────────────────────────────────────────────────────
//
// 4 ops handshake-driven. `staticResponseFields=[]` porque Sheets no
// añade metadata implícita a la response (a diferencia de Airtable's
// id/createdTime). El user mappea columns explícitas vía inbound bindings
// desde el snapshot descubierto.

type SheetProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

const SHEETS_PROFILES: Record<string, SheetProfileTemplate> = {
  read: {
    contract:      'inbound',
    needsIdentity: false,
    identityKind:  'insertOnly',
    hasOutbound:   true,    // system fields (range, headerRow, etc.) bindeable
    hasInbound:    true,
    batchInbound:  true,
    staticResponseFields: [],
  },
  append: {
    contract:      'outbound',
    needsIdentity: false,
    identityKind:  'none',
    hasOutbound:   true,
    hasInbound:    false,
    batchInbound:  false,
    staticResponseFields: [],
  },
  appendOrUpdate: {
    contract:      'reciprocal',
    needsIdentity: true,
    identityKind:  'fieldMatch',
    hasOutbound:   true,
    hasInbound:    true,
    batchInbound:  false,
    staticResponseFields: [],
  },
  update: {
    contract:      'outbound',
    needsIdentity: true,
    identityKind:  'externalId',
    hasOutbound:   true,
    hasInbound:    false,
    batchInbound:  false,
    staticResponseFields: [],
  },
};

export const GOOGLE_SHEETS_OPERATIONS: ReadonlyArray<string> = [
  'read', 'append', 'appendOrUpdate', 'update',
];

// ──────────────────────────────────────────────────────────────────
// Locators — spreadsheet → sheet
// ──────────────────────────────────────────────────────────────────

interface SheetsSpreadsheetRow {
  id:           string;
  name:         string;
  modifiedTime?: string;
}
interface SheetsSheetRow {
  id:          number;
  title:       string;
  rowCount?:   number;
  columnCount?: number;
  type:        'GRID' | 'OBJECT' | 'UNKNOWN';
}

function parseSheetsEnvelope<T>(
  json: unknown, listKey: 'spreadsheets' | 'sheets',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Google Sheets ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Google Sheets ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

/**
 * Format a modifiedTime ISO string como `· modified <yyyy-mm-dd>` para
 * el dropdown label. Defensivo si el ISO está malformado.
 */
function formatModifiedSuffix(isoTime?: string): string {
  if (!isoTime) return '';
  // Take just the YYYY-MM-DD prefix — más estable que rendering relativo
  // sin lib externa, suficiente para distinguir spreadsheets stale vs frescos.
  const m = isoTime.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? ` · modified ${m[1]}` : '';
}

export const googleSheetsLocators: LocatorDescriptor[] = [
  {
    id: 'spreadsheetId',
    label: 'Spreadsheet',
    placeholder: '— select Google Sheet —',
    hint: 'Drive file accessible to the credential.',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/googleSheets/spreadsheets?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseSheetsEnvelope<SheetsSpreadsheetRow>(json, 'spreadsheets');
      return items.map((s) => ({
        value: s.id,
        label: `${s.name}${formatModifiedSuffix(s.modifiedTime)}`,
      }));
    },
  },
  {
    id: 'sheetTitle',
    label: 'Sheet',
    parentLocatorId: 'spreadsheetId',
    placeholder: '— select sheet (tab) —',
    hint: 'Pestaña dentro del spreadsheet. Solo se listan sheets de tipo GRID.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const spreadsheetId = parentValues.spreadsheetId;
      if (!spreadsheetId) return null;
      return (
        `/api/services/googleSheets/sheets` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&spreadsheetId=${encodeURIComponent(spreadsheetId)}`
      );
    },
    parseResponse: (json) => {
      const items = parseSheetsEnvelope<SheetsSheetRow>(json, 'sheets');
      // Filter a GRID — OBJECT sheets son charts/forms, no queryables.
      return items
        .filter((s) => s.type === 'GRID')
        .map((s) => ({
          value: s.title,
          label: s.rowCount != null
            ? `${s.title} · ${s.rowCount} rows`
            : s.title,
        }));
    },
  },
];

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un column del schema
// ──────────────────────────────────────────────────────────────────
//
// Recibe row de `serviceData.fields[]` (shape `GoogleSheetsFieldDescriptor`).
// Render: name + nativeType chip + A1 column letter + observedCount badge.

interface SheetsFieldShape {
  name?:          unknown;
  position?:      unknown;
  nativeType?:    unknown;
  observedCount?: unknown;
}

function isSheetsField(value: unknown): value is SheetsFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { position?: unknown }).position === 'number' &&
    typeof (value as { nativeType?: unknown }).nativeType === 'string'
  );
}

/**
 * Convert 0-indexed column position → A1 column letter.
 *   0 → 'A', 25 → 'Z', 26 → 'AA', 51 → 'AZ', 52 → 'BA'.
 */
export function columnIndexToLetter(idx: number): string {
  if (!Number.isInteger(idx) || idx < 0) return '';
  let letter = '';
  let n = idx;
  while (n >= 0) {
    letter = String.fromCharCode((n % 26) + 65) + letter;
    n = Math.floor(n / 26) - 1;
  }
  return letter;
}

export function GoogleSheetsFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isSheetsField(field)) return null;
  const name      = String(field.name);
  const nativeRaw = String(field.nativeType);
  const position  = field.position as number;
  const nativeChip = nativeRaw.startsWith('googlesheets:')
    ? nativeRaw.slice('googlesheets:'.length)
    : nativeRaw;
  const observed  = typeof field.observedCount === 'number' ? field.observedCount : null;
  const isReadOnly = nativeRaw === 'googlesheets:formula' || nativeRaw === 'googlesheets:error';
  const colLetter = columnIndexToLetter(position);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{nativeChip}</span>
        {colLetter && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0, 0, 0, 0.05)',
            color: 'rgba(0, 0, 0, 0.55)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}>
            col {colLetter}
          </span>
        )}
        {isReadOnly && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0,0,0,0.06)',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            read-only
          </span>
        )}
        {observed !== null && observed > 0 && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(0, 0, 0, 0.05)',
            color: 'rgba(0, 0, 0, 0.55)',
          }}>
            {observed}× sampled
          </span>
        )}
        {observed === 0 && (
          <span style={{
            fontSize: 9,
            padding: '1px 5px',
            borderRadius: 3,
            background: 'rgba(220, 150, 0, 0.12)',
            color: '#a07020',
            textTransform: 'uppercase',
            letterSpacing: 0.4,
          }}>
            no samples
          </span>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 10.5
// ──────────────────────────────────────────────────────────────────
//
// Reglas Sheets-specific que el core no puede expresar. Idempotente,
// cheap, sync — sin async/fetch/side-effects.

const SHEETS_HANDSHAKE_OPS = new Set(['read', 'append', 'appendOrUpdate', 'update']);

const SHEETS_SYSTEM_FIELDS = new Set([
  'spreadsheetId', 'sheetName', 'range', 'headerRow', 'firstDataRow',
  'valueInputOption', 'valueRenderOption', 'matchColumn',
]);

// NOTE: A1 cell notation regex check de `update` identity NO vive en
// validateBody — el draft Identity solo tiene `otProperty + serviceField`,
// no el value resuelto. El check vive en el backend adapter
// `assembleRequest` (Fase 10.3) usando ResolvedIdentity.value.

export function validateGoogleSheetsBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!SHEETS_HANDSHAKE_OPS.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as GoogleSheetsSchemaData | undefined;
  const fields = data?.fields ?? [];
  const fieldNames = new Set(fields.map((f) => f.name));
  const outbound = draft.outbound ?? [];
  const sheetTitle = data?.sheet?.title ?? '<sheet>';

  // ──────────────────────────────────────────────────────────────
  // 1. Drift detection (warning) — outbound binding referencia
  //    un column que no existe en el snapshot.
  // ──────────────────────────────────────────────────────────────
  if (fields.length > 0) {
    for (const b of outbound) {
      if (SHEETS_SYSTEM_FIELDS.has(b.serviceField)) continue;
      if (!fieldNames.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of '${sheetTitle}'. Schema may have drifted — ` +
            `consider re-discovering the sheet schema.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // 2. appendOrUpdate: arity=1 + merge key column exists
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'appendOrUpdate' && draft.identity.kind === 'fieldMatch') {
    const mergeKeys = draft.identity.mergeKeys;
    if (mergeKeys.length !== 1) {
      const verb = mergeKeys.length > 1 ? 'Remove' : 'Add';
      const diff = Math.abs(1 - mergeKeys.length);
      issues.push({
        severity: 'error',
        path:     '$.identity.mergeKeys',
        code:     'invalid_identity',
        message:
          `appendOrUpdate requires exactly 1 merge key (Sheets matches by single ` +
          `column); got ${mergeKeys.length}. ${verb} ${diff} to match.`,
      });
    } else if (fields.length > 0) {
      // Single merge key — check that its serviceField exists in snapshot.
      const mk = mergeKeys[0];
      const binding = outbound.find((b) => b.id === mk.outboundBindingId);
      if (binding && !SHEETS_SYSTEM_FIELDS.has(binding.serviceField)
          && !fieldNames.has(binding.serviceField)) {
        issues.push({
          severity: 'error',
          path:     '$.identity.mergeKeys[0]',
          code:     'missing_outbound_for_merge_key',
          message:
            `Merge key references column '${binding.serviceField}' which doesn't ` +
            `exist in '${sheetTitle}'. matchColumn would silently never find a row, ` +
            `causing every call to fall through to append. Pick a column from the ` +
            `snapshot or re-discover.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // 3. Empty header columns en snapshot → warning
  //    Sheet con headers como ['Name', '', 'Email'] genera fields con
  //    name=''. El executor read filtra (`if (h)` línea 262) — safe
  //    en read path. Pero outbound bindings con serviceField='' son
  //    silent corruption (binding ignorado). Warning para que el user
  //    re-discover o sane las headers.
  // ──────────────────────────────────────────────────────────────
  const emptyHeaderCount = fields.filter((f) => !f.name).length;
  if (emptyHeaderCount > 0) {
    issues.push({
      severity: 'warning',
      path:     '$.serviceSchemaSnapshot.fields',
      code:     'unknown_service_field',
      message:
        `Snapshot of '${sheetTitle}' contains ${emptyHeaderCount} column${emptyHeaderCount === 1 ? '' : 's'} ` +
        `with empty header. Read paths skip them safely, but outbound bindings to empty-name ` +
        `columns will be silently ignored. Add headers to those columns and re-discover.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // 4. matchColumn static value drift detection
  //    Cuando el user bindea matchColumn con source kind='static' y el
  //    valor literal no coincide con ninguna column del snapshot,
  //    el executor falla silently a append (matchColumn nunca matchea).
  //    Solo aplicable a appendOrUpdate.
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'appendOrUpdate' && fields.length > 0) {
    const matchColumnBinding = outbound.find((b) => b.serviceField === 'matchColumn');
    if (matchColumnBinding?.source.kind === 'static') {
      const v = matchColumnBinding.source.value;
      if (typeof v === 'string' && v.length > 0 && !fieldNames.has(v)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound.matchColumn',
          code:     'unknown_service_field',
          message:
            `matchColumn binding has static value '${v}' which doesn't exist as a column ` +
            `in '${sheetTitle}'. The executor will never find a match and every call will ` +
            `silently fall through to append. Use a column from the snapshot or re-discover.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // 5. update: unbound columns warning (will be cleared)
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'update' && fields.length > 0) {
    const boundFieldNames = new Set(
      outbound
        .filter((b) => !SHEETS_SYSTEM_FIELDS.has(b.serviceField))
        .map((b) => b.serviceField),
    );
    const unbound = fields.filter((f) => !boundFieldNames.has(f.name));
    if (unbound.length > 0) {
      const sample = unbound.slice(0, 3).map((f) => `'${f.name}'`).join(', ');
      const rest = unbound.length > 3 ? `, +${unbound.length - 3} more` : '';
      const noun = unbound.length === 1 ? 'column' : 'columns';
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `update will write empty values to ${unbound.length} unbound ${noun} ` +
          `(${sample}${rest}), clearing existing data. Add bindings for those ` +
          `columns to preserve them.`,
      });
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const googleSheetsUIAdapter: HandshakeUIAdapter = {
  service:     'googlesheets',
  displayName: 'Google Sheets',

  actionProfile(resource, operation) {
    if (resource !== 'sheet') return null;
    const tpl = SHEETS_PROFILES[operation];
    if (!tpl) return null;
    return { service: 'googlesheets', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    if (resource !== 'sheet') return [];
    return [...GOOGLE_SHEETS_OPERATIONS];
  },

  supportedResources() {
    return ['sheet'];
  },

  locators:        googleSheetsLocators,
  FieldDescriptor: GoogleSheetsFieldDescriptor,
  validateBody:    validateGoogleSheetsBody,
  // Sin NativeTypeConfig — Sheets cells son atómicos, no hay STRUCT/JSON
  // como BQ/DynamoDB. JSON-stringified data va via :string + transform.
};

registerUIAdapter(googleSheetsUIAdapter);
