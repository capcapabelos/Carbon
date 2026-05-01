// ═══════════════════════════════════════════════════════════════════
// lib/handshake/ui/adapters/excel.tsx — Fase 14.5
//
// Octavo HandshakeUIAdapter — Microsoft Excel 365 / Tables (Fase 14
// baseline). 3 ops handshake-driven sobre 1 resource (`table`). Mismo
// paradigma que Salesforce/HubSpot/Dynamics adaptado a las quirks de
// Excel Tables: schema explícito + sample-based type inference (formula
// y error son read-only siempre).
//
// Sincronización con backend
// ──────────────────────────
// El matrix `EXCEL_PROFILES_MATRIX` debe permanecer en sync con
// `lib/handshake/adapters/excel.ts:ACTION_PROFILES`. Tests validan
// parity automáticamente.
//
// Decisiones Fase 14.0-14.4 implementadas
// ────────────────────────────────────────
//   1. Locator chain de 2: `workbookId` (root, list .xlsx files del drive)
//      + `tableName` (parent: workbookId, scope workbook-wide).
//      Sin `worksheetId` locator — Excel Tables son entidades workbook-
//      wide en Graph API; el user no debería tener que conocer la sheet
//      donde vive la table.
//   2. FieldDescriptor render con chips: `formula` (read-only), `error`
//      (read-only warning), inferredType, observedCount badge.
//   3. NativeTypeConfig minimalista: Excel cells son scalar — boolean
//      dropdown, number/date text input, no JSON editors (Excel no tiene
//      enum/JSON/lookup native types).
//   4. validateBody con 6 rules: identity para lookup, lookupColumn
//      binding presence + value valid, read-only fields rejection
//      (formula/error), drift detection, addRow non-empty bindings,
//      observedCount low-coverage warning.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React from 'react';
import { registerUIAdapter } from './registry';
import type {
  FieldDescriptorProps,
  HandshakeUIAdapter,
  LocatorDescriptor,
  NativeTypeConfigProps,
  UIActionProfile,
} from './types';
import type {
  ExcelColumnDescriptor,
  ExcelInferredTypeDescriptor,
  ExcelSchemaData,
  HandshakeDraft,
  HandshakeValidationIssue,
} from '@/lib/handshake/types';

// ──────────────────────────────────────────────────────────────────
// Action profile matrix (3 ops via generator)
// ──────────────────────────────────────────────────────────────────

type ExcelProfileTemplate = Omit<UIActionProfile, 'service' | 'resource' | 'operation'>;

// Excel Tables row response include `index` (rowIndex) — fila siempre presente.
const EXCEL_RESPONSE_FIELDS = ['index'];

function makeTableProfilesUI(): Record<string, ExcelProfileTemplate> {
  return {
    addRow: {
      contract: 'outbound',
      needsIdentity: false, identityKind: 'none',
      hasOutbound: true, hasInbound: false, batchInbound: false,
      staticResponseFields: EXCEL_RESPONSE_FIELDS,
    },
    getRows: {
      contract: 'inbound',
      needsIdentity: false, identityKind: 'insertOnly',
      hasOutbound: true, hasInbound: true, batchInbound: true,
      staticResponseFields: EXCEL_RESPONSE_FIELDS,
    },
    lookup: {
      contract: 'inbound',
      needsIdentity: true, identityKind: 'externalId',
      hasOutbound: true, hasInbound: true, batchInbound: false,
      staticResponseFields: EXCEL_RESPONSE_FIELDS,
    },
  };
}

const EXCEL_PROFILES_MATRIX: Record<string, Record<string, ExcelProfileTemplate>> = {
  table: makeTableProfilesUI(),
};

export const EXCEL_RESOURCES: ReadonlyArray<string> = ['table'];

export const EXCEL_OPERATIONS_PER_RESOURCE: Record<string, ReadonlyArray<string>> = {
  table: ['addRow', 'getRows', 'lookup'],
};

// ──────────────────────────────────────────────────────────────────
// Locators — workbookId (root) + tableName (parent: workbookId)
// ──────────────────────────────────────────────────────────────────

interface ExcelWorkbookRow {
  id:                   string;
  name:                 string;
  webUrl?:              string;
  size?:                number;
  lastModifiedDateTime?: string;
}

