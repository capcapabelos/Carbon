// lib/types/iceberg-decode.ts
//
// Read-side decode codec (Stage 0b · P1) — the inverse of Stage 0a's write
// encoding. The lakehouse stored the 12 complex/semantic BASE_TYPES as Iceberg
// JSON strings (lib/types/iceberg-types.ts); this decodes them back so Node
// readers see native objects/arrays again, exactly as Postgres JSONB gave them.
//
// Driven by the BASE_TYPE from `datasets.schema` (the source of truth) — NOT the
// Iceberg physical type, which is lossy (everything complex is `string`).
// Permissive: a malformed / plain-pointer string (e.g. a Media URL that was
// never JSON) decodes to itself rather than throwing — mirroring coerce_value's
// NULL-on-unparseable posture. Mirrors services/ml-runner/app/lakehouse/decode.py.

import { normalizeDbType } from './base-types';
import { JSON_ENCODED_BASE_TYPES } from './iceberg-types';

export interface SchemaColumn {
  name: string;
  type?: string;
}

/**
 * Decode one Iceberg cell back to its logical value given the column's
 * BASE_TYPE. Complex types → JSON.parse (permissive); everything else (and any
 * non-string value) → identity. `baseType` may be a canonical BASE_TYPE or a raw
 * SQL type — normalizeDbType resolves both.
 */
export function decodeIcebergValue(raw: unknown, baseType: string): unknown {
  if (raw === null || raw === undefined) return raw;
  if (typeof raw === 'string' && isJsonEncoded(baseType)) {
    try {
      return JSON.parse(raw);
    } catch {
      return raw; // pointer / plain string / dirty 0a write — never throw
    }
  }
  return raw;
}

/**
 * True when the column's logical type was JSON-encoded by Stage 0a. Checks the
 * raw BASE_TYPE first (datasets.schema stores the canonical names, e.g.
 * 'Geoshape', which normalizeDbType may not round-trip), then falls back to the
 * normalized form so a raw SQL type that resolves to a complex base type still
 * decodes.
 */
function isJsonEncoded(baseType: string): boolean {
  return (
    JSON_ENCODED_BASE_TYPES.has(baseType) ||
    JSON_ENCODED_BASE_TYPES.has(normalizeDbType(baseType))
  );
}

/**
 * Decode a whole Iceberg row against `datasets.schema`. Tolerates the ~1-min
 * schema/data skew: a column present in the schema but absent from the row is
 * left out; a column in the row but absent from the schema passes through
 * untouched.
 */
export function decodeIcebergRow(
  row: Record<string, unknown>,
  schema: SchemaColumn[],
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...row };
  for (const col of schema) {
    if (!col?.name || !(col.name in out)) continue;
    out[col.name] = decodeIcebergValue(out[col.name], col.type ?? 'String');
  }
  return out;
}
