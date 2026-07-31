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

/** Opciones de rutado de la fuente. `sourceTable` es la tabla de la que lee el CTE:
 *  'dataset_rows' (PG, por defecto) o una TEMP table hidratada desde el data space
 *  cuando el source es Iceberg-nativo. La resuelve `source-resolver.ts` vía la facade
 *  `loadItemForConsumption`; el CTE es IDÉNTICO salvo el nombre de la tabla — la temp
 *  lleva la misma forma (dataset_id, row_index, data) así que el `WHERE dataset_id`
 *  y las proyecciones `data->>col` corren sin cambio. Así el linchpin (el único read
 *  hardcodeado de `dataset_rows`) pasa a ser el branch-PG de una lectura rutada. */
export interface SourceCteOptions {
  /** TEMP hidratada con forma `(dataset_id, row_index, data)` — `resolvePipelineSource`. */
  sourceTable?: string;
  /** Cláusula `FROM` inline ya fabricada — `hydratedFrom()`, para `BEGIN READ ONLY`,
   *  donde no se puede crear una temp. Excluyente con `sourceTable`. */
  fromClause?: string;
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
 * SELECT ... FROM <source> WHERE dataset_id = $1 )`, where `<source>` is
 * dataset_rows by default or a facade-hydrated temp). The caller
 * is responsible for splicing it into the surrounding `WITH …`
 * clause and binding `$1` (the dataset id) to the query.
 *
 * Thin wrapper over `buildNamedSourceCTE` for the legacy single-source
 * case — preserved so existing callers (and tests) don't need to pass
 * the CTE name / param index explicitly.
 */
export function buildSourceCTE(
  schema: SchemaColumn[],
  delta?: SourceCteDelta,
  opts?: SourceCteOptions,
): string {
  return buildNamedSourceCTE('__source__', schema, 1, delta, opts);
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
  opts?: SourceCteOptions,
): string {
  if (schema.length === 0) {
    throw new Error('Cannot project a dataset with empty schema');
  }
  const projections = schema.map(projectionForColumn).join(',\n    ');

  // D·1 · La fuente la resuelve SIEMPRE el llamante. Ya no hay defecto: el
  // `?? 'dataset_rows'` que había aquí era el último sitio del compilador que nombraba
  // el plano legacy, y un defecto silencioso es exactamente cómo un plano retirado
  // sigue recibiendo lecturas. Dos formas, según lo que el llamante pueda ejecutar:
  //
  //   · `sourceTable`  — una TEMP hidratada con forma `(dataset_id, row_index, data)`
  //     (`resolvePipelineSource`). Lleva `dataset_id`, así que conserva el `WHERE`.
  //   · `fromClause`   — una cláusula `FROM` inline (`hydratedFrom`, jsonb_to_recordset),
  //     para contextos `BEGIN READ ONLY` donde no se puede crear una temp. El conjunto
  //     hidratado es YA de un solo dataset ⇒ sin `WHERE dataset_id`.
  //
  // `cteName`, `sourceTable` y `fromClause` son de confianza (constantes del runtime /
  // nombres generados / SQL fabricado por hydratedFrom), nunca input de usuario.
  const { sourceTable, fromClause } = opts ?? {};
  if (!sourceTable && !fromClause) {
    throw new Error(
      'buildSourceCTE requiere `sourceTable` o `fromClause` — resuélvela con ' +
        'resolvePipelineSource() (temp) o resolveSqlSource()+hydratedFrom() (read-only). ' +
        'El plano de datos de Postgres está retirado (docs/architecture/legacy-plane-removal.md).',
    );
  }

  // Incremental computation: when a delta window is supplied, narrow the
  // scan to only the rows whose transaction committed in (low, high].
  // ⛔ D·1 · El delta se apoya en el ledger PG por `transaction_id`, que una fuente
  // hidratada no arrastra. `resolvePipelineSource` ya lo cierra en la frontera; esto
  // queda inalcanzable hasta que la spec del plano Iceberg decida qué es un
  // incremental allí (§7 de legacy-plane-removal.md).
  const where = fromClause
    ? ''
    : delta
      ? `WHERE dataset_id = $${paramIndex}\n    AND ${deltaPredicate(`$${paramIndex}`, delta.lowParam, delta.highParam)}`
      : `WHERE dataset_id = $${paramIndex}`;
  const from = fromClause ?? `FROM ${sourceTable}`;
  return (
    `${cteName} AS (\n` +
    `  SELECT\n    ${projections}\n` +
    `  ${from}\n` +
    `  ${where}\n` +
    `)`
  );
}

/**
 * Compose the leading `__source__` CTE with the compiled chain SQL
 * from `compileStack`. Returns the full CTE body string starting
 * with `__source__ AS (...)`. The outer caller picks the suffix
 * (the materialize INSERT, or a `SELECT ... LIMIT` for preview).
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