interface ExcelTableRow {
  id:           string;
  name:         string;
  showHeaders?: boolean;
  worksheetId?: string;
}

function parseExcelEnvelope<T>(
  json:    unknown,
  listKey: 'workbooks' | 'worksheets' | 'tables',
): T[] {
  if (!json || typeof json !== 'object') {
    throw new Error(`Empty response from Excel ${listKey} endpoint`);
  }
  const r = json as { success?: boolean; error?: string } & Record<string, unknown>;
  if (r.success === false) {
    throw new Error(r.error ?? `Excel ${listKey} request failed`);
  }
  const list = r[listKey];
  if (!Array.isArray(list)) {
    throw new Error(`Response missing '${listKey}' array`);
  }
  return list as T[];
}

export const excelLocators: LocatorDescriptor[] = [
  {
    id: 'workbookId',
    label: 'Workbook',
    placeholder: '— select Excel workbook —',
    hint: 'Excel .xlsx files in your OneDrive (sorted by recently modified). SharePoint/Teams via driveId override (Fase 15+).',
    buildFetchUrl: ({ credentialId }) =>
      `/api/services/excel/workbooks?credentialId=${encodeURIComponent(credentialId)}`,
    parseResponse: (json) => {
      const items = parseExcelEnvelope<ExcelWorkbookRow>(json, 'workbooks');
      return items.map((w) => ({
        value: w.id,
        // Show modifiedTime as hint when available — most-recent-first sorting
        // already handled by the API, this is just visible context.
        label: w.lastModifiedDateTime
          ? `${w.name} · modified ${formatRelative(w.lastModifiedDateTime)}`
          : w.name,
      }));
    },
  },
  {
    id: 'tableName',
    label: 'Table',
    parentLocatorId: 'workbookId',
    placeholder: '— select Excel Table —',
    hint: 'Tables created with Excel\'s "Insert > Table" feature. Plain ranges (sheets without Tables) → Fase 15.',
    buildFetchUrl: ({ credentialId, parentValues }) => {
      const workbookId = parentValues.workbookId;
      if (!workbookId) return null;
      return (
        `/api/services/excel/tables` +
        `?credentialId=${encodeURIComponent(credentialId)}` +
        `&workbookId=${encodeURIComponent(workbookId)}`
      );
    },
    parseResponse: (json) => {
      const items = parseExcelEnvelope<ExcelTableRow>(json, 'tables');
      return items.map((t) => ({
        // El handshake adapter consume `tableNameOrId` — preferimos `name`
        // por user-readability (asignado por user al "Insert > Table").
        value: t.name,
        label: t.name,
      }));
    },
  },
];

/**
 * Format relative time hint para workbook locator — "2 hours ago", "3 days ago".
 * Cap defensivo: timestamps >365d cae a fecha absoluta (`2024-04-15`).
 */
function formatRelative(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) return d.toISOString().slice(0, 10);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 365) return `${days}d ago`;
  return d.toISOString().slice(0, 10);
}

// ──────────────────────────────────────────────────────────────────
// FieldDescriptor slot — render rico de un Excel column
// ──────────────────────────────────────────────────────────────────

interface ExcelFieldShape {
  name?:          unknown;
  index?:         unknown;
  inferredType?:  unknown;
  nativeType?:    unknown;
  observedCount?: unknown;
}

function isExcelColumn(value: unknown): value is ExcelFieldShape {
  return (
    !!value &&
    typeof value === 'object' &&
    typeof (value as { name?: unknown }).name === 'string' &&
    typeof (value as { inferredType?: unknown }).inferredType === 'string'
  );
}

