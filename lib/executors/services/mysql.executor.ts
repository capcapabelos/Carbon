// lib/executors/services/mysql.executor.ts
// ============================================================================
// MySQL Executor — queries, inserts, updates, deletes, selects via mysql2
//
// Fase 17.4 — Hardened para handshake paradigm. Dual dispatch (handshake-
// driven `${resource}:${operation}` vs legacy `:${operation}` n8n-shape):
//
//   Handshake-driven (Fase 17.3 adapter, parametrized):
//     · query:execute → SELECT/DML con `?` placeholders + values array
//     · table:insert  → parametrized INSERT, identity Path A via
//                       `result.insertId` driver field (no OUTPUT clause
//                       como T-SQL — MySQL es simpler)
//     · table:update  → parametrized UPDATE SET ... WHERE pk = ?
//     · table:select  → SELECT * con LIMIT/OFFSET cursor
//
//   Legacy n8n-shape (preserved, string-concat — vulnerable, governed):
//     · :executeQuery / :insert / :update / :delete / :select
//
// Detection: el adapter Fase 17.3 setea `useExactFieldNames: true` en
// los 4 assemblers handshake, y dispatchea via `${resource}:${operation}`
// con resource ∈ {'table', 'query'}. Legacy callers usan resource='' y
// la operación con su nombre histórico.
//
// Parametrization (handshake path)
// ────────────────────────────────
// Adapter envía `parameters: unknown[]` como array positional. Executor
// pasa directamente a `conn.execute(sql, parameters)` — driver mysql2
// native syntax. ZERO string interpolation de user values.
//
// Identity capture (table:insert)
// ──────────────────────────────
// `result.insertId` driver field — single roundtrip, no multi-statement.
// Adapter advertises `autoIncrementColumn` para que el executor surface
// el field name correcto. Si table no tiene AUTO_INCREMENT, insertId=0
// y el adapter parseResponse cae a insertOnly fallback.
//
// Pagination (table:select)
// ─────────────────────────
// Adapter envía `singlePage: true` + `limit`/`offset`. Executor ejecuta
// la query y surface `meta.nextOffset = offset + limit` cuando la página
// devolvió `limit` rows (heurística "page came back full" — paridad
// Mssql 16.4).
//
// Connection lifecycle
// ──────────────────────
// Per-call connection (paridad executor pre-Fase 17, serverless-friendly).
// `multipleStatements: false` MANDATORY — security baseline. Refuerza el
// `;` mid-query reject del injection guard. `try/finally` garantiza
// `conn.end()` incluso en errores.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const mysqlExecutor: ServiceExecutor = {
  name: 'MySQL',

  supportedOperations: [
    // Legacy n8n-shape
    ':executeQuery',
    ':insert',
    ':update',
    ':delete',
    ':select',
    // Handshake-driven (Fase 17.3 adapter)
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

    // Fase 17.6 B.2 — gate legacy ops a contract='governed' explícito.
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
      case ':insert':       return await insertRowsLegacy(parameters, credentials);
      case ':update':       return await updateRowsLegacy(parameters, credentials);
      case ':delete':       return await deleteRowsLegacy(parameters, credentials);
      case ':select':       return await selectRowsLegacy(parameters, credentials);

      default:
        return { success: false, error: `MySQL: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    let conn;
    try {
      conn = await getConnection(credentials);
      await conn.execute('SELECT 1');
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `MySQL connection failed: ${error?.message ?? 'unknown'}` };
    } finally {
      if (conn) await closeConnSafely(conn);
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Build mysql2 connection. `multipleStatements: false` ENFORCED — security
 * baseline. Si un attacker bypassea el adapter injection guard con `;`-
 * separator, el driver rechaza la query como syntax error en lugar de
 * ejecutar 2 statements.
 */
async function getConnection(creds: ResolvedCredentials): Promise<any> {
  const mysql: any = await import('mysql2/promise');

  return mysql.createConnection({
    host:               String(creds.host || creds.server || 'localhost'),
    port:               parseInt(String(creds.port ?? 3306), 10) || 3306,
    database:           creds.database ? String(creds.database) : undefined,
    user:               String(creds.user || creds.username || ''),
    password:           String(creds.password || ''),
    ssl:                creds.ssl
                          ? { rejectUnauthorized: creds.allowUnauthorizedCerts !== true }
                          : undefined,
    connectTimeout:     parseInt(String(creds.connectTimeout ?? 10000), 10) || 10000,
    // ── Security baselines (17.4 + 17.6 mini-hardening) ──
    multipleStatements: false,    // 17.4 — `;` separator bypass defense
    localInfile:        false,    // 17.6 B.1 — explicit; mysql2 default but contractual
    // ── BIGINT precision preservation (17.6 B.3) ──
    // BIGINT UNSIGNED > Number.MAX_SAFE_INTEGER (~9e15) loses precision as JS number.
    // Strings preserve full range; adapter parseInsertResponse handles string insertId.
    supportBigNumbers: true,
    bigNumberStrings:  true,
  });
}

// ============================================================================
// Connection close with timeout (Fase 17.6 M.9)
// ============================================================================

/**
 * `conn.end()` puede colgar serverless si la red hace hang. Pattern:
 * race con timeout 2s — si end() no resuelve, fall through. Errores en
 * close se silencian (no son recovery-actionable).
 */
async function closeConnSafely(conn: any, timeoutMs: number = 2000): Promise<void> {
  if (!conn) return;
  try {
    await Promise.race([
      conn.end(),
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
    ]);
  } catch {
    // ignore — conn close errors are not recoverable
  }
}

// ============================================================================
// Legacy contract gating (Fase 17.6 B.2)
// ============================================================================

/**
 * Legacy n8n-shape ops (`:executeQuery`/`:insert`/`:update`/`:delete`/
 * `:select`) usan string-concat + quote-escape — vulnerable a injection
 * vs el handshake path 100% parametrizado. Para production, deben ser
 * gated a `contract === 'governed'` only.
 *
 * Pre-flight check al entrar al switch — si action_type no marca
 * governed correctly, refuse el dispatch en lugar de ejecutar SQL
 * potentially-malicious.
 */
const LEGACY_OPS_GOVERNED_ONLY: ReadonlySet<string> = new Set([
  ':executeQuery', ':insert', ':update', ':delete', ':select',
]);

function assertLegacyGovernedOrThrow(
  opKey:    string,
  contract: string | undefined,
): void {
  if (!LEGACY_OPS_GOVERNED_ONLY.has(opKey)) return;
  if (contract === 'governed') return;
  throw new Error(
    `MySQL: legacy operation "${opKey}" requires contract='governed' ` +
    `(got '${contract ?? 'undefined'}'). Legacy paths use string-concat ` +
    `SQL — vulnerable to injection. Use handshake-driven equivalent ` +
    `(table:${opKey.slice(1)} or query:execute) for non-governed contracts.`,
  );
}

function escapeId(name: string): string {
  return `\`${name.replace(/`/g, '``')}\``;
}

