// lib/executors/services/postgres.executor.ts
// ============================================================================
// PostgreSQL Executor — queries, CRUD, upsert
// Requires: npm install pg
//
// Fase 19.4 — Hardened para handshake paradigm. Dual dispatch (handshake-
// driven `${resource}:${operation}` vs legacy `:${operation}` n8n-shape):
//
//   Handshake-driven (Fase 19.2 adapter, parametrized):
//     · query:execute → SELECT/DML con `$N` numbered placeholders + array values
//     · table:insert  → parametrized INSERT, identity Path A via
//                       `RETURNING "<pk>"` clause (cleaner than Oracle's
//                       BIND_OUT — pg returns full row, just read first row)
//     · table:update  → parametrized UPDATE SET ... WHERE "pk" = $N
//     · table:select  → SELECT * con LIMIT $1 OFFSET $2 cursor
//
//   Legacy n8n-shape (preserved, governed-only post-19.4):
//     · :executeQuery / :select / :insert / :update / :delete / :upsert
//
// Detection: el adapter Fase 19.2 setea `useExactFieldNames: true` en
// los 4 assemblers handshake, y dispatchea via `${resource}:${operation}`
// con resource ∈ {'table', 'query'}. Legacy callers usan resource='' y
// la operación con su nombre histórico.
//
// Parametrization (handshake path)
// ────────────────────────────────
// Adapter envía `parameters: unknown[]` como array positional. Executor
// pasa directamente a `client.query(sql, parameters)` — driver pg native
// syntax (`$1`, `$2`, ... numbered placeholders). ZERO string interpolation.
//
// Identity capture (table:insert)
// ──────────────────────────────
// Adapter SQL trae `RETURNING "<col>"` clause cuando hay identityColumn
// (10+ IDENTITY o legacy SERIAL/BIGSERIAL) o single-PK fallback. Executor
// surface `result.rows` + `returningColumn` field para que adapter
// parseInsertResponse extraiga `rows[0][returningCol]`.
//
// CRITICAL: Multi-statement defense
// ──────────────────────────────────
// pg driver PERMITE multi-statement por default (`client.query("a; b")`
// runs ambas statements). NO existe equivalente a MySQL `multipleStatements:
// false`. **Defense-in-depth via adapter validateExecuteQuery** que
// rechaza `;` mid-query. Executor confía en que upstream guard pasó.
//
// Pagination (table:select)
// ─────────────────────────
// Adapter envía `singlePage: true` + `limit`/`offset`. Executor ejecuta
// la query y surface `meta.nextOffset = offset + limit` cuando la página
// devolvió `limit` rows (heurística "page came back full" — paridad
// Mssql/MySQL/Oracle).
//
// Connection lifecycle
// ──────────────────────
// Per-call connection (paridad executor pre-19, serverless-friendly).
// `closeConnSafely` con `Promise.race` 2s timeout (lección 17.6 M.9 desde
// día 1 — importado del schema layer Fase 19.1). `try/finally` garantiza
// `client.end()` incluso en errores.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import {
  buildConnectionConfig,
  closeConnSafely,
} from '@/lib/services/postgres/schema';

