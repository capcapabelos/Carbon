// ═══════════════════════════════════════════════════════════════════
// editor/widgets/ServiceFieldPicker.helpers.ts — Fase 6.6
//
// Lógica pura del autocomplete de serviceField. Helpers consumidos por
// el componente React y testeables sin DOM.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceSchemaSnapshot } from '@/lib/handshake/types';

export interface ServiceFieldDescriptor {
  name:       string;
  nativeType: string;
  /** Raw service type ('singleLineText', 'email'…) — útil para tooltips. */
  type?:      string;
}

// ──────────────────────────────────────────────────────────────────
// Extract from snapshot
// ──────────────────────────────────────────────────────────────────

/**
 * Lee los fields del snapshot con su native type. Convención:
 * `serviceData.fields[]` con `{ name, nativeType, type? }`.
 *
 * Devuelve `[]` cuando el snapshot está vacío / unknown / null. El
 * componente lo interpreta como "discover the schema first".
 */
export function extractServiceFields(
  snapshot: ServiceSchemaSnapshot | null | undefined,
): ServiceFieldDescriptor[] {
  if (!snapshot || typeof snapshot !== 'object') return [];
  const data = snapshot.serviceData as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return [];
  const fields = (data as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return [];

  const out: ServiceFieldDescriptor[] = [];
  for (const f of fields) {
    if (!f || typeof f !== 'object') continue;
    const obj = f as { name?: unknown; nativeType?: unknown; type?: unknown };
    if (typeof obj.name !== 'string' || obj.name.length === 0) continue;
    out.push({
      name:       obj.name,
      nativeType: typeof obj.nativeType === 'string' ? obj.nativeType : '',
      type:       typeof obj.type === 'string' ? obj.type : undefined,
    });
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Filter (autocomplete query)
// ──────────────────────────────────────────────────────────────────

/**
 * Filtra fields por substring case-insensitive. Empty query → todos.
 * Field names exactos al query van primero (priorizamos exact match).
 */
export function filterFieldsByQuery(
  fields: ReadonlyArray<ServiceFieldDescriptor>,
  query: string,
): ServiceFieldDescriptor[] {
  if (!query) return [...fields];
  const q = query.toLowerCase();
  const exact: ServiceFieldDescriptor[]    = [];
  const startsWith: ServiceFieldDescriptor[] = [];
  const contains: ServiceFieldDescriptor[]   = [];
  for (const f of fields) {
    const lower = f.name.toLowerCase();
    if (lower === q)               exact.push(f);
    else if (lower.startsWith(q))  startsWith.push(f);
    else if (lower.includes(q))    contains.push(f);
  }
  return [...exact, ...startsWith, ...contains];
}

// ──────────────────────────────────────────────────────────────────
// Lookups
// ──────────────────────────────────────────────────────────────────

/**
 * Busca el nativeType del field por nombre (exact match). Devuelve
 * `null` si el field no está en el snapshot o no tiene nativeType.
 *
 * Útil al popular `serviceNativeType` automáticamente cuando el user
 * pickea un field del autocomplete.
 */
export function findNativeTypeForField(
  fields: ReadonlyArray<ServiceFieldDescriptor>,
  fieldName: string,
): string | null {
  for (const f of fields) {
    if (f.name === fieldName) return f.nativeType || null;
  }
  return null;
}

/**
 * ¿El value tipado por el user existe en el snapshot? Útil para
 * marcar el input como "unknown / drift" visualmente.
 */
export function isKnownServiceField(
  fields: ReadonlyArray<ServiceFieldDescriptor>,
  fieldName: string,
): boolean {
  if (!fieldName) return false;
  for (const f of fields) {
    if (f.name === fieldName) return true;
  }
  return false;
}

/**
 * Cuenta cuántos fields del snapshot ya están en uso por las bindings
 * existentes. Útil para mostrar "5 of 12 fields used" en el header.
 */
export function countUsedFields(
  fields: ReadonlyArray<ServiceFieldDescriptor>,
  usedFieldNames: ReadonlyArray<string>,
): number {
  const used = new Set(usedFieldNames);
  let n = 0;
  for (const f of fields) if (used.has(f.name)) n++;
  return n;
}