function escapeValue(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  return `'${String(val).replace(/'/g, "\\'")}'`;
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

  let conn;
  try {
    conn = await getConnection(creds);
    const [rows] = await conn.execute(params.sql, parameters);

    // SELECT-style result: rows is array of objects.
    // DML-style result: rows is OkPacket (insertId, affectedRows, changedRows).
    const isArrayResult = Array.isArray(rows);
    const recordset = isArrayResult ? rows : [];

    return {
      success: true,
      data: {
        recordset,
        ...(isArrayResult ? {} : {
          insertId:     (rows as any)?.insertId,
          affectedRows: (rows as any)?.affectedRows,
          changedRows:  (rows as any)?.changedRows,
        }),
      },
      meta: {
        affectedRows: isArrayResult ? null : (rows as any)?.affectedRows ?? null,
      },
    };
  } catch (error: any) {
    return { success: false, error: `MySQL query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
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

  let conn;
  try {
    conn = await getConnection(creds);
    const [result] = await conn.execute(params.sql, parameters);

    // Identity Path A: surface insertId + affectedRows for adapter
    // parseInsertResponse to extract externalId.
    const insertId     = (result as any)?.insertId ?? 0;
    const affectedRows = (result as any)?.affectedRows ?? 0;

    return {
      success: true,
      data: {
        insertId,
        affectedRows,
        recordset: [],   // INSERT no devuelve recordset; placeholder para shape consistency
      },
      meta: { insertId, affectedRows },
    };
  } catch (error: any) {
    return { success: false, error: `MySQL insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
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

  let conn;
  try {
    conn = await getConnection(creds);
    const [result] = await conn.execute(params.sql, parameters);

    const affectedRows = (result as any)?.affectedRows ?? 0;
    const changedRows  = (result as any)?.changedRows  ?? 0;

    return {
      success: true,
      data: { affectedRows, changedRows, recordset: [] },
      meta: { affectedRows, changedRows },
    };
  } catch (error: any) {
    return { success: false, error: `MySQL update failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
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

  let conn;
  try {
    conn = await getConnection(creds);
    const [rows] = await conn.execute(params.sql, parameters);
    const recordset = Array.isArray(rows) ? rows : [];

    // Pagination heuristic: if page came back full (= limit), surface
    // meta.nextOffset for adapter cursor encoding.
    const hasMore = recordset.length >= limit;
    const meta: Record<string, unknown> = {
      offset,
      limit,
      ...(hasMore ? { nextOffset: offset + limit } : {}),
    };

    return {
      success: true,
      data: { recordset },
      meta,
    };
  } catch (error: any) {
    return { success: false, error: `MySQL select failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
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

  let conn;
  try {
    conn = await getConnection(creds);

    let queryParams: any[] | undefined;
    if (params.queryParameters) {
      try {
        queryParams = JSON.parse(`[${params.queryParameters}]`);
      } catch {
        queryParams = params.queryParameters.split(',').map((p: string) => p.trim());
      }
    }

    const [rows] = await conn.execute(params.query, queryParams);

    return {
      success: true,
      data: Array.isArray(rows) ? rows : [rows],
      meta: { affectedRows: (rows as any).affectedRows, changedRows: (rows as any).changedRows },
    };
  } catch (error: any) {
    return { success: false, error: `MySQL query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :insert (legacy n8n string-concat) ─────────────────────────────────

async function insertRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.columns) return { success: false, error: 'columns are required' };

  let conn;
  try {
    conn = await getConnection(creds);
    const columns = params.columns.split(',').map((c: string) => c.trim());
    const options = params.options || {};

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalInserted = 0;

    for (const row of rows) {
      let rowData: Record<string, any> = row;
      if (params.dataMode === 'defineBelow' && params.valuesToSend?.values) {
        rowData = {};
        for (const v of params.valuesToSend.values) {
          rowData[v.column] = v.value;
        }
      }

      const values = columns.map((col: string) => escapeValue(rowData[col]));
      const ignore = options.ignore ? 'IGNORE ' : '';
      const priority = options.priority ? `${options.priority} ` : '';

      const sql = `INSERT ${priority}${ignore}INTO ${escapeId(params.table)} (${columns.map(escapeId).join(', ')}) VALUES (${values.join(', ')})`;
      const [result] = await conn.execute(sql);
      totalInserted += (result as any).affectedRows || 0;
    }

    return { success: true, data: { inserted: totalInserted } };
  } catch (error: any) {
    return { success: false, error: `MySQL insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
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

  let conn;
  try {
    conn = await getConnection(creds);
    const columns = params.columns.split(',').map((c: string) => c.trim());

    const rows = params.rows && Array.isArray(params.rows) ? params.rows : [params];
    let totalUpdated = 0;

    for (const row of rows) {
      let rowData: Record<string, any> = row;
      if (params.dataMode === 'defineBelow' && params.valuesToSend?.values) {
        rowData = {};
        for (const v of params.valuesToSend.values) {
          rowData[v.column] = v.value;
        }
      }

      const keyValue = rowData[params.updateKey];
      if (keyValue === undefined) continue;

      const setClauses = columns
        .filter((col: string) => col !== params.updateKey && rowData[col] !== undefined)
        .map((col: string) => `${escapeId(col)} = ${escapeValue(rowData[col])}`);

      if (setClauses.length === 0) continue;

      const sql = `UPDATE ${escapeId(params.table)} SET ${setClauses.join(', ')} WHERE ${escapeId(params.updateKey)} = ${escapeValue(keyValue)}`;
      const [result] = await conn.execute(sql);
      totalUpdated += (result as any).affectedRows || 0;
    }

    return { success: true, data: { updated: totalUpdated } };
  } catch (error: any) {
    return { success: false, error: `MySQL update failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :delete (legacy — governed only) ───────────────────────────────────

async function deleteRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };
  if (!params.deleteKey) return { success: false, error: 'deleteKey is required' };
  if (params.deleteValue === undefined) return { success: false, error: 'deleteValue is required' };

  let conn;
  try {
    conn = await getConnection(creds);
    const sql = `DELETE FROM ${escapeId(params.table)} WHERE ${escapeId(params.deleteKey)} = ${escapeValue(params.deleteValue)}`;
    const [result] = await conn.execute(sql);

    return { success: true, data: { deleted: (result as any).affectedRows || 0 } };
  } catch (error: any) {
    return { success: false, error: `MySQL delete failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :select (legacy n8n string-concat con WHERE) ───────────────────────

async function selectRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  let conn;
  try {
    conn = await getConnection(creds);
    const options = params.options || {};

    const cols = options.columns || '*';
    let sql = `SELECT ${cols} FROM ${escapeId(params.table)}`;

    if (options.where) sql += ` WHERE ${options.where}`;
    if (options.orderBy) sql += ` ORDER BY ${options.orderBy}`;
    if (!params.returnAll) sql += ` LIMIT ${params.limit || 50}`;

    const [rows] = await conn.execute(sql);

    return { success: true, data: rows as any[], meta: { returned: (rows as any[]).length } };
  } catch (error: any) {
    return { success: false, error: `MySQL select failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}