export const postgresExecutor: ServiceExecutor = {
  name: 'Postgres',

  supportedOperations: [
    // Legacy n8n-shape (governed only post-19.4)
    ':executeQuery',
    ':select',
    ':insert',
    ':update',
    ':delete',
    ':upsert',
    // Handshake-driven (Fase 19.2 adapter)
    'query:execute',
    'table:insert',
    'table:update',
    'table:select',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Legacy
    ':executeQuery': 'inbound',
    ':select':       'inbound',
    ':insert':       'outbound',
    ':update':       'outbound',
    ':upsert':       'outbound',
    ':delete':       'governed',
    // Handshake
    'query:execute': 'inbound',
    'table:insert':  'reciprocal',
    'table:update':  'outbound',
    'table:select':  'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource ?? ''}:${operation}`;

    // Fase 19.4 (lección 17.6 B.2 desde día 1) — gate legacy ops a
    // contract='governed' explícito.
    try {
      assertLegacyGovernedOrThrow(opKey, (request as any).contract);
    } catch (e: any) {
      return { success: false, error: e?.message ?? 'Unknown error' };
    }

    switch (opKey) {
      // ── Handshake-driven ──────────────────────────────────────
      case 'query:execute': return await executeQueryHandshake(parameters, credentials);
      case 'table:insert':  return await insertHandshake(parameters, credentials);
      case 'table:update':  return await updateHandshake(parameters, credentials);
      case 'table:select':  return await selectHandshake(parameters, credentials);

      // ── Legacy n8n-shape ──────────────────────────────────────
      case ':executeQuery': return await executeQueryLegacy(parameters, credentials);
      case ':select':       return await selectRowsLegacy(parameters, credentials);
      case ':insert':       return await insertRowsLegacy(parameters, credentials);
      case ':update':       return await updateRowsLegacy(parameters, credentials);
      case ':delete':       return await deleteRowsLegacy(parameters, credentials);
      case ':upsert':       return await upsertRowsLegacy(parameters, credentials);

      default:
        return { success: false, error: `Postgres: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    let client;
    try {
      client = await getClient(credentials);
      await client.query('SELECT 1');
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `Postgres connection failed: ${error?.message ?? 'unknown'}` };
    } finally {
      if (client) await closeConnSafely(client);
    }
  },
};

// ============================================================================
// CONNECTION
// ============================================================================

/**
 * Build pg.Client connection desde credentials. Reuses schema layer's
 * `buildConnectionConfig` which handles:
 *   · URI variant (`connectionString` postgresql://user:pass@host/db)
 *   · 5 SSL modes (disable/allow/require/verify-ca/verify-full)
 *   · sslcert/sslkey/sslrootcert paths para mTLS
 *   · structured fields (host/port/database/user/password)
 *
 * Per-call client (paridad executor pre-19, serverless-friendly).
 *
 * Multi-statement note: pg PERMITE multi-statement by default. Defense-
 * in-depth at adapter level via `validateExecuteQuery` (Fase 19.2).
 */
async function getClient(creds: ResolvedCredentials): Promise<any> {
  const pg: any = await import('pg');
  const driver = pg.default ?? pg;

  // databaseOverride: undefined → uses creds.database; schema layer
  // uses 'postgres' fallback for system queries, but executor honors
  // creds.database always (request-time scope).
  const config = buildConnectionConfig(creds, undefined);

  const client = new driver.Client(config);
  await client.connect();
  return client;
}

// ============================================================================
// LEGACY CONTRACT GATING (lección 17.6 B.2 desde día 1)
// ============================================================================

const LEGACY_OPS_GOVERNED_ONLY: ReadonlySet<string> = new Set([
  ':executeQuery', ':select', ':insert', ':update', ':delete', ':upsert',
]);

function assertLegacyGovernedOrThrow(
  opKey:    string,
  contract: string | undefined,
): void {
  if (!LEGACY_OPS_GOVERNED_ONLY.has(opKey)) return;
  if (contract === 'governed') return;
  throw new Error(
    `Postgres: legacy operation "${opKey}" requires contract='governed' ` +
    `(got '${contract ?? 'undefined'}'). Legacy paths use string-concat ` +
    `for identifiers (table/column names) — vulnerable to injection. ` +
    `Use handshake-driven equivalent (table:${opKey.slice(1)} or ` +
    `query:execute) for non-governed contracts.`,
  );
}

// ============================================================================
// LEGACY HELPERS — string-concat identifiers (governed only post-19.4)
// ============================================================================

function escapeId(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function qualifiedTable(params: Record<string, any>): string {
  const schema = params.schema || 'public';
  return `${escapeId(schema)}.${escapeId(params.table)}`;
}

function buildWhereClause(params: Record<string, any>): { clause: string; values: any[] } {
  const conditions = params.where?.values || params.where?.conditions || [];
  if (conditions.length === 0) return { clause: '', values: [] };

  const parts: string[] = [];
  const values: any[] = [];
  let paramIdx = 1;

  for (const cond of conditions) {
    const col = escapeId(cond.column);
    const op = cond.operator;

    if (op === 'IS NULL' || op === 'IS NOT NULL') {
      parts.push(`${col} ${op}`);
    } else if (op === 'IN') {
      const inValues = String(cond.value).split(',').map((v: string) => v.trim());
      const placeholders = inValues.map(() => `$${paramIdx++}`);
      values.push(...inValues);
      parts.push(`${col} IN (${placeholders.join(', ')})`);
    } else {
      values.push(cond.value);
      parts.push(`${col} ${op} $${paramIdx++}`);
    }
  }

  return { clause: `WHERE ${parts.join(' AND ')}`, values };
}

// ============================================================================
// HANDSHAKE OPERATIONS — parametrized, identity capture, pagination
// ============================================================================

// ── query:execute ────────────────────────────────────────────────────────

async function executeQueryHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.sql !== 'string' || params.sql.trim().length === 0) {
    return { success: false, error: 'sql is required' };
  }
  const parameters = Array.isArray(params.parameters) ? params.parameters : [];

  let client;
  try {
    client = await getClient(creds);
    const result = await client.query(params.sql, parameters);

    // pg returns { rows: [...], rowCount: N, command: 'SELECT'|'INSERT'|... }
    // SELECT → rows populated, rowCount = N
    // DML → rows usually empty (unless RETURNING), rowCount = N affected
    const rows: unknown[] = Array.isArray(result?.rows) ? result.rows : [];
    const rowCount = typeof result?.rowCount === 'number' ? result.rowCount : 0;

    return {
      success: true,
      data: {
        rows,
        recordset: rows,             // alias para compat downstream
        rowCount,
        command: result?.command,
      },
      meta: {
        rowCount,
        command: result?.command,
      },
    };
  } catch (error: any) {
    return { success: false, error: `Postgres query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── table:insert ─────────────────────────────────────────────────────────

async function insertHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.sql !== 'string' || params.sql.trim().length === 0) {
    return { success: false, error: 'sql is required' };
  }
  const parameters = Array.isArray(params.parameters) ? params.parameters : [];

  let client;
  try {
    client = await getClient(creds);
    const result = await client.query(params.sql, parameters);

    // Identity Path A: surface rows + returningColumn for adapter
    // parseInsertResponse to extract externalId from rows[0][returningCol].
    // pg returns rows array even for INSERT with RETURNING clause.
    const rows: unknown[] = Array.isArray(result?.rows) ? result.rows : [];
    const rowCount = typeof result?.rowCount === 'number' ? result.rowCount : 0;
    const returningColumn = typeof params.returningColumn === 'string'
      ? params.returningColumn
      : undefined;

    return {
      success: true,
      data: {
        rows,
        rowCount,
        ...(returningColumn ? { returningColumn } : {}),
      },
      meta: {
        rowCount,
        ...(returningColumn && rows.length > 0
            ? { externalId: (rows[0] as any)?.[returningColumn] }
            : {}),
      },
    };
  } catch (error: any) {
    return { success: false, error: `Postgres insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── table:update ─────────────────────────────────────────────────────────

async function updateHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.sql !== 'string' || params.sql.trim().length === 0) {
    return { success: false, error: 'sql is required' };
  }
  const parameters = Array.isArray(params.parameters) ? params.parameters : [];

  let client;
  try {
    client = await getClient(creds);
    const result = await client.query(params.sql, parameters);

    const rowCount = typeof result?.rowCount === 'number' ? result.rowCount : 0;

    return {
      success: true,
      data: { rowCount, rows: [] },
      meta: { rowCount },
    };
  } catch (error: any) {
    return { success: false, error: `Postgres update failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── table:select ─────────────────────────────────────────────────────────

async function selectHandshake(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.sql !== 'string' || params.sql.trim().length === 0) {
    return { success: false, error: 'sql is required' };
  }
  const parameters = Array.isArray(params.parameters) ? params.parameters : [];

  const limit  = typeof params.limit  === 'number' && params.limit > 0  ? params.limit  : 100;
  const offset = typeof params.offset === 'number' && params.offset >= 0 ? params.offset : 0;

  let client;
  try {
    client = await getClient(creds);
    const result = await client.query(params.sql, parameters);
    const rows: unknown[] = Array.isArray(result?.rows) ? result.rows : [];

    // Pagination heuristic: if page came back full (= limit), surface
    // meta.nextOffset for adapter cursor encoding.
    const hasMore = rows.length >= limit;
    const meta: Record<string, unknown> = {
      offset,
      limit,
      ...(hasMore ? { nextOffset: offset + limit } : {}),
    };

    return {
      success: true,
      data: { rows, recordset: rows },
      meta,
    };
  } catch (error: any) {
    return { success: false, error: `Postgres select failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ============================================================================
// LEGACY OPERATIONS — n8n-shape, governed only post-19.4
// ============================================================================

// ── :executeQuery (legacy raw passthrough) ─────────────────────────────

async function executeQueryLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  let client;
  try {
    client = await getClient(creds);

    let queryParams: any[] | undefined;
    const options = params.options || {};
    if (options.queryParams) {
      try {
        queryParams = JSON.parse(`[${options.queryParams}]`);
      } catch {
        queryParams = String(options.queryParams).split(',').map((p: string) => p.trim());
      }
    }

    const result = await client.query(params.query, queryParams);

    return {
      success: true,
      data: result.rows || [],
      meta: { rowCount: result.rowCount, command: result.command },
    };
  } catch (error: any) {
    return { success: false, error: `Postgres query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── :select (legacy n8n) ─────────────────────────────────────────────

async function selectRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  let client;
  try {
    client = await getClient(creds);
    const columns = params.selectColumns || params.columns || '*';
    const { clause, values } = buildWhereClause(params);

    let sql = `SELECT ${columns} FROM ${qualifiedTable(params)} ${clause}`;

    // Sort
    const sorts = params.sort?.values || [];
    if (sorts.length > 0) {
      const orderParts = sorts.map((s: any) => `${escapeId(s.column)} ${s.direction || 'ASC'}`);
      sql += ` ORDER BY ${orderParts.join(', ')}`;
    }

    if (!params.returnAll) {
      sql += ` LIMIT ${parseInt(String(params.limit), 10) || 50}`;
    }

    const result = await client.query(sql, values);

    return { success: true, data: result.rows, meta: { returned: result.rowCount } };
  } catch (error: any) {
    return { success: false, error: `Postgres select failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── :insert (legacy n8n) ─────────────────────────────────────────────

async function insertRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table || !params.insertColumns) {
    return { success: false, error: 'table and insertColumns are required' };
  }

  let client;
  try {
    client = await getClient(creds);
    const columns = String(params.insertColumns).split(',').map((c: string) => c.trim());
    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalInserted = 0;

    for (const row of rows) {
      const values = columns.map((col: string) => row[col]);
      const placeholders = columns.map((_, i: number) => `$${i + 1}`);
      const sql = `INSERT INTO ${qualifiedTable(params)} (${columns.map(escapeId).join(', ')}) VALUES (${placeholders.join(', ')})`;
      const result = await client.query(sql, values);
      totalInserted += result.rowCount || 0;
    }

    return { success: true, data: { inserted: totalInserted } };
  } catch (error: any) {
    return { success: false, error: `Postgres insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── :update (legacy n8n) ─────────────────────────────────────────────

async function updateRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table || !params.updateColumns) {
    return { success: false, error: 'table and updateColumns are required' };
  }

  let client;
  try {
    client = await getClient(creds);
    const columns = String(params.updateColumns).split(',').map((c: string) => c.trim());
    const { clause, values: whereValues } = buildWhereClause(params);

    if (!clause) {
      return { success: false, error: 'WHERE conditions are required for update' };
    }

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalUpdated = 0;

    for (const row of rows) {
      const setValues = columns.map((col: string) => row[col]);
      const paramOffset = setValues.length;
      const setClauses = columns.map((col: string, i: number) => `${escapeId(col)} = $${i + 1}`);

      // Re-index where values
      const reIndexedWhere = clause.replace(/\$(\d+)/g, (_: string, n: string) => `$${parseInt(n, 10) + paramOffset}`);

      const sql = `UPDATE ${qualifiedTable(params)} SET ${setClauses.join(', ')} ${reIndexedWhere}`;
      const result = await client.query(sql, [...setValues, ...whereValues]);
      totalUpdated += result.rowCount || 0;
    }

    return { success: true, data: { updated: totalUpdated } };
  } catch (error: any) {
    return { success: false, error: `Postgres update failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── :delete (legacy — governed only) ───────────────────────────────────

async function deleteRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  let client;
  try {
    client = await getClient(creds);
    const { clause, values } = buildWhereClause(params);

    if (!clause) {
      return { success: false, error: 'WHERE conditions are required for delete' };
    }

    const sql = `DELETE FROM ${qualifiedTable(params)} ${clause}`;
    const result = await client.query(sql, values);

    return { success: true, data: { deleted: result.rowCount || 0 } };
  } catch (error: any) {
    return { success: false, error: `Postgres delete failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}

// ── :upsert (legacy — ON CONFLICT, governed only) ──────────────────────

async function upsertRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table || !params.insertColumns || !params.conflictColumn) {
    return { success: false, error: 'table, insertColumns, and conflictColumn are required' };
  }

  let client;
  try {
    client = await getClient(creds);
    const columns = String(params.insertColumns).split(',').map((c: string) => c.trim());
    const conflictCol = String(params.conflictColumn).trim();
    const updateCols = columns.filter((c) => c !== conflictCol);

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalAffected = 0;

    for (const row of rows) {
      const values = columns.map((col: string) => row[col]);
      const placeholders = columns.map((_, i: number) => `$${i + 1}`);
      const onConflict = updateCols.length > 0
        ? `ON CONFLICT (${escapeId(conflictCol)}) DO UPDATE SET ${updateCols.map((c) => `${escapeId(c)} = EXCLUDED.${escapeId(c)}`).join(', ')}`
        : `ON CONFLICT (${escapeId(conflictCol)}) DO NOTHING`;

      const sql = `INSERT INTO ${qualifiedTable(params)} (${columns.map(escapeId).join(', ')}) VALUES (${placeholders.join(', ')}) ${onConflict}`;
      const result = await client.query(sql, values);
      totalAffected += result.rowCount || 0;
    }

    return { success: true, data: { affected: totalAffected } };
  } catch (error: any) {
    return { success: false, error: `Postgres upsert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (client) await closeConnSafely(client);
  }
}
