// ═══════════════════════════════════════════════════════════════════
// editor/OutboundEditor.helpers.ts — Fase 5.6
//
// Lógica pura del OutboundEditor. Cada outbound binding ahora tiene
// shape rich (id, source: BindingSource, serviceField, required, ...)
// y el editor delega la edición de `source` al BindingSourceEditor.
//
// Cambio de modelo respecto a Fase 5.1
// ────────────────────────────────────
// Fase 5.1: el editor iteraba por OT properties → 1 row por property,
// source siempre kind='property'.
//
// Fase 5.6: el editor itera por bindings → cualquier source kind,
// múltiples rows por OT property si el user quiere, etc.
// ═══════════════════════════════════════════════════════════════════

import type {
  BindingSource,
  HandshakeDraftOutboundBinding as OutboundBinding,
} from '../types';

// ──────────────────────────────────────────────────────────────────
// Defaults
// ──────────────────────────────────────────────────────────────────

export interface OutboundBindingDefaults {
  serviceField?:      string;
  serviceNativeType?: string;
  required?:          boolean;
  source?:            BindingSource;
  sortOrder?:         number;
}

/**
 * Shape default para una nueva row. El id se asigna al añadir
 * (`addOutboundBinding`), no aquí, para mantener esta función pura/
 * determinista para tests.
 */
export function defaultOutboundBinding(
  opts: OutboundBindingDefaults = {},
): Omit<OutboundBinding, 'id'> {
  return {
    serviceField:      opts.serviceField      ?? '',
    serviceNativeType: opts.serviceNativeType ?? '',
    required:          opts.required          ?? false,
    source:            opts.source            ?? { kind: 'property', otProperty: '' },
    sortOrder:         opts.sortOrder         ?? 0,
  };
}

// ──────────────────────────────────────────────────────────────────
// CRUD inmutable per row (id-keyed)
// ──────────────────────────────────────────────────────────────────

/**
 * Append una nueva binding al final con id generado. Asigna sortOrder
 * = current.length para preservar orden visual.
 */
export function addOutboundBinding(
  current: OutboundBinding[],
  generateId: () => string = () => globalThis.crypto?.randomUUID?.() ?? fallbackUUID(),
  defaults: OutboundBindingDefaults = {},
): OutboundBinding[] {
  const newRow: OutboundBinding = {
    id: generateId(),
    ...defaultOutboundBinding({ ...defaults, sortOrder: current.length }),
  };
  return [...current, newRow];
}

export function removeOutboundBinding(
  current: OutboundBinding[],
  id:      string,
): OutboundBinding[] {
  return current
    .filter((b) => b.id !== id)
    .map((b, i) => ({ ...b, sortOrder: i }));  // renumber sortOrder
}

export function updateOutboundBinding(
  current: OutboundBinding[],
  id:      string,
  partial: Partial<OutboundBinding>,
): OutboundBinding[] {
  return current.map((b) =>
    b.id === id ? { ...b, ...partial, id: b.id } : b,
  );
}

/**
 * Reorder por drag-and-drop. fromIndex y toIndex son posiciones
 * visuales (0-based). Renumerea sortOrder al final.
 */
export function reorderOutboundBindings(
  current: OutboundBinding[],
  fromIndex: number,
  toIndex:   number,
): OutboundBinding[] {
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

export interface OutboundRowError {
  id:      string;
  message: string;
}

/**
 * Errores per-row. Devuelve un array de issues; vacío = todos válidos.
 *
 * Reglas (sub-set del backend):
 *   · serviceField no puede ser vacío (DB UNIQUE no admite '')
 *   · si required, source debe tener kind declarado
 *   · duplicados de serviceField → error en TODAS las dups (DB UNIQUE)
 */
export function validateOutboundBindings(
  bindings: OutboundBinding[],
): OutboundRowError[] {
  const errors: OutboundRowError[] = [];

  // 1) serviceField no vacío + source declarado para required
  for (const b of bindings) {
    if (!b.serviceField || !b.serviceField.trim()) {
      errors.push({
        id: b.id ?? '',
        message: 'Service field name is required.',
      });
      continue;
    }
    if (b.required && !b.source) {
      errors.push({
        id: b.id ?? '',
        message: 'Required binding has no source declared.',
      });
    }
  }

  // 2) Duplicates en serviceField (UNIQUE en DB)
  const fieldCounts = new Map<string, number>();
  for (const b of bindings) {
    const f = b.serviceField?.trim();
    if (!f) continue;
    fieldCounts.set(f, (fieldCounts.get(f) ?? 0) + 1);
  }
  for (const b of bindings) {
    const f = b.serviceField?.trim();
    if (!f) continue;
    if ((fieldCounts.get(f) ?? 0) > 1) {
      errors.push({
        id: b.id ?? '',
        message: `Duplicate service field '${f}'.`,
      });
    }
  }

  return errors;
}

/**
 * Snapshot resumen de errores por row (Map id → primer error).
 * Útil para mostrar inline al lado del row sin tener que filtrar.
 */
export function errorsByRowId(
  errors: OutboundRowError[],
): Map<string, string> {
  const map = new Map<string, string>();
  for (const e of errors) {
    if (!map.has(e.id)) map.set(e.id, e.message);
  }
  return map;
}

// ──────────────────────────────────────────────────────────────────
// Helpers privados
// ──────────────────────────────────────────────────────────────────

function fallbackUUID(): string {
  // Solo se ejecuta en entornos sin crypto.randomUUID (test, old runtime).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
