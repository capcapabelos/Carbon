// ═══════════════════════════════════════════════════════════════════
// editor/InboundEditor.helpers.ts — Fase 5.7
//
// Lógica pura del InboundEditor. Cada inbound binding es un mapeo:
//
//   serviceField (del response) → otProperty (del OT)
//   + otDataType (canonical, auto-inferido del nativeType del schema)
//   + normalization opcional (lower/upper/trim/normalize_email/
//     normalize_phone/parse_date)
//   + fallback opcional (BindingSource — UI v1 oculto)
//
// El editor NO expone `fallback` (forward-compat slot, requiere refactor
// async de applyInbound — Fase 9.x). Si llega en data legacy/manual,
// el UI lo preserva pero no lo muestra editable.
// ═══════════════════════════════════════════════════════════════════

import type {
  CanonicalDataType,
  HandshakeDraftInboundBinding as InboundBinding,
  NormalizationRule,
} from '../types';

// ──────────────────────────────────────────────────────────────────
// Normalization operators disponibles en UI
// ──────────────────────────────────────────────────────────────────
//
// Lista 1:1 con `NormalizationRule.operator` del backend. Si el
// backend añade nuevos operators, actualizar aquí también.

export const NORMALIZATION_OPERATORS: ReadonlyArray<NormalizationRule['operator']> = [
  'lower',
  'upper',
  'trim',
  'normalize_email',
  'normalize_phone',
  'parse_date',
];

export const NORMALIZATION_OPERATOR_LABELS: Record<NormalizationRule['operator'], string> = {
  lower:            'lower — toLowerCase',
  upper:            'upper — toUpperCase',
  trim:             'trim — strip whitespace',
  normalize_email:  'normalize_email — trim + lowercase',
  normalize_phone:  'normalize_phone — strip non-digits (keep leading +)',
  parse_date:       'parse_date — coerce to ISO',
};

// ──────────────────────────────────────────────────────────────────
// otDataType inference (best-effort)
// ──────────────────────────────────────────────────────────────────
//
// El backend conoce el mapping nativeType → canonical via cada
// `HandshakeServiceAdapter.nativeTypeToCanonical()`. El UI recibe
// la función como prop (Fase 5.10 cuando AirtableUIAdapter exista).
// Por defecto, fallback a 'String' (siempre safe).

export type InferOtDataTypeFn = (nativeType: string) => CanonicalDataType | null;

export function inferOtDataType(
  nativeType: string,
  inferFn?:   InferOtDataTypeFn,
): CanonicalDataType {
  if (!nativeType) return 'String';
  if (inferFn) {
    const inferred = inferFn(nativeType);
    if (inferred) return inferred;
  }
  // Fallback heurístico genérico — buenos defaults sin conocer el servicio.
  // Útil hasta que el adapter UI esté wireado.
  const lower = nativeType.toLowerCase();
  if (lower.includes('boolean'))   return 'Boolean';
  if (lower.includes('checkbox'))  return 'Boolean';
  // phone/email/url are String refinements (the dedicated canonical
  // types were retired). Match phone before the numeric check so
  // "phoneNumber" doesn't false-match the `number` substring.
  if (lower.includes('phone'))     return 'String';
  if (lower.includes('email'))     return 'String';
  if (lower.includes('url'))       return 'String';
  if (lower.includes('number'))    return 'Double';
  if (lower.includes('integer'))   return 'Integer';
  if (lower.includes('decimal'))   return 'Decimal';
  if (lower.includes('currency'))  return 'Decimal';
  if (lower.includes('datetime')   || lower.includes('timestamp')) return 'Timestamp';
  if (lower.includes('date'))      return 'Date';
  if (lower.includes('time'))      return 'Time';
  if (lower.includes('attachment') || lower.includes('media')) return 'Attachment';
  if (lower.includes('json')       || lower.includes('object')) return 'Object';
  if (lower.includes('array')      || lower.includes('list'))   return 'Array';
  return 'String';
}

// ──────────────────────────────────────────────────────────────────
// Defaults
// ──────────────────────────────────────────────────────────────────

export interface InboundBindingDefaults {
  serviceField?:      string;
  serviceNativeType?: string;
  otProperty?:        string;
  otDataType?:        CanonicalDataType;
  normalization?:     NormalizationRule;
  sortOrder?:         number;
}

/** Shape default sin id (caller asigna en `addInboundBinding`). */
export function defaultInboundBinding(
  opts: InboundBindingDefaults = {},
): Omit<InboundBinding, 'id'> {
  return {
    serviceField:      opts.serviceField      ?? '',
    serviceNativeType: opts.serviceNativeType ?? '',
    otProperty:        opts.otProperty        ?? '',
    otDataType:        opts.otDataType        ?? inferOtDataType(opts.serviceNativeType ?? ''),
    normalization:     opts.normalization,    // optional — undefined preserva
    sortOrder:         opts.sortOrder         ?? 0,
  };
}

