// lib/executors/services/oracleSql.executor.ts
// ============================================================================
// Oracle SQL Executor — queries, CRUD, upsert, stored procedures
// Requires: npm install oracledb
//
// Fase 18.4 — Hardened para handshake paradigm. Dual dispatch (handshake-
// driven `${resource}:${operation}` vs legacy `:${operation}` n8n-shape):
//
//   Handshake-driven (Fase 18.2 adapter, parametrized):
//     · query:execute → SELECT/DML con `:p0..:pN` named binds + values object
//     · table:insert  → parametrized INSERT, identity Path A via
//                       `RETURNING "<pk>" INTO :__externalId__` clause +
//                       BIND_OUT mode (single roundtrip — Oracle 12c+
//                       GENERATED AS IDENTITY)
//     · table:update  → parametrized UPDATE SET ... WHERE "PK" = :pk
//     · table:select  → SELECT * con OFFSET..FETCH FIRST cursor (12c+)
//
//   Legacy n8n-shape (preserved, string-concat — vulnerable, governed):
//     · :executeQuery / :select / :insert / :update / :delete /
//       :upsert / :callProcedure
//
// Detection: el adapter Fase 18.2 setea `useExactFieldNames: true` en
// los 4 assemblers handshake, y dispatchea via `${resource}:${operation}`
// con resource ∈ {'table', 'query'}. Legacy callers usan resource='' y
// la operación con su nombre histórico.
//
// Parametrization (handshake path)
// ────────────────────────────────
// Adapter envía `parameters: Record<string, unknown>` como objeto named
// (`{p0: v0, p1: v1, ...}` para query/insert/update; `{off, lim}` para
// select). Executor pasa directamente a `conn.execute(sql, parameters)`
// — driver oracledb native syntax. ZERO string interpolation.
//
// Identity capture (table:insert)
// ──────────────────────────────
// Adapter SQL trae `RETURNING "<col>" INTO :__externalId__` cuando
// hay identityColumn (12c+ IDENTITY) o single-PK fallback. Executor
// inyecta el bind output via:
//   `{ ...userParams, __externalId__: {dir: BIND_OUT, type: STRING, maxSize: 4000} }`
// Post-INSERT: `result.outBinds.__externalId__[0]` es el value capturado
// (driver wraps RETURNING in single-row array). String type maxSize 4000
// cubre tanto NUMBER as string como VARCHAR2 PKs.
//
// LOB auto-materialize
// ─────────────────────
// `oracledb.fetchAsString = [CLOB, NCLOB]` y `fetchAsBuffer = [BLOB]`
// se setean ONCE at module init en getConnection — process-level
// idempotent. Sin esto, LOBs vendrían como Lob stub con `getData()`
// async (no flat-mappable a JSON response).
//
// Pagination (table:select)
// ─────────────────────────
// Adapter envía `singlePage: true` + `limit`/`offset`. Executor ejecuta
// la query y surface `meta.nextOffset = offset + limit` cuando la página
// devolvió `limit` rows (heurística "page came back full" — paridad
// Mssql/MySQL).
//
// Connection lifecycle
// ──────────────────────
// Per-call connection (paridad executor pre-Fase 18, serverless-friendly).
// `closeConnSafely` con `Promise.race` 2s timeout (lección 17.6 M.9
// desde día 1). `try/finally` garantiza `conn.close()` incluso en errores.
//
// TNS auto-parse fallback
// ───────────────────────
// Si el thin driver rechaza un TNS descriptor (NJS-515), retry con Easy
// Connect Plus equivalente. Pattern compartido con schema layer Fase 18.1.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import {
  buildConnectionString,
  closeConnSafely,
  tnsToEasyConnect,
} from '@/lib/services/oracle/schema';

