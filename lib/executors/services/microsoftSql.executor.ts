// lib/executors/services/microsoftSql.executor.ts
// ============================================================================
// Microsoft SQL Server Executor — queries, inserts, updates, deletes via mssql
//
// Fase 16.4 — Hardened para handshake paradigm. Dual dispatch (handshake-
// driven `${resource}:${operation}` vs legacy `:${operation}` n8n-shape):
//
//   Handshake-driven (Fase 16.3 adapter, parametrized):
//     · query:execute → SELECT/DML con @param binds + OFFSET pagination
//     · table:insert  → parametrized INSERT con OUTPUT inserted.<col> (Path A)
//     · table:update  → parametrized UPDATE SET ... WHERE pk = @pkValue
//
//   Legacy n8n-shape (preserved, string-concat — vulnerable, governed):
//     · :executeQuery → raw SQL passthrough
//     · :insert / :update / :delete → string-concat con quote-escape básico
//
// Detection: el adapter Fase 16.3 setea `useExactFieldNames: true` en
// los 3 assemblers handshake, y dispatchea via `${resource}:${operation}`
// con resource ∈ {'table', 'query'}. Legacy callers usan resource='' y
// la operación con su nombre histórico ('executeQuery', 'insert', etc.).
//
// Parametrization (handshake path)
// ────────────────────────────────
// Adapter envía `parameters: { p0, p1, ..., pkValue, __offset, __limit }`
// como plain object. Executor invoca `Request.input(name, value)` por cada
// entry — ZERO string interpolation de user values. SQL string viene del
// adapter pre-validated (DDL keywords blocked, identifiers bracket-escaped,
// values placeholder'd como @p0/@p1/@pkValue).
//
// Pagination (query:execute)
// ──────────────────────────
// Adapter envía `singlePage: true` + `offset`/`limit`. Executor ejecuta
// la query (que debe incluir `OFFSET @__offset ROWS FETCH NEXT @__limit
// ROWS ONLY` para que el cursor surface haga sentido), y surface
// `meta.nextOffset = offset + limit` cuando la página devolvió `limit`
// rows (heurística: si vino completa, hay potential next page).
//
// Connection pooling
// ──────────────────
// Per-call pool (paridad executor pre-Fase 16). Serverless-friendly,
// bottleneck-aware: si las llamadas concurrentes saturan el SQL Server
// connection limit, optimization session-pooling → Fase 17+.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const microsoftSqlExecutor: ServiceExecutor = {
  name: 'Microsoft SQL',

  supportedOperations: [
    // Legacy n8n-shape (governed for production; handshake-driven preferred)
    ':executeQuery',
    ':insert',
    ':update',
    ':delete',
    // Handshake-driven (Fase 16.3 adapter)
    'query:execute',
    'table:insert',
    'table:update',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Legacy
    ':executeQuery': 'inbound',
    ':insert':       'outbound',
    ':update':       'outbound',
    ':delete':       'governed',
    // Handshake
    'query:execute': 'inbound',
    'table:insert':  'reciprocal',
    'table:update':  'outbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource ?? ''}:${operation}`;

    switch (opKey) {
      // ── Handshake-driven ──────────────────────────────────────
      case 'query:execute': return await executeQueryHandshake(parameters, credentials);
      case 'table:insert':  return await insertHandshake(parameters, credentials);
      case 'table:update':  return await updateHandshake(parameters, credentials);

      // ── Legacy n8n-shape ──────────────────────────────────────
      case ':executeQuery': return await executeQueryLegacy(parameters, credentials);
      case ':insert':       return await insertRowsLegacy(parameters, credentials);
      case ':update':       return await updateRowsLegacy(parameters, credentials);
      case ':delete':       return await deleteRowsLegacy(parameters, credentials);

      default:
        return { success: false, error: `Microsoft SQL: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const pool = await getPool(credentials);
      try {
        await pool.request().query('SELECT 1 AS test');
      } finally {
        await pool.close().catch(() => { /* ignore */ });
      }
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `MSSQL connection failed: ${error?.message ?? 'unknown'}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Resuelve el server config con triple-fallback de auth (paridad cross-Microsoft).
 * Aunque MSSQL es SQL Auth (user/password) por defecto, también permitir
 * `accessToken` para Azure AD bearer auth (Fase 17+ extension).
 */
async function getPool(creds: ResolvedCredentials): Promise<any> {
  const mssql: any = await import('mssql');
  const driver = mssql.default ?? mssql;

  const config: any = {
    server:   String(creds.server || creds.host || 'localhost'),
    port:     parseInt(String(creds.port ?? 1433), 10) || 1433,
    database: String(creds.database || ''),
    user:     String(creds.user || creds.username || ''),
    password: String(creds.password || ''),
    options: {
      encrypt:                creds.tls !== false && creds.encrypt !== false,
      trustServerCertificate: creds.trustServerCertificate !== false,
    },
    connectionTimeout: parseInt(String(creds.connectTimeout  ?? 15000), 10) || 15000,
    requestTimeout:    parseInt(String(creds.requestTimeout  ?? 15000), 10) || 15000,
  };

  const pool = new driver.ConnectionPool(config);
  await pool.connect();
  return pool;
}

function bracketEscape(name: string): string {
  return `[${name.replace(/\]/g, ']]')}]`;
}

/**
 * Ejecuta una query parametrizada — bind cada entry de `parameters` via
 * `Request.input(name, value)`. Defense-in-depth contra SQL injection:
 * todos los user values van como params, NUNCA string interpolation.
 *
 * `parameters` viene del adapter como plain object `{p0, p1, pkValue, ...}`.
 * Las `@`-placeholders en el SQL string deben matchear (e.g. `@p0`, `@pkValue`).
 */
async function executeWithParameters(
  pool:       any,
  sql:        string,
  parameters: Record<string, unknown>,
): Promise<{ recordset: any[]; rowsAffected: number[] }> {
  const req = pool.request();
  for (const [name, value] of Object.entries(parameters || {})) {
    req.input(name, value);
  }
  const result = await req.query(sql);
  return {
    recordset:    Array.isArray(result?.recordset) ? result.recordset : [],
    rowsAffected: Array.isArray(result?.rowsAffected) ? result.rowsAffected : [],
  };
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

  const parameters = (params.parameters && typeof params.parameters === 'object')
    ? params.parameters as Record<string, unknown>
    : {};

  const limit  = typeof params.limit  === 'number' && params.limit > 0  ? params.limit  : 100;
  const offset = typeof params.offset === 'number' && params.offset >= 0 ? params.offset : 0;

  let pool;
  try {
    pool = await getPool(creds);
    const result = await executeWithParameters(pool, params.sql, parameters);

    // Pagination heuristic: if the page came back full (recordset.length === limit),
    // surface meta.nextOffset for the adapter's extractContinuationToken to encode.
    // If the page came back short, no more rows — no nextOffset.
    const hasMore = result.recordset.length >= limit;
    const meta: Record<string, unknown> = {
      rowsAffected: result.rowsAffected[0] ?? null,
      offset,
      limit,
      ...(hasMore ? { nextOffset: offset + limit } : {}),
    };

    return {
      success: true,
      // Surface the recordset + metadata so adapter parseResponse can flatten rows
      // and extractContinuationToken can read meta.nextOffset.
      data:    { recordset: result.recordset, rowsAffected: result.rowsAffected },
      meta,
    };
  } catch (error: any) {
    return { success: false, error: `MSSQL query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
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

  const parameters = (params.parameters && typeof params.parameters === 'object')
    ? params.parameters as Record<string, unknown>
    : {};

  let pool;
  try {
    pool = await getPool(creds);
    const result = await executeWithParameters(pool, params.sql, parameters);

    // Surface recordset (OUTPUT clause result) + rowsAffected.
    // Adapter parseResponse extracts externalId from recordset[0][identityColumn].
    return {
      success: true,
      data:    { recordset: result.recordset, rowsAffected: result.rowsAffected },
      meta:    { rowsAffected: result.rowsAffected[0] ?? null },
    };
  } catch (error: any) {
    return { success: false, error: `MSSQL insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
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

  const parameters = (params.parameters && typeof params.parameters === 'object')
    ? params.parameters as Record<string, unknown>
    : {};

  let pool;
  try {
    pool = await getPool(creds);
    const result = await executeWithParameters(pool, params.sql, parameters);

    return {
      success: true,
      data:    { recordset: result.recordset, rowsAffected: result.rowsAffected },
      meta:    { rowsAffected: result.rowsAffected[0] ?? null },
    };
  } catch (error: any) {
    return { success: false, error: `MSSQL update failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
  }
}

// ============================================================================
// LEGACY OPERATIONS — n8n-shape, string-concat (governed for production)
// ============================================================================

// ── :executeQuery (legacy raw passthrough) ─────────────────────────────

async function executeQueryLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  let pool;
  try {
    pool = await getPool(creds);
    const result = await pool.request().query(params.query);
    return {
      success: true,
      data:    result.recordset || [],
      meta:    { rowsAffected: result.rowsAffected?.[0], columns: result.columns },
    };
  } catch (error: any) {
    return { success: false, error: `MSSQL query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
  }
}

// ── :insert (legacy n8n string-concat) ─────────────────────────────────

async function insertRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  let pool;
  try {
    const columns = params.columns.split(',').map((c: string) => c.trim());
    pool = await getPool(creds);

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalInserted = 0;

    for (const row of rows) {
      const values = columns.map((col: string) => {
        const val = row[col];
        if (val === null || val === undefined) return 'NULL';
        if (typeof val === 'number') return val;
        return `N'${String(val).replace(/'/g, "''")}'`;
      });

      const sql = `INSERT INTO ${bracketEscape(params.table)} (${columns.map(bracketEscape).join(', ')}) VALUES (${values.join(', ')})`;
      await pool.request().query(sql);
      totalInserted++;
    }

    return { success: true, data: { inserted: totalInserted } };
  } catch (error: any) {
    return { success: false, error: `MSSQL insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
  }
}

// ── :update (legacy n8n string-concat) ─────────────────────────────────

async function updateRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.updateKey) return { success: false, error: 'updateKey is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  let pool;
  try {
    const columns = params.columns.split(',').map((c: string) => c.trim());
    pool = await getPool(creds);

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalUpdated = 0;

    for (const row of rows) {
      const keyValue = row[params.updateKey];
      if (keyValue === undefined) continue;

      const setClauses = columns
        .filter((col: string) => col !== params.updateKey && row[col] !== undefined)
        .map((col: string) => {
          const val = row[col];
          if (val === null) return `${bracketEscape(col)} = NULL`;
          if (typeof val === 'number') return `${bracketEscape(col)} = ${val}`;
          return `${bracketEscape(col)} = N'${String(val).replace(/'/g, "''")}'`;
        });

      if (setClauses.length === 0) continue;

      const whereVal = typeof keyValue === 'number' ? keyValue : `N'${String(keyValue).replace(/'/g, "''")}'`;
      const sql = `UPDATE ${bracketEscape(params.table)} SET ${setClauses.join(', ')} WHERE ${bracketEscape(params.updateKey)} = ${whereVal}`;
      const result = await pool.request().query(sql);
      totalUpdated += result.rowsAffected?.[0] || 0;
    }

    return { success: true, data: { updated: totalUpdated } };
  } catch (error: any) {
    return { success: false, error: `MSSQL update failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
  }
}

// ── :delete (legacy — governed only) ───────────────────────────────────

async function deleteRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.deleteKey) return { success: false, error: 'deleteKey is required' };

  let pool;
  try {
    pool = await getPool(creds);
    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalDeleted = 0;

    for (const row of rows) {
      const keyValue = row[params.deleteKey];
      if (keyValue === undefined) continue;

      const whereVal = typeof keyValue === 'number' ? keyValue : `N'${String(keyValue).replace(/'/g, "''")}'`;
      const sql = `DELETE FROM ${bracketEscape(params.table)} WHERE ${bracketEscape(params.deleteKey)} = ${whereVal}`;
      const result = await pool.request().query(sql);
      totalDeleted += result.rowsAffected?.[0] || 0;
    }

    return { success: true, data: { deleted: totalDeleted } };
  } catch (error: any) {
    return { success: false, error: `MSSQL delete failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (pool) await pool.close().catch(() => { /* ignore */ });
  }
}