const CHIP_BASE: React.CSSProperties = {
  fontSize: 9,
  padding: '1px 5px',
  borderRadius: 3,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

export function ExcelFieldDescriptor({ field }: FieldDescriptorProps) {
  if (!isExcelColumn(field)) return null;

  const name           = String(field.name);
  const index          = typeof field.index === 'number' ? field.index : 0;
  const inferredType   = String(field.inferredType ?? 'string');
  const nativeRaw      = String(field.nativeType ?? '');
  const observedCount  = typeof field.observedCount === 'number' ? field.observedCount : 0;

  const isFormula      = inferredType === 'formula';
  const isError        = inferredType === 'error';
  const isMixed        = inferredType === 'mixed';
  const isEmpty        = inferredType === 'empty';
  const isReadOnly     = isFormula || isError;
  const lowCoverage    = observedCount > 0 && observedCount < 3;

  const nativeChip = nativeRaw.startsWith('excel:')
    ? nativeRaw.slice('excel:'.length)
    : nativeRaw;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <span style={{ fontWeight: 500 }}>{name}</span>
        <span style={{ fontSize: 10, opacity: 0.55, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>
          col {index}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7 }}>{nativeChip}</span>

        {isFormula && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.12)', color: '#a07020' }}>
            formula
          </span>
        )}
        {isError && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            error
          </span>
        )}
        {isReadOnly && (
          <span style={{ ...CHIP_BASE, background: 'rgba(180, 30, 30, 0.10)', color: '#8a1f1f' }}>
            read-only
          </span>
        )}
        {isMixed && (
          <span style={{ ...CHIP_BASE, background: 'rgba(100, 100, 100, 0.10)', color: '#666' }}>
            mixed types
          </span>
        )}
        {isEmpty && (
          <span style={{ ...CHIP_BASE, background: 'rgba(100, 100, 100, 0.08)', color: '#888' }}>
            empty sample
          </span>
        )}
        {lowCoverage && !isMixed && !isEmpty && (
          <span style={{ ...CHIP_BASE, background: 'rgba(220, 150, 0, 0.10)', color: '#a07020' }}>
            low coverage ({observedCount})
          </span>
        )}
      </div>

      {observedCount > 0 && !isMixed && !isEmpty && !lowCoverage && (
        <div style={{ fontSize: 10, opacity: 0.55 }}>
          {observedCount} sampled values matched type
        </div>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────
// NativeTypeConfig — boolean dropdown + number input + date text
// ──────────────────────────────────────────────────────────────────

const READ_ONLY_NATIVE_TYPES = new Set(['excel:formula', 'excel:error']);
const NUMBER_NATIVE_TYPES = new Set(['excel:number', 'excel:currency', 'excel:percent']);
const DATE_NATIVE_TYPES = new Set(['excel:date', 'excel:datetime']);

const INPUT_STYLE: React.CSSProperties = {
  fontSize: 11, padding: '4px 6px', borderRadius: 3,
  border: '1px solid rgba(0,0,0,0.12)', width: '100%',
};

export function ExcelNativeTypeConfig({
  nativeType, value, onChange,
}: NativeTypeConfigProps) {
  // Read-only types — display disabled hint, no editor
  if (READ_ONLY_NATIVE_TYPES.has(nativeType)) {
    return (
      <div style={{ fontSize: 10, opacity: 0.6, fontStyle: 'italic' }}>
        {nativeType === 'excel:formula' ? 'Formula values are read-only — Excel computes server-side.' : 'Error values are read-only.'}
      </div>
    );
  }

  // Boolean — dropdown true/false/null
  if (nativeType === 'excel:boolean') {
    const v = value === true ? 'true' : value === false ? 'false' : '';
    return (
      <select
        value={v}
        onChange={(e) => {
          const next = e.target.value;
          if (next === 'true')  onChange(true);
          else if (next === 'false') onChange(false);
          else onChange(null);
        }}
        style={INPUT_STYLE}
      >
        <option value="">— pick value —</option>
        <option value="true">TRUE</option>
        <option value="false">FALSE</option>
      </select>
    );
  }

  // Number / currency / percent — number input
  if (NUMBER_NATIVE_TYPES.has(nativeType)) {
    const stepHint = nativeType === 'excel:percent' ? '0.01' : 'any';
    const placeholder = nativeType === 'excel:currency' ? '0.00 (org default currency)'
                       : nativeType === 'excel:percent' ? '0.15 (= 15%)'
                       : '0';
    return (
      <input
        type="number"
        step={stepHint}
        value={typeof value === 'number' ? value : (typeof value === 'string' ? value : '')}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? null : Number(v));
        }}
        placeholder={placeholder}
        style={INPUT_STYLE}
      />
    );
  }

  // Date / datetime — text input with ISO hint
  if (DATE_NATIVE_TYPES.has(nativeType)) {
    const placeholder = nativeType === 'excel:datetime'
      ? '2026-04-15T10:30:00Z (ISO 8601)'
      : '2026-04-15 (ISO 8601 date)';
    return (
      <input
        type="text"
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        style={INPUT_STYLE}
      />
    );
  }

  // Default (string) — no special config, fall back to core text input
  return null;
}

