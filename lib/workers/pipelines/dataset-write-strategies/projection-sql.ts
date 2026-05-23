// lib/workers/pipelines/dataset-write-strategies/projection-sql.ts
// ═══════════════════════════════════════════════════════════════════
// SQL fragment builders for dataset write strategies. Extracted from
// `dataset-output-materialiser.ts` so every strategy (snapshot_replace,
// append_new, append_always, default) can compose the same JSONB →
// typed-column projection in its CTE without re-implementing the
// cast tables / quoting rules / NULL placeholders for added columns.
//
// Two responsibilities:
//   1. `sourceProjection(col)` — single column projection from the
//      upstream `dataset_rows.data` JSONB into a typed SQL column.
//   2. `buildOutputProjection(upstream, input)` — the full SELECT
//      list for the `__final__` CTE: passthrough renamed/recast
//      upstream columns + NULL placeholders for user-added columns.
//
// `applySchemaEdits` stays in the materialiser because it produces
// the SchemaColumn[] used for the datasets row's schema field
// (non-SQL, persisted as JSONB on `datasets.schema`).
// ═══════════════════════════════════════════════════════════════════

import type { SchemaColumn } from '@/lib/pipelines/sqlCompiler';
import { SQL_CAST, JSONB_BASE_TYPES } from '@/lib/pipelines/sourceCte';

/** Subset of `DatasetOutputNodeSpec` the projection helpers need.
 *  Defined here (instead of importing the full spec) to keep this
 *  module free of cycles — the materialiser imports US, not the
 *  other way around. */
export interface ProjectionInput {
  excludedColumns?: string[];
  columnNames?: Record<string, string>;
  typeOverrides?: Record<string, string>;
  addedColumns?: Array<{ name: string; type: string }>;
}

/** Builds one comma-separated SELECT item per upstream column for
 *  the `__source__` CTE. Each item unpacks the JSONB blob into a
 *  typed column under the UPSTREAM name; rename + cast happen one
 *  layer later in `buildOutputProjection`. */
export function sourceProjection(col: SchemaColumn): string {
  const ident = quoteIdent(col.name);
  const safeKey = col.name.replace(/'/g, "''");
  if (JSONB_BASE_TYPES.has(col.type)) {
    return `(data->'${safeKey}') AS ${ident}`;
  }
  const cast = SQL_CAST[col.type] ?? 'text';
  return `(data->>'${safeKey}')::${cast} AS ${ident}`;
}

/** Builds the `__final__` CTE's SELECT list — one item per output
 *  column. Passthrough columns alias the source-side typed identifier
 *  under the output name (rename) and optionally re-cast. Added
 *  columns surface as typed NULLs since the user hasn't yet wired
 *  them to a default / expression upstream. */
export function buildOutputProjection(
  upstream: SchemaColumn[],
  input: ProjectionInput,
): string {
  const excluded = new Set(input.excludedColumns ?? []);
  const renames = input.columnNames ?? {};
  const overrides = input.typeOverrides ?? {};
  const added = input.addedColumns ?? [];

  const parts: string[] = [];
  for (const col of upstream) {
    if (excluded.has(col.name)) continue;
    const renamed = (renames[col.name] ?? '').trim();
    const outName = renamed || col.name;
    const outType = overrides[col.name] ?? col.type;
    parts.push(passthroughProjection(col.name, outName, outType));
  }
  for (const add of added) {
    if (!add?.name) continue;
    if (excluded.has(add.name)) continue;
    parts.push(nullProjection(add.name, add.type || 'String'));
  }
  return parts.join(',\n    ');
}

function passthroughProjection(
  upstreamName: string,
  outName: string,
  outType: string,
): string {
  const srcIdent = quoteIdent(upstreamName);
  const outIdent = quoteIdent(outName);
  if (JSONB_BASE_TYPES.has(outType)) {
    return `${srcIdent} AS ${outIdent}`;
  }
  const cast = SQL_CAST[outType];
  // Unknown / parametric type → leave the identifier untouched so
  // to_jsonb() can serialise whatever PG inferred. Erroring out the
  // deploy because we can't recognise a type is too aggressive.
  if (!cast) {
    return `${srcIdent} AS ${outIdent}`;
  }
  return `${srcIdent}::${cast} AS ${outIdent}`;
}

function nullProjection(name: string, type: string): string {
  const ident = quoteIdent(name);
  if (JSONB_BASE_TYPES.has(type)) {
    return `NULL::jsonb AS ${ident}`;
  }
  const cast = SQL_CAST[type] ?? 'text';
  return `NULL::${cast} AS ${ident}`;
}

/** Double-quote identifier with embedded-quote escaping. Used for
 *  both column refs (`"first name"`) and the output aliases that
 *  `to_jsonb(__final__.*)` reads from. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}


// ──────────────────────────────────────────────────────────────────
// Primary-key SQL helpers (consumed by append_new + snapshot_replace)
// ──────────────────────────────────────────────────────────────────

/** Build the SELECT list that unpacks PK columns from a JSONB row,
 *  typed the same way as the projection so equality comparisons line
 *  up. Output: `(data->>'pk1')::int AS "pk1", (data->'pk2') AS "pk2"`.
 *  Reuses `sourceProjection` so the cast tables are single-sourced. */
export function pkSelectList(pkCols: SchemaColumn[]): string {
  return pkCols.map(sourceProjection).join(', ');
}

/** Build a NULL-safe tuple-equality clause that joins on PK columns.
 *  `IS NOT DISTINCT FROM` instead of `=` so two rows with NULL PKs
 *  match each other (PG's default equality returns NULL for NULL
 *  comparisons, which would silently drop matches).
 *
 *  Output for two PK cols + aliases (l, r):
 *    (l."pk1" IS NOT DISTINCT FROM r."pk1") AND (l."pk2" IS NOT DISTINCT FROM r."pk2") */
export function pkMatchClause(
  pkCols: SchemaColumn[],
  leftAlias: string,
  rightAlias: string,
): string {
  if (pkCols.length === 0) {
    // Defensive: callers should never invoke this without PKs, but
    // emitting a literal TRUE here makes the SQL parse cleanly and
    // surfaces the missing-PK bug as a "matched everything" anomaly
    // in tests instead of a syntax error.
    return 'TRUE';
  }
  return pkCols
    .map((col) => {
      const ident = quoteIdent(col.name);
      return `(${leftAlias}.${ident} IS NOT DISTINCT FROM ${rightAlias}.${ident})`;
    })
    .join(' AND ');
}

/** Build a comma-separated list of just the PK column identifiers
 *  (quoted). Used for `DISTINCT ON (...)` and `ORDER BY` clauses
 *  where we group by PK columns. */
export function pkIdentList(pkCols: SchemaColumn[]): string {
  return pkCols.map((col) => quoteIdent(col.name)).join(', ');
}
