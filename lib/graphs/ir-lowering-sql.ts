// lib/graphs/ir-lowering-sql.ts
// ═══════════════════════════════════════════════════════════════════
// Lowering 1: GraphQueryIR → Parameterized SQL
//
// Generates parameterized SQL queries for execution against the
// dataset_rows table in Postgres. Used by the PG pushdown executor
// for `pg-single` and `pg-chain` routes.
//
// All values are parameterized ($1, $2, ...) — never interpolated.
// Column names are validated via isSafeColumn before interpolation.
// ═══════════════════════════════════════════════════════════════════

import type { GraphQueryIR, IRNode, IRFilter } from './graph-query-ir';
import { isSafeColumn } from './pg-edge-resolver';

export interface SQLQuery {
  /** The parameterized SQL string. */
  sql: string;
  /** The parameter values in order. */
  params: unknown[];
}

/**
 * Lower an IR node into a SQL SELECT query against dataset_rows.
 *
 * @param node  – The IR node to query
 * @param limit – Max rows
 * @returns A parameterized SQL query
 */
export function lowerNodeToSQL(node: IRNode, limit: number): SQLQuery {
  let sql = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1`;
  const params: unknown[] = [node.datasetId];

  // ── Apply filters ─────────────────────────────────────────────
  for (const filter of node.filters) {
    const clause = lowerFilterToSQL(filter, params);
    if (clause) sql += ` AND ${clause}`;
  }

  // ── ORDER + LIMIT ─────────────────────────────────────────────
  sql += ` ORDER BY row_index LIMIT $${params.length + 1}`;
  params.push(Math.min(limit, 500));

  return { sql, params };
}

/**
 * Lower a single IR filter into a SQL WHERE clause fragment.
 *
 * Returns the clause fragment (e.g. `data->>'name' = $2`) and
 * pushes parameter values into the params array.
 *
 * Returns null if the column name is unsafe.
 */
function lowerFilterToSQL(filter: IRFilter, params: unknown[]): string | null {
  if (!isSafeColumn(filter.column)) return null;

  const col = `data->>'${filter.column}'`;

  switch (filter.operator) {
    case 'eq': {
      params.push(filter.value ?? '');
      return `${col} = $${params.length}`;
    }
    case 'neq': {
      params.push(filter.value ?? '');
      return `${col} != $${params.length}`;
    }
    case 'gt': {
      params.push(filter.value ?? '');
      return `${col} > $${params.length}`;
    }
    case 'lt': {
      params.push(filter.value ?? '');
      return `${col} < $${params.length}`;
    }
    case 'gte': {
      params.push(filter.value ?? '');
      return `${col} >= $${params.length}`;
    }
    case 'lte': {
      params.push(filter.value ?? '');
      return `${col} <= $${params.length}`;
    }
    case 'between': {
      // value is expected as "min,max" or ["min","max"]
      const parts = Array.isArray(filter.value)
        ? filter.value
        : String(filter.value ?? '').split(',');
      if (parts.length !== 2) return null;
      params.push(parts[0].trim());
      const pLow = params.length;
      params.push(parts[1].trim());
      const pHigh = params.length;
      return `${col} >= $${pLow} AND ${col} <= $${pHigh}`;
    }
    case 'in': {
      // value is expected as comma-separated string or string[]
      const values = Array.isArray(filter.value)
        ? filter.value
        : String(filter.value ?? '').split(',').map(v => v.trim()).filter(Boolean);
      if (values.length === 0) return null;
      params.push(values);
      return `${col} = ANY($${params.length}::text[])`;
    }
    case 'null': {
      return `${col} IS NULL`;
    }
    case 'not_null': {
      return `${col} IS NOT NULL`;
    }
    case 'contains': {
      params.push(filter.value ?? '');
      return `${col} ILIKE '%' || $${params.length} || '%'`;
    }
    case 'regex': {
      params.push(filter.value ?? '');
      return `${col} ~ $${params.length}`;
    }
    default:
      return null;
  }
}