// ──────────────────────────────────────────────────────────────────
// validateBody — Fase 14.5 (6 rules)
// ──────────────────────────────────────────────────────────────────

const EXCEL_HANDSHAKE_OPS = new Set(['addRow', 'getRows', 'lookup']);

/**
 * Fase 14.5 — system fields request-side. Estos NO son columns del
 * Excel Table; deben EXEMPT del drift warning Rule 4.
 *
 *   · Handshake adapter system fields (mirror del backend Fase 14.3)
 *   · Paging/identity helpers (singlePage, nextLink, etc.)
 *   · Column propagation (`columns`) que el adapter incluye en assemble
 *     para que parseResponse aplane row values
 *   · `body` el wrapper del addRow values (cell array pre-formado)
 */
const EXCEL_REQUEST_PARAMS = new Set([
  'workbookId', 'tableName', 'driveId',
  'lookupColumn', 'lookupValue',
  'limit', 'returnAll',
  'singlePage', 'nextLink',
  'columns', 'body',
  'useExactFieldNames',
]);

const COVERAGE_LOW_THRESHOLD = 3;

export function validateExcelBody(draft: HandshakeDraft): HandshakeValidationIssue[] {
  if (!EXCEL_HANDSHAKE_OPS.has(draft.operation)) return [];

  const issues: HandshakeValidationIssue[] = [];
  const data = draft.serviceSchemaSnapshot?.serviceData as unknown as ExcelSchemaData | undefined;
  const columns = data?.columns ?? [];
  const columnByName = new Map<string, ExcelColumnDescriptor>(
    columns.map((c) => [c.name, c]),
  );
  const outbound = draft.outbound ?? [];
  const outboundFieldNames = new Set(outbound.map((b) => b.serviceField));
  const tableName = data?.table?.name ?? draft.resource;

  // ──────────────────────────────────────────────────────────────
  // Rule 1: lookup requires externalId identity
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'lookup' && draft.identity.kind !== 'externalId') {
    issues.push({
      severity: 'error',
      path:     '$.identity',
      code:     'invalid_identity',
      message:
        `table:lookup requires externalId identity (the value to find). ` +
        `Got identity.kind='${draft.identity.kind}'.`,
    });
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 2: lookup needs lookupColumn binding + valid column name
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'lookup') {
    const lookupColBinding = outbound.find((b) => b.serviceField === 'lookupColumn');

    if (!lookupColBinding) {
      issues.push({
        severity: 'error',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `table:lookup requires outbound binding for 'lookupColumn' ` +
          `(the column name to search). Bind it via static value (always same column) ` +
          `or set identity.serviceField on the binding.`,
      });
    } else if (lookupColBinding.source.kind === 'static'
               && typeof lookupColBinding.source.value === 'string'
               && columns.length > 0) {
      const colName = lookupColBinding.source.value;
      if (!columnByName.has(colName)) {
        const preview = columns.slice(0, 5).map((c) => c.name).join(', ');
        const more = columns.length > 5 ? ', …' : '';
        issues.push({
          severity: 'error',
          path:     '$.outbound.lookupColumn',
          code:     'invalid_binding_source',
          message:
            `lookupColumn '${colName}' not found in table '${tableName}'. ` +
            `Available columns: [${preview}${more}].`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 3: Read-only fields rejection (formula/error in outbound)
  // Excel computes formulas server-side — outbound bindings to formula
  // columns will be silently overwritten by Excel's recalc engine.
  // Errors rejection es warning (puede ser transient — fórmula resolvió
  // con #REF! y user puede arreglar después).
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (EXCEL_REQUEST_PARAMS.has(b.serviceField)) continue;
    const col = columnByName.get(b.serviceField);
    if (!col) continue;  // covered by Rule 4

    if (col.inferredType === 'formula') {
      issues.push({
        severity: 'error',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Column '${b.serviceField}' is a formula — Excel computes it server-side. ` +
          `Outbound writes to formula columns are silently overwritten.`,
      });
      continue;
    }
    if (col.inferredType === 'error') {
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'invalid_binding_source',
        message:
          `Column '${b.serviceField}' currently has error values (#REF!/#NAME?/etc.). ` +
          `Bindings will succeed but may produce unexpected results — verify the underlying ` +
          `formulas are healthy.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 4: Drift detection — outbound binding to unknown column
  // ──────────────────────────────────────────────────────────────
  if (columns.length > 0) {
    for (const b of outbound) {
      if (EXCEL_REQUEST_PARAMS.has(b.serviceField)) continue;
      if (!columnByName.has(b.serviceField)) {
        issues.push({
          severity: 'warning',
          path:     '$.outbound',
          code:     'unknown_service_field',
          message:
            `Outbound binding references column '${b.serviceField}' but it doesn't ` +
            `exist in snapshot of table '${tableName}'. Schema may have drifted ` +
            `(column added/renamed in Excel) — consider re-discovering.`,
        });
      }
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 5: addRow without column bindings → empty row warning
  // ──────────────────────────────────────────────────────────────
  if (draft.operation === 'addRow' && columns.length > 0) {
    const dataBindings = outbound.filter((b) => !EXCEL_REQUEST_PARAMS.has(b.serviceField));
    if (dataBindings.length === 0) {
      issues.push({
        severity: 'warning',
        path:     '$.outbound',
        code:     'missing_required_outbound',
        message:
          `table:addRow without any column bindings will create an empty row. ` +
          `Bind at least one column.`,
      });
    }
  }

  // ──────────────────────────────────────────────────────────────
  // Rule 6: Low-coverage columns warning
  // Si user binde a una column con observedCount=0 (todos null en
  // sample) o muy bajo (<3), el inferredType puede no ser confiable —
  // signaling que el binding podría no comportarse como espera.
  // ──────────────────────────────────────────────────────────────
  for (const b of outbound) {
    if (EXCEL_REQUEST_PARAMS.has(b.serviceField)) continue;
    const col = columnByName.get(b.serviceField);
    if (!col) continue;

    if (col.inferredType === 'empty') {
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Column '${b.serviceField}' had no sample values during discovery — ` +
          `inferredType defaulted to ':string'. Re-discover with sampleSize after ` +
          `adding data, or override the nativeType manually if you know the shape.`,
      });
      continue;
    }

    if (col.inferredType === 'mixed') {
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Column '${b.serviceField}' has mixed types in sample — inferredType ` +
          `defaulted to ':string' defensively. Verify the column shape is consistent.`,
      });
      continue;
    }

    if (col.observedCount > 0 && col.observedCount < COVERAGE_LOW_THRESHOLD) {
      issues.push({
        severity: 'warning',
        path:     `$.outbound.${b.serviceField}`,
        code:     'type_mismatch',
        message:
          `Column '${b.serviceField}' has low sample coverage (${col.observedCount} ` +
          `value${col.observedCount === 1 ? '' : 's'}). The inferred type ` +
          `'${col.inferredType}' may not be representative — consider re-discovering ` +
          `with larger sampleSize.`,
      });
    }
  }

  return issues;
}

// ──────────────────────────────────────────────────────────────────
// Adapter export + auto-registro
// ──────────────────────────────────────────────────────────────────

export const excelUIAdapter: HandshakeUIAdapter = {
  service:     'excel',
  displayName: 'Microsoft Excel 365',

  actionProfile(resource, operation) {
    const tpl = EXCEL_PROFILES_MATRIX[resource]?.[operation];
    if (!tpl) return null;
    return { service: 'excel', resource, operation, ...tpl };
  },

  supportedOperations(resource) {
    return [...(EXCEL_OPERATIONS_PER_RESOURCE[resource] ?? [])];
  },

  supportedResources() {
    return [...EXCEL_RESOURCES];
  },

  locators:         excelLocators,
  FieldDescriptor:  ExcelFieldDescriptor,
  NativeTypeConfig: ExcelNativeTypeConfig,
  validateBody:     validateExcelBody,
};

registerUIAdapter(excelUIAdapter);