// ──────────────────────────────────────────────────────────────────
// CRUD inmutable
// ──────────────────────────────────────────────────────────────────

export function addInboundBinding(
  current: InboundBinding[],
  generateId: () => string = () => globalThis.crypto?.randomUUID?.() ?? fallbackUUID(),
  defaults: InboundBindingDefaults = {},
): InboundBinding[] {
  const newRow: InboundBinding = {
    id: generateId(),
    ...defaultInboundBinding({ ...defaults, sortOrder: current.length }),
  };
  return [...current, newRow];
}

export function removeInboundBinding(
  current: InboundBinding[],
  id:      string,
): InboundBinding[] {
  return current
    .filter((b) => b.id !== id)
    .map((b, i) => ({ ...b, sortOrder: i }));
}

export function updateInboundBinding(
  current: InboundBinding[],
  id:      string,
  partial: Partial<InboundBinding>,
): InboundBinding[] {
  return current.map((b) =>
    b.id === id ? { ...b, ...partial, id: b.id } : b,
  );
}

/**
 * Cuando el user cambia el serviceField de una row, opcionalmente
 * auto-recalcula `otDataType` desde el schema snapshot (si está
 * disponible). Si el user ya ajustó `otDataType` manualmente, no
 * sobrescribimos — solo aplica si el current matches el inferido.
 */
export function updateServiceFieldWithAutoType(
  current:  InboundBinding[],
  id:       string,
  serviceField: string,
  serviceNativeType: string,
  inferFn?: InferOtDataTypeFn,
): InboundBinding[] {
  return current.map((b) => {
    if (b.id !== id) return b;
    const inferredFromOld = inferOtDataType(b.serviceNativeType, inferFn);
    const userOverrode = b.otDataType !== inferredFromOld;
    const newOtDataType = userOverrode
      ? b.otDataType
      : inferOtDataType(serviceNativeType, inferFn);
    return {
      ...b,
      serviceField,
      serviceNativeType,
      otDataType: newOtDataType,
    };
  });
}

export function reorderInboundBindings(
  current: InboundBinding[],
  fromIndex: number,
  toIndex:   number,
): InboundBinding[] {
  if (fromIndex === toIndex) return current;
  if (fromIndex < 0 || fromIndex >= current.length) return current;
  if (toIndex < 0   || toIndex   >= current.length) return current;
  const next = [...current];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((b, i) => ({ ...b, sortOrder: i }));
}

// ──────────────────────────────────────────────────────────────────
// Validation local — sub-set de /api/handshake/validate
// ──────────────────────────────────────────────────────────────────

export interface InboundRowError {
  id:      string;
  message: string;
}

/**
 * Reglas:
 *   · serviceField requerido (DB UNIQUE no admite '')
 *   · otProperty requerido (sin él no se materializa nada)
 *   · duplicados de otProperty → DB UNIQUE constraint
 */
export function validateInboundBindings(
  bindings: InboundBinding[],
): InboundRowError[] {
  const errors: InboundRowError[] = [];

  for (const b of bindings) {
    if (!b.serviceField || !b.serviceField.trim()) {
      errors.push({
        id: b.id ?? '',
        message: 'Service field name is required.',
      });
      continue;  // skip otros checks de esta row hasta que tenga serviceField
    }
    if (!b.otProperty || !b.otProperty.trim()) {
      errors.push({
        id: b.id ?? '',
        message: 'OT property is required.',
      });
    }
  }

  // Duplicates en otProperty (UNIQUE en DB)
  const propCounts = new Map<string, number>();
  for (const b of bindings) {
    const p = b.otProperty?.trim();
    if (!p) continue;
    propCounts.set(p, (propCounts.get(p) ?? 0) + 1);
  }
  for (const b of bindings) {
    const p = b.otProperty?.trim();
    if (!p) continue;
    if ((propCounts.get(p) ?? 0) > 1) {
      errors.push({
        id: b.id ?? '',
        message: `Duplicate OT property '${p}'.`,
      });
    }
  }

  return errors;
}

export function errorsByRowId(
  errors: InboundRowError[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of errors) {
    if (!map.has(e.id)) map.set(e.id, e.message);
  }
  return map;
}

// ──────────────────────────────────────────────────────────────────
// Normalization helpers
// ──────────────────────────────────────────────────────────────────

/** Helper para construir/limpiar normalization en un binding. */
export function setNormalization(
  binding: InboundBinding,
  operator: NormalizationRule['operator'] | null,
): InboundBinding {
  if (operator === null) {
    // Remove normalization keeping rest of binding intact.
    const { normalization: _drop, ...rest } = binding;
    return rest as InboundBinding;
  }
  return {
    ...binding,
    normalization: { operator },
  };
}

// ──────────────────────────────────────────────────────────────────
// Helpers privados
// ──────────────────────────────────────────────────────────────────

function fallbackUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