export const oracleSqlExecutor: ServiceExecutor = {
  name: 'Oracle SQL',

  supportedOperations: [
    // Legacy n8n-shape (governed only post-18.4)
    ':executeQuery',
    ':select',
    ':insert',
    ':update',
    ':delete',
    ':upsert',
    ':callProcedure',
    // Handshake-driven (Fase 18.2 adapter)
    'query:execute',
    'table:insert',
    'table:update',
    'table:select',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Legacy
    ':executeQuery':  'inbound',
    ':select':        'inbound',
    ':insert':        'outbound',
    ':update':        'outbound',
    ':upsert':        'outbound',
    ':delete':        'governed',
    ':callProcedure': 'governed',
    // Handshake
    'query:execute': 'inbound',
    'table:insert':  'reciprocal',
    'table:update':  'outbound',
    'table:select':  'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource ?? ''}:${operation}`;

    // Fase 18.4 (lección 17.6 B.2 desde día 1) — gate legacy ops a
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
      case ':executeQuery':   return await executeQueryLegacy(parameters, credentials);
      case ':select':         return await selectRowsLegacy(parameters, credentials);
      case ':insert':         return await insertRowsLegacy(parameters, credentials);
      case ':update':         return await updateRowsLegacy(parameters, credentials);
      case ':delete':         return await deleteRowsLegacy(parameters, credentials);
      case ':upsert':         return await upsertRowsLegacy(parameters, credentials);
      case ':callProcedure':  return await callProcedureLegacy(parameters, credentials);

      default:
        return { success: false, error: `Oracle: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    let conn;
    try {
      conn = await getConnection(credentials);
      await conn.execute('SELECT 1 FROM DUAL');
      return { success: true };
    } catch (error: any) {
      return { success: false, error: `Oracle connection failed: ${error?.message ?? 'unknown'}` };
    } finally {
      if (conn) await closeConnSafely(conn);
    }
  },
};

// ============================================================================
// CONNECTION
// ============================================================================

let lobFlagsConfigured = false;

/**
 * Build oracledb connection. Sets process-level LOB auto-materialize
 * flags ONCE (idempotent). Auto-fallback NJS-515 (TNS rejected → Easy
 * Connect retry).
 *
 * Security baselines:
 *   · `autoCommit: true` (default; per-execute can override for txn ops)
 *   · `outFormat: OUT_FORMAT_OBJECT` set per-execute en handshake handlers
 *   · `fetchAsString: [CLOB, NCLOB]` — auto-materialize text LOBs
 *   · `fetchAsBuffer: [BLOB]` — auto-materialize binary LOBs
 *   · Wallet support (creds.walletLocation/walletPassword) para mTLS ATP/ADW
 *
 * Multi-statement: Oracle driver rechaza multi-statement por default
 * (`;` separator throws ORA-00911). NO existe `multipleStatements` flag
 * equivalente a MySQL — defense built into driver.
 */
async function getConnection(creds: ResolvedCredentials): Promise<any> {
  const oracledb: any = await import('oracledb');
  const driver = oracledb.default ?? oracledb;

  // ── Process-level LOB auto-materialize (one-time setup) ──
  if (!lobFlagsConfigured) {
    try {
      driver.fetchAsString = [driver.CLOB, driver.NCLOB].filter((t: any) => t !== undefined);
      driver.fetchAsBuffer = [driver.BLOB].filter((t: any) => t !== undefined);
      driver.autoCommit = true;
      driver.outFormat = driver.OUT_FORMAT_OBJECT ?? 4002;
    } catch {
      /* defensive — flags non-critical for execution */
    }
    lobFlagsConfigured = true;
  }

  const config: Record<string, unknown> = {
    user:          String(creds.user || creds.username || ''),
    password:      String(creds.password || ''),
    connectString: buildConnectionString(creds),
  };

  if (creds.walletLocation) {
    config.walletLocation = String(creds.walletLocation);
  }
  if (creds.walletPassword) {
    config.walletPassword = String(creds.walletPassword);
  }

  // ── Attempt 1: original connect string ──
  try {
    return await driver.getConnection(config);
  } catch (err: any) {
    // NJS-515: TNS format rejected by thin driver. Auto-convert to
    // Easy Connect Plus and retry once.
    if (!err?.message?.includes('NJS-515')) throw err;
    const ec = tnsToEasyConnect(String(config.connectString));
    if (!ec) throw err;
    return await driver.getConnection({ ...config, connectString: ec });
  }
}

// ============================================================================
// LEGACY CONTRACT GATING (lección 17.6 B.2 desde día 1)
// ============================================================================

const LEGACY_OPS_GOVERNED_ONLY: ReadonlySet<string> = new Set([
  ':executeQuery', ':select', ':insert', ':update', ':delete',
  ':upsert', ':callProcedure',
]);

function assertLegacyGovernedOrThrow(
  opKey:    string,
  contract: string | undefined,
): void {
  if (!LEGACY_OPS_GOVERNED_ONLY.has(opKey)) return;
  if (contract === 'governed') return;
  throw new Error(
    `Oracle: legacy operation "${opKey}" requires contract='governed' ` +
    `(got '${contract ?? 'undefined'}'). Legacy paths use string-concat ` +
    `SQL — vulnerable to injection. Use handshake-driven equivalent ` +
    `(table:${opKey.slice(1)} or query:execute) for non-governed contracts.`,
  );
}

// ============================================================================
// LEGACY HELPERS — string-concat (governed only, paridad executor pre-18)
// ============================================================================

function escapeId(name: string): string {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function escapeValue(val: any): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return String(val);
  if (typeof val === 'boolean') return val ? '1' : '0';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function qualifiedTable(params: Record<string, any>): string {
  const schema = params.schema;
  const table = params.table;
  return schema ? `${escapeId(schema)}.${escapeId(table)}` : escapeId(table);
}

function parseData(params: Record<string, any>): Record<string, any> {
  const raw = params.data;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}

function parseBindParams(params: Record<string, any>): Record<string, any> {
  const raw = params.bindParams;
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw); } catch { return {}; }
  }
  return raw;
}

function buildWhereClause(params: Record<string, any>): { clause: string; binds: Record<string, any> } {
  const conditions = params.where?.conditions || [];
  if (conditions.length === 0) return { clause: '', binds: {} };

  const parts: string[] = [];
  const binds: Record<string, any> = {};
  let i = 0;

  for (const cond of conditions) {
    const col = escapeId(cond.column);
    const op = cond.operator;

    if (op === 'IS NULL' || op === 'IS NOT NULL') {
      parts.push(`${col} ${op}`);
    } else if (op === 'IN') {
      const values = String(cond.value).split(',').map((v: string) => v.trim());
      const placeholders = values.map((_, j: number) => {
        const key = `w${i}_${j}`;
        binds[key] = values[j];
        return `:${key}`;
      });
      parts.push(`${col} IN (${placeholders.join(', ')})`);
    } else {
      const key = `w${i}`;
      binds[key] = cond.value;
      parts.push(`${col} ${op} :${key}`);
    }
    i++;
  }

  return { clause: `WHERE ${parts.join(' AND ')}`, binds };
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

  let conn;
  try {
    conn = await getConnection(creds);
    const oracledb: any = await import('oracledb');
    const driver = oracledb.default ?? oracledb;

    const result = await conn.execute(params.sql, parameters, {
      outFormat: driver.OUT_FORMAT_OBJECT ?? 4002,
      autoCommit: true,
    });

    // SELECT-style result: rows is array. DML-style: rowsAffected only.
    const rows = Array.isArray(result?.rows) ? result.rows : [];
    const isDml = rows.length === 0 && typeof result?.rowsAffected === 'number';

    return {
      success: true,
      data: {
        rows,
        recordset: rows,             // alias para compat con consumidores
        ...(isDml ? { rowsAffected: result.rowsAffected } : {}),
      },
      meta: {
        rowsAffected: typeof result?.rowsAffected === 'number' ? result.rowsAffected : null,
      },
    };
  } catch (error: any) {
    return { success: false, error: `Oracle query failed: ${error?.message ?? 'unknown'}` };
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
  const parameters = (params.parameters && typeof params.parameters === 'object')
    ? { ...(params.parameters as Record<string, unknown>) }
    : {};

  let conn;
  try {
    conn = await getConnection(creds);
    const oracledb: any = await import('oracledb');
    const driver = oracledb.default ?? oracledb;

    // Identity Path A: inject bind output for RETURNING clause cuando
    // adapter envía `returningColumn`. Driver wraps result in
    // outBinds.__externalId__[0]. STRING + maxSize 4000 cubre NUMBER
    // (as string via bigNumber-style) y VARCHAR2 PKs.
    const hasReturning = typeof params.returningColumn === 'string' && params.returningColumn.length > 0;
    if (hasReturning) {
      parameters['__externalId__'] = {
        dir:     driver.BIND_OUT ?? 3003,
        type:    driver.STRING ?? 2001,
        maxSize: 4000,
      };
    }

    const result = await conn.execute(params.sql, parameters, {
      outFormat:  driver.OUT_FORMAT_OBJECT ?? 4002,
      autoCommit: true,
    });

    const rowsAffected = typeof result?.rowsAffected === 'number' ? result.rowsAffected : 0;
    const outBinds     = result?.outBinds ?? {};

    return {
      success: true,
      data: {
        rowsAffected,
        outBinds,
        rows: [],          // INSERT no devuelve rows; placeholder para shape consistency
      },
      meta: {
        rowsAffected,
        ...(hasReturning && Array.isArray(outBinds.__externalId__)
            ? { externalId: outBinds.__externalId__[0] ?? null }
            : {}),
      },
    };
  } catch (error: any) {
    return { success: false, error: `Oracle insert failed: ${error?.message ?? 'unknown'}` };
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
  const parameters = (params.parameters && typeof params.parameters === 'object')
    ? params.parameters as Record<string, unknown>
    : {};

  let conn;
  try {
    conn = await getConnection(creds);
    const oracledb: any = await import('oracledb');
    const driver = oracledb.default ?? oracledb;

    const result = await conn.execute(params.sql, parameters, {
      outFormat:  driver.OUT_FORMAT_OBJECT ?? 4002,
      autoCommit: true,
    });

    const rowsAffected = typeof result?.rowsAffected === 'number' ? result.rowsAffected : 0;

    return {
      success: true,
      data: { rowsAffected, rows: [] },
      meta: { rowsAffected },
    };
  } catch (error: any) {
    return { success: false, error: `Oracle update failed: ${error?.message ?? 'unknown'}` };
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
  const parameters = (params.parameters && typeof params.parameters === 'object')
    ? params.parameters as Record<string, unknown>
    : {};

  const limit  = typeof params.limit  === 'number' && params.limit > 0  ? params.limit  : 100;
  const offset = typeof params.offset === 'number' && params.offset >= 0 ? params.offset : 0;

  let conn;
  try {
    conn = await getConnection(creds);
    const oracledb: any = await import('oracledb');
    const driver = oracledb.default ?? oracledb;

    const result = await conn.execute(params.sql, parameters, {
      outFormat:  driver.OUT_FORMAT_OBJECT ?? 4002,
      autoCommit: true,
    });

    const rows = Array.isArray(result?.rows) ? result.rows : [];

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
    return { success: false, error: `Oracle select failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ============================================================================
// LEGACY OPERATIONS — n8n-shape, string-concat (governed only post-18.4)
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
    const oracledb: any = await import('oracledb');
    const driver = oracledb.default ?? oracledb;

    const binds = parseBindParams(params);
    const options = params.options || {};

    const result = await conn.execute(params.query, binds, {
      outFormat: driver.OUT_FORMAT_OBJECT ?? 4002,
      autoCommit: options.autoCommit !== false,
    });

    return {
      success: true,
      data: result.rows || [],
      meta: { rowsAffected: result.rowsAffected, metaData: result.metaData },
    };
  } catch (error: any) {
    return { success: false, error: `Oracle query failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :select (legacy n8n string-concat) ─────────────────────────────────

async function selectRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  let conn;
  try {
    conn = await getConnection(creds);
    const oracledb: any = await import('oracledb');
    const driver = oracledb.default ?? oracledb;

    const options = params.options || {};
    const columns = params.columns || '*';
    const { clause, binds } = buildWhereClause(params);

    let sql = `SELECT ${columns} FROM ${qualifiedTable(params)} ${clause}`;
    if (options.orderBy) sql += ` ORDER BY ${options.orderBy}`;
    if (options.limit) sql += ` FETCH FIRST ${parseInt(String(options.limit), 10) || 100} ROWS ONLY`;

    const result = await conn.execute(sql, binds, {
      outFormat: driver.OUT_FORMAT_OBJECT ?? 4002,
    });

    return { success: true, data: result.rows || [], meta: { returned: result.rows?.length } };
  } catch (error: any) {
    return { success: false, error: `Oracle select failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :insert (legacy n8n) ─────────────────────────────────────────────

async function insertRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  let conn;
  try {
    conn = await getConnection(creds);
    const data = parseData(params);
    const options = params.options || {};
    const columns = Object.keys(data);

    if (columns.length === 0) {
      return { success: false, error: 'No data provided for insert' };
    }

    const placeholders = columns.map((c) => `:${c}`);
    const sql = `INSERT INTO ${qualifiedTable(params)} (${columns.map(escapeId).join(', ')}) VALUES (${placeholders.join(', ')})`;

    const result = await conn.execute(sql, data, { autoCommit: options.autoCommit !== false });

    return { success: true, data: { inserted: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle insert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :update (legacy n8n) ─────────────────────────────────────────────

async function updateRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table) return { success: false, error: 'table is required' };

  let conn;
  try {
    conn = await getConnection(creds);
    const data = parseData(params);
    const options = params.options || {};
    const { clause, binds: whereBinds } = buildWhereClause(params);

    if (!clause) {
      return { success: false, error: 'WHERE conditions are required for update' };
    }

    const setClauses = Object.keys(data).map((c) => `${escapeId(c)} = :set_${c}`);
    const setBinds: Record<string, any> = {};
    for (const [k, v] of Object.entries(data)) {
      setBinds[`set_${k}`] = v;
    }

    const sql = `UPDATE ${qualifiedTable(params)} SET ${setClauses.join(', ')} ${clause}`;
    const allBinds = { ...setBinds, ...whereBinds };

    const result = await conn.execute(sql, allBinds, { autoCommit: options.autoCommit !== false });

    return { success: true, data: { updated: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle update failed: ${error?.message ?? 'unknown'}` };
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

  let conn;
  try {
    conn = await getConnection(creds);
    const options = params.options || {};
    const { clause, binds } = buildWhereClause(params);

    if (!clause) {
      return { success: false, error: 'WHERE conditions are required for delete' };
    }

    const sql = `DELETE FROM ${qualifiedTable(params)} ${clause}`;
    const result = await conn.execute(sql, binds, { autoCommit: options.autoCommit !== false });

    return { success: true, data: { deleted: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle delete failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :upsert (MERGE — governed only) ───────────────────────────────────

async function upsertRowsLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.table || !params.matchColumns) {
    return { success: false, error: 'table and matchColumns are required' };
  }

  let conn;
  try {
    conn = await getConnection(creds);
    const data = parseData(params);
    const options = params.options || {};
    const matchCols = String(params.matchColumns).split(',').map((c: string) => c.trim());
    const allCols = Object.keys(data);
    const updateCols = allCols.filter((c) => !matchCols.includes(c));

    const onClause = matchCols.map((c: string) => `t.${escapeId(c)} = s.${escapeId(c)}`).join(' AND ');
    const srcCols = allCols.map((c) => `:${c} AS ${escapeId(c)}`).join(', ');
    const updateSet = updateCols.map((c) => `t.${escapeId(c)} = s.${escapeId(c)}`).join(', ');
    const insertCols = allCols.map(escapeId).join(', ');
    const insertVals = allCols.map((c) => `s.${escapeId(c)}`).join(', ');

    const sql = `MERGE INTO ${qualifiedTable(params)} t
      USING (SELECT ${srcCols} FROM DUAL) s
      ON (${onClause})
      ${updateCols.length > 0 ? `WHEN MATCHED THEN UPDATE SET ${updateSet}` : ''}
      WHEN NOT MATCHED THEN INSERT (${insertCols}) VALUES (${insertVals})`;

    const result = await conn.execute(sql, data, { autoCommit: options.autoCommit !== false });

    return { success: true, data: { rowsAffected: result.rowsAffected || 0 } };
  } catch (error: any) {
    return { success: false, error: `Oracle upsert failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}

// ── :callProcedure (legacy PL/SQL — governed only) ───────────────────

async function callProcedureLegacy(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.procedureName) {
    return { success: false, error: 'procedureName is required' };
  }

  let conn;
  try {
    conn = await getConnection(creds);
    const options = params.options || {};

    let args: Record<string, any> = {};
    if (params.args) {
      args = typeof params.args === 'string' ? JSON.parse(params.args) : params.args;
    }

    const schema = params.procedureSchema;
    const procName = schema
      ? `${escapeId(schema)}.${escapeId(params.procedureName)}`
      : escapeId(params.procedureName);
    const argKeys = Object.keys(args);
    const placeholders = argKeys.map((k) => `:${k}`).join(', ');

    const sql = `BEGIN ${procName}(${placeholders}); END;`;
    const result = await conn.execute(sql, args, { autoCommit: options.autoCommit !== false });

    return { success: true, data: { executed: true, outBinds: result.outBinds } };
  } catch (error: any) {
    return { success: false, error: `Oracle procedure call failed: ${error?.message ?? 'unknown'}` };
  } finally {
    if (conn) await closeConnSafely(conn);
  }
}
