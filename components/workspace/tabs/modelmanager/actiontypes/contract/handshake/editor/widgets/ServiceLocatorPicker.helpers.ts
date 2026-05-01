// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ServiceLocatorPicker.helpers.ts — Fase 5.9
//
// Lógica pura del ServiceLocatorPicker. Topological sort por
// parentLocatorId, ready-check (credentialId + parents resueltos),
// cascade reset al cambiar un parent value, y lectura/escritura
// sobre AdapterDiscoveryParams.
//
// El componente React es un thin shell sobre estos helpers.
// ═══════════════════════════════════════════════════════════════════

import type {
  LocatorDescriptor,
  LocatorFetchContext,
} from '@/lib/handshake/ui/adapters/types';
import type { AdapterDiscoveryParams } from '@/lib/handshake/adapters/types';

// ──────────────────────────────────────────────────────────────────
// Topological order
// ──────────────────────────────────────────────────────────────────

/**
 * Ordena los locators por dependencia (parent antes que child).
 * Usa Kahn's algorithm. Lanza Error si:
 *   · Hay un ciclo (parent A → B → A)
 *   · Un locator referencia un parentLocatorId inexistente
 *   · Hay ids duplicados
 */
export function topologicalOrder(
  locators: ReadonlyArray<LocatorDescriptor>,
): LocatorDescriptor[] {
  const byId = new Map<string, LocatorDescriptor>();
  for (const loc of locators) {
    if (byId.has(loc.id)) {
      throw new Error(`ServiceLocatorPicker: duplicate locator id '${loc.id}'`);
    }
    byId.set(loc.id, loc);
  }

  // Validate parent references
  for (const loc of locators) {
    if (loc.parentLocatorId !== undefined && !byId.has(loc.parentLocatorId)) {
      throw new Error(
        `ServiceLocatorPicker: locator '${loc.id}' references unknown parent '${loc.parentLocatorId}'`,
      );
    }
  }

  // In-degree map
  const inDegree = new Map<string, number>();
  for (const loc of locators) inDegree.set(loc.id, 0);
  for (const loc of locators) {
    if (loc.parentLocatorId !== undefined) {
      inDegree.set(loc.id, (inDegree.get(loc.id) ?? 0) + 1);
    }
  }

  // Children index for traversal
  const childrenOf = new Map<string, string[]>();
  for (const loc of locators) {
    if (loc.parentLocatorId !== undefined) {
      const arr = childrenOf.get(loc.parentLocatorId) ?? [];
      arr.push(loc.id);
      childrenOf.set(loc.parentLocatorId, arr);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree) if (deg === 0) queue.push(id);

  const result: LocatorDescriptor[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    result.push(byId.get(id)!);
    for (const childId of childrenOf.get(id) ?? []) {
      const next = (inDegree.get(childId) ?? 0) - 1;
      inDegree.set(childId, next);
      if (next === 0) queue.push(childId);
    }
  }

  if (result.length !== locators.length) {
    throw new Error('ServiceLocatorPicker: cycle detected in locator dependencies');
  }

  return result;
}

// ──────────────────────────────────────────────────────────────────
// Parent / child traversal
// ──────────────────────────────────────────────────────────────────

/** Devuelve los descendientes transitivos de un locator (hijos, nietos…). */
export function getDescendantIds(
  locatorId: string,
  locators: ReadonlyArray<LocatorDescriptor>,
): string[] {
  const childrenOf = new Map<string, string[]>();
  for (const loc of locators) {
    if (loc.parentLocatorId !== undefined) {
      const arr = childrenOf.get(loc.parentLocatorId) ?? [];
      arr.push(loc.id);
      childrenOf.set(loc.parentLocatorId, arr);
    }
  }

  const out: string[] = [];
  const stack = [...(childrenOf.get(locatorId) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    out.push(id);
    for (const child of childrenOf.get(id) ?? []) stack.push(child);
  }
  return out;
}

/** Cadena de ancestros (parent, grandparent…) hasta la raíz. */
export function getAncestorIds(
  locatorId: string,
  locators: ReadonlyArray<LocatorDescriptor>,
): string[] {
  const byId = new Map<string, LocatorDescriptor>();
  for (const loc of locators) byId.set(loc.id, loc);

  const out: string[] = [];
  let current = byId.get(locatorId);
  const seen = new Set<string>();
  while (current?.parentLocatorId !== undefined) {
    if (seen.has(current.parentLocatorId)) break;
    seen.add(current.parentLocatorId);
    out.push(current.parentLocatorId);
    current = byId.get(current.parentLocatorId);
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Ready check
// ──────────────────────────────────────────────────────────────────

/**
 * ¿Este locator está listo para fetch? Necesita:
 *   · credentialId no null
 *   · si tiene parent, parent value presente y no vacío
 */
export function isLocatorReady(args: {
  locator:      LocatorDescriptor;
  credentialId: string | null;
  parentValues: Record<string, string>;
}): boolean {
  const { locator, credentialId, parentValues } = args;
  if (!credentialId) return false;
  if (locator.parentLocatorId !== undefined) {
    const parentVal = parentValues[locator.parentLocatorId];
    if (!parentVal) return false;
  }
  return true;
}

/**
 * Construye el fetch context completo para un locator (credentialId
 * + valores de TODOS sus ancestros, no solo el parent inmediato —
 * útil si un locator anidado quiere referenciar el ancestor raíz).
 */
export function buildFetchContext(args: {
  locator:      LocatorDescriptor;
  credentialId: string;
  params:       AdapterDiscoveryParams;
  locators:     ReadonlyArray<LocatorDescriptor>;
}): LocatorFetchContext {
  const { locator, credentialId, params, locators } = args;
  const parentValues: Record<string, string> = {};
  for (const ancestorId of getAncestorIds(locator.id, locators)) {
    const v = extractLocatorValue(params, ancestorId);
    if (v) parentValues[ancestorId] = v;
  }
  return { credentialId, parentValues };
}

// ──────────────────────────────────────────────────────────────────
// Read / write AdapterDiscoveryParams
// ──────────────────────────────────────────────────────────────────

/**
 * Lee el value de un locator desde params. Devuelve string vacío si
 * el key no existe o no es string (silent coerce — los pickers
 * trabajan siempre con strings).
 */
export function extractLocatorValue(
  params: AdapterDiscoveryParams,
  locatorId: string,
): string {
  const v = params[locatorId];
  return typeof v === 'string' ? v : '';
}

/**
 * Escribe el value de un locator en params, limpiando el value de
 * TODOS sus descendientes (cascade reset). Esto evita combinaciones
 * inválidas tras cambiar un parent (ej. cambiar baseId limpia
 * automáticamente tableId).
 *
 * Si `value` es '' (selección vacía), también limpia descendientes.
 */
export function writeLocatorValue(args: {
  params:    AdapterDiscoveryParams;
  locatorId: string;
  value:     string;
  locators:  ReadonlyArray<LocatorDescriptor>;
}): AdapterDiscoveryParams {
  const { params, locatorId, value, locators } = args;
  const next: AdapterDiscoveryParams = { ...params };

  if (value === '') {
    delete next[locatorId];
  } else {
    next[locatorId] = value;
  }

  for (const descId of getDescendantIds(locatorId, locators)) {
    delete next[descId];
  }

  return next;
}

// ──────────────────────────────────────────────────────────────────
// Validación final del set de locators (todos resueltos)
// ──────────────────────────────────────────────────────────────────

/**
 * ¿Todos los locators tienen value? Usado por el wizard para
 * decidir si Step 2 está completo y permite avanzar a Discover.
 */
export function allLocatorsResolved(args: {
  locators: ReadonlyArray<LocatorDescriptor>;
  params:   AdapterDiscoveryParams;
}): boolean {
  const { locators, params } = args;
  for (const loc of locators) {
    if (!extractLocatorValue(params, loc.id)) return false;
  }
  return true;
}

/** Lista los ids de locators todavía sin value (en orden topológico). */
export function unresolvedLocatorIds(args: {
  locators: ReadonlyArray<LocatorDescriptor>;
  params:   AdapterDiscoveryParams;
}): string[] {
  const { locators, params } = args;
  const ordered = topologicalOrder(locators);
  return ordered
    .filter((loc) => !extractLocatorValue(params, loc.id))
    .map((loc) => loc.id);
}
