// lib/pipelines/sourceCte.ts
// ═══════════════════════════════════════════════════════════════════
// Shared helper: project the input dataset's JSONB rows back into
// typed columns so the compiled SQL chain can `SELECT * FROM
// __source__`. Used by both the materialization endpoint
// (`runTransformStack`) and the read-only preview endpoint.
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from './sqlCompiler';
import { deltaPredicate } from './incremental';

/** When present, the source CTE reads only the delta — rows whose
 *  transaction committed in `(low, high]`. `lowParam` / `highParam` are
 *  SQL parameter placeholders the caller binds (watermark + build start).
 *  Omit for a full snapshot scan (the default / legacy behaviour). */
export interface SourceCteDelta {
  lowParam: string;
  highParam: string;
}

// BASE_TYPES.value → Postgres SQL type the JSONB cast produces.
export const SQL_CAST: Record<string, string> = {
  // String-ish (Identity types compatGroup='string')
  String: 'text', Text: 'text', Enum: 'text',
  Email: 'text', URL: 'text', Phone: 'text', UUID: 'uuid',
  // Numeric (Byte has no Postgres int1 — smallint is the narrowest fit)
  Byte: 'smallint', Short: 'smallint', Integer: 'int', Long: 'bigint',
  Float: 'real',     Double: 'double precision', Decimal: 'numeric',
  // Boolean
  Boolean: 'boolean',
  // Date & Time
  Date: 'date', Time: 'time', Timestamp: 'timestamptz',
  // Geo (treat as text — geospatial is Phase F territory)
  GeoPoint: 'text', Geohash: 'text', Geometry: 'text',
  // Binary
  Binary: 'bytea', Attachment: 'text', Media: 'text',
  // Series
  TimeSeries: 'jsonb',
};

// Structured dataset types projected as raw JSONB (no scalar cast).
// Map is the dynamic key/value dataset type; Object is Struct.
export const JSONB_BASE_TYPES = new Set(['Object', 'Map', 'Array', 'Vector']);

export function projectionForColumn(col: SchemaColumn): string {
  const ident = `"${col.name.replace(/"/g, '""')}"`;
  if (JSONB_BASE_TYPES.has(col.type)) {
    return `(data->'${col.name.replace(/'/g, "''")}') AS ${ident}`;
  }
  const cast = SQL_CAST[col.type] ?? 'text';
  return `(data->>'${col.name.replace(/'/g, "''")}')::${cast} AS ${ident}`;
}

/**
 * Build the leading CTE that projects `dataset_rows.data` (JSONB) for
 * the given dataset back into a typed-column shape.
 *
 * The returned `sql` is the CTE body only (e.g. `__source__ AS (
 * SELECT ... FROM dataset_rows WHERE dataset_id = $1 )`). The caller
 * is responsible for splicing it into the surrounding `WITH …`
 * clause and binding `$1` (the dataset id) to the query.
 *
 * Thin wrapper over `buildNamedSourceCTE` for the legacy single-source
 * case — preserved so existing callers (and tests) don't need to pass
 * the CTE name / param index explicitly.
 */
export function buildSourceCTE(schema: SchemaColumn[], delta?: SourceCteDelta): string {
  return buildNamedSourceCTE('__source__', schema, 1, delta);
}

/**
 * Parameterised version used by the join runtime (two source CTEs in
 * one `WITH …` clause). The single-source `buildSourceCTE` delegates
 * here with hard-wired `__source__` / `$1`.
 *
 * The `cteName` is trusted (the runtime supplies it from a fixed
 * allowlist of constants, never user input). `paramIndex` is the
 * $-placeholder for the dataset id — the caller binds the actual UUID
 * in the same position when executing the query.
 */
export function buildNamedSourceCTE(
  cteName: string,
  schema: SchemaColumn[],
  paramIndex: number,
  delta?: SourceCteDelta,
): string {
  if (schema.length === 0) {
    throw new Error('Cannot project a dataset with empty schema');
  }
  const projections = schema.map(projectionForColumn).join(',\n    ');
  // Incremental computation: when a delta window is supplied, narrow the
  // scan to only the rows whose transaction committed in (low, high] —
  // the new data since the last build. Without it, a full snapshot scan
  // (the legacy behaviour, and what snapshot mode always uses).
  const where = delta
    ? `WHERE dataset_id = $${paramIndex}\n    AND ${deltaPredicate(`$${paramIndex}`, delta.lowParam, delta.highParam)}`
    : `WHERE dataset_id = $${paramIndex}`;
  return (
    `${cteName} AS (\n` +
    `  SELECT\n    ${projections}\n` +
    `  FROM dataset_rows\n` +
    `  ${where}\n` +
    `)`
  );
}

/**
 * Compose the leading `__source__` CTE with the compiled chain SQL
 * from `compileStack`. Returns the full CTE body string starting
 * with `__source__ AS (...)`. The outer caller picks the suffix
 * (INSERT INTO dataset_rows... for materialize, SELECT ... LIMIT
 * for preview).
 */
export function combineSourceWithChain(
  sourceCteSql: string,
  compiledChainSql: string,
): { ctes: string; finalSelect: string } {
  if (compiledChainSql.startsWith('WITH ')) {
    const lastNewlineSelect = compiledChainSql.lastIndexOf('\nSELECT * FROM ');
    if (lastNewlineSelect === -1) {
      throw new Error('Compiled SQL has unexpected shape (missing trailing SELECT)');
    }
    const ctesPart   = compiledChainSql.slice('WITH '.length, lastNewlineSelect);
    const finalSel   = compiledChainSql.slice(lastNewlineSelect + 1).trim();
    return { ctes: `${sourceCteSql},\n${ctesPart}`, finalSelect: finalSel };
  }
  // Empty stack — compileStack returned `SELECT * FROM rootTable`.
  return { ctes: sourceCteSql, finalSelect: compiledChainSql.trim() };
}
