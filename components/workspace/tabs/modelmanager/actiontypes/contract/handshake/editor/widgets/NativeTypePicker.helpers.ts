// ═══════════════════════════════════════════════════════════════════
// editor/widgets/NativeTypePicker.helpers.ts — Fase 6.6
//
// Helpers para el disambiguator de native types. Cuando un canonical
// OT type tiene >1 native type writable en el adapter (ej. Airtable
// Array → multipleSelects | multipleRecordLinks | multipleCollaborators),
// el ingeniero debe elegir manualmente cuál usar al construir la binding.
//
// Service-agnostic: cualquier adapter cuyo `nativeTypes()` exponga
// múltiples writable+non-system entries para el mismo canonical
// recibe el picker automáticamente.
// ═══════════════════════════════════════════════════════════════════

import type { CanonicalDataType } from '@/lib/handshake/types';
import type {
  HandshakeServiceAdapter,
  NativeTypeMapping,
} from '@/lib/handshake/adapters/types';

export interface NativeTypeCandidate {
  nativeType: string;
  /** Display label — la parte después del prefix `airtable:`. */
  label:      string;
}

/**
 * Devuelve las opciones writable + non-system del adapter cuyo
 * canonical iguala al solicitado. Resultado ordenado:
 *   1. el canonical→native default (`canonicalToNativeType`) primero
 *   2. el resto en el orden del catalog
 *
 * Skip systemFields (recordId, baseLocator, etc.) y read-only (formula,
 * rollup) — estos no son targets válidos para outbound bindings.
 */
export function candidatesForCanonical(
  adapter: HandshakeServiceAdapter<any> | undefined,
  canonical: CanonicalDataType,
): NativeTypeCandidate[] {
  if (!adapter) return [];
  const all = adapter.nativeTypes();
  const matching = all.filter(
    (m: NativeTypeMapping) =>
      m.canonical === canonical &&
      m.writable === true &&
      m.systemField === false,
  );

  if (matching.length === 0) return [];

  const def = adapter.canonicalToNativeType(canonical);
  const ordered: NativeTypeMapping[] = [];
  if (def) {
    const defMatch = matching.find((m) => m.nativeType === def);
    if (defMatch) ordered.push(defMatch);
  }
  for (const m of matching) {
    if (!ordered.includes(m)) ordered.push(m);
  }

  return ordered.map((m) => ({
    nativeType: m.nativeType,
    label:      stripServicePrefix(m.nativeType),
  }));
}

/**
 * Quita el prefix `service:` (ej. `airtable:multipleSelects` →
 * `multipleSelects`). Si no hay `:`, devuelve el input verbatim.
 */
export function stripServicePrefix(nativeType: string): string {
  const idx = nativeType.indexOf(':');
  return idx === -1 ? nativeType : nativeType.slice(idx + 1);
}

/**
 * El canonical es ambiguo (require disambiguation) cuando el adapter
 * expone 2+ candidatos writable. Para canonicals con 0-1 candidato,
 * el picker NO se muestra — se usa el chip read-only.
 */
export function isAmbiguousCanonical(
  adapter: HandshakeServiceAdapter<any> | undefined,
  canonical: CanonicalDataType,
): boolean {
  return candidatesForCanonical(adapter, canonical).length >= 2;
}

/**
 * Resuelve el canonical a partir de un nativeType cualquiera. Si el
 * nativeType no está en el catalog del adapter, devuelve null. Útil
 * para rederivar el canonical de una binding y decidir si mostrar
 * el picker.
 */
export function canonicalForNativeType(
  adapter: HandshakeServiceAdapter<any> | undefined,
  nativeType: string,
): CanonicalDataType | null {
  if (!adapter) return null;
  return adapter.nativeTypeToCanonical(nativeType);
}
